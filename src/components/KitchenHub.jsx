// Ambria FnB — Kitchen Hub (Overview, Prep Tracking, Prep Plan, Recipe SOPs)
import React, { useState, useRef, useEffect, useMemo } from "react";
import { pinnedDeptForDish } from '../data/salesConfig.js';
import { createPortal, flushSync } from "react-dom";
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { niceGuest, time12, TODAY, TOMORROW, DAY_AFTER, TODAY_LABEL, safeArr, safeNum, safePct, localDateStr, fmtStamp, recipeNameOf, fmtQty, unitFamily, unitToBase, categorizeIngredient, INGR_CATEGORY_ORDER, normIngName, categorizeIngredientWithOverride, mergeDishState, storeItemKey, markAllCollected, uploadRecipePhoto, slugRecipeKey } from '../utils/helpers.js';
import { fetchAllRows, dbInsert } from '../lib/db.js';
// V81: was a dynamic import('../lib/supabase.js') at ~20 call sites — Rollup
// already merges it into the main chunk (it's statically imported everywhere
// else too), so the dynamic form bought no real code-splitting, only extra
// risk: a stale tab whose chunk layout shifted across a deploy could 404
// fetching a chunk that no longer existed ("Failed to fetch dynamically
// imported module"). Static import removes that risk entirely for this module.
import { supabase } from '../lib/supabase.js';
import { opsSupabase } from '../lib/opsSupabase.js';
import { MENU_PACKAGES, MENU_PACKAGE_NAMES, MENU_PACKAGE_SECTIONS, describeEventMenu } from '../data/menuPackages.js';
import { getSectionForDish, getCatIdForDish, getExplicitCatIdForDish, getCatForDish, GENERIC_STEPS, RECIPE_INGREDIENTS, RECIPE_DB, DISH_NAME_MAP, findRecipeForDish, isDishNoSopMarked, getStepsForDish, fmtT, BEV_RE, getFullSteps, getDishImageUrl, getIngrForDish, getIngrForYield, getBgDemandForDish, getBgDemandForYield, interpolatePax, hasIngredients, dishLabel, resolveDishStore } from '../data/recipeData.js';
import { kitchenDishKey, dishesTrackedByEvents, combinedBucketAfterPartialReset, isExcludedFromKitchenTracking } from '../lib/kitchenDishKey.js';
import { buildDishSectionsMap, primarySectionFor } from '../lib/dishSections.js';
import { Avatar, Card, Btn, Chip, STag, SelfieCapture, SectionHeader } from './SharedUI.jsx';
import { K, type, tone } from '../utils/theme.js';
import { catMeta, ingredientEmoji } from '../data/ingredientIcons.js';
import { ripple } from '../utils/ripple.js';
import { Icon, KTabs, KButton, KPill, KStat, KPanel, KColHead, KProgress, KBanner, KModal, KToast, ModalWatermark, KSheet, KStableLabel } from './KitchenUI.jsx';
import { EventDayTab, StepRow, StepsReadOnly, cleanStepText, SEQUENTIAL_STEPS, SIMPLE_TRACKING, startAlarm, stopAlarm } from './EventDayTab.jsx';
import { hasPermission, getScreenAccess } from '../data/permissions.js';
import { logActivity } from './ActivityLog.jsx';
import { syncKitchenMenuMirror, resolvePkgName } from '../lib/eventItems.js';
import { DayDishSheetPrint } from './DayDishSheetPrint.jsx';
import { ManpowerPlanEdit } from './ManpowerPlanEdit.jsx';
import { TIMING_FIELD_GROUPS, buildSectionTimingLookup, buildSectionParentByChildName } from '../lib/sectionTimingMap.js';

// Function Planning's auto yield-adjust default, before anyone has touched
// the slider for that event (events.yield_multiplier_auto) — bigger
// functions waste proportionally less per pax, so the default eases down in
// tiers instead of assuming every function wants a flat 100%. Once a chef
// clicks Apply the event is pinned (yield_multiplier_auto:false) and keeps
// whatever value was applied regardless of pax.
function defaultYieldPctForPax(pax) {
  const p = Number(pax) || 0;
  if (p >= 1500) return 70;
  if (p >= 800) return 80;
  if (p >= 500) return 90;
  return 100;
}

// Tints for the SOP library's tiles — category circles and recipe monograms.
// Rotated by position, because neither a category nor a recipe carries a colour
// of its own in RECIPE_DB. Pitched a shade deeper than they would be on white:
// the card face is warm ivory and anything paler disappears into it.
const SOP_TINTS = ["#F3DEE3","#EFE3CF","#DDEADF","#F8E2CB","#DEE7F4","#ECDFF1","#EBE6D5"];

// Per-dish Consumption Profile — role/% consumption/non-veg offset/base_rate
// feeding a future per-dish yield model (dish_consumption_profiles table,
// keyed by dish_name). Edited from a card on the dish's own SOP page (and,
// for a brand-new dish, inline in the Add Recipe SOP dialog too — see
// openCpModal/saveCpModal in KitchenHub), not a separate admin screen that
// would need adding each of 800+ dishes one at a time — a dish's profile is
// filled in naturally while already looking at its own recipe.
const DISH_ROLES = [
  { value: "staple", label: "Staple / filler (dal, rice, roti, raita — eaten regardless of diet mix)" },
  { value: "specialty", label: "Specialty / hero (a standalone veg main — displaced by the non-veg equivalent)" },
  { value: "starter", label: "Starter / snack (competes hardest with non-veg starters)" },
];
// Suggested starting point when a role is first picked — an admin can still
// override the number directly; this only auto-fills while the field is
// still at its untouched default.
const ROLE_DEFAULT_OFFSET = { staple: 0.9, specialty: 0.5, starter: 0.4 };

// Ordering Sheet's own table, as a real component (not a function called
// inline in KitchenHub's render) — its own state boundary. rows/osGroups are
// rebuilt from scratch every time KitchenHub re-renders (it isn't memoized,
// and never was before this edit), including on KitchenHub's own 1-second
// timer tick. Before the cells were editable that didn't matter; once an
// onChange lives on each cell, typing a single character used to set state
// up in KitchenHub itself, which re-ran that whole rebuild on every
// keystroke on top of the once-a-second one — the lag the user is reporting.
// Owning osEdits/osUsedInOpen down here means typing only re-renders this
// table with the rows/osGroups it was already given, not KitchenHub.
// Disabled for now (manual overrides caused confusion vs. the computed
// demand) but kept in place, not deleted, since it may come back later —
// flip this back to true to re-enable editing the qty cells.
const OS_EDIT_ENABLED = false;
function OrderingSheetTable({ rows, osGroups, yieldAdjustPct, T2, ingrCatOverrides, onSaveCategory, onEditSectionQty, onResetSectionQty, phone = false }) {
  const [osUsedInOpen, setOsUsedInOpen] = useState(null);
  const [osUsedInPos, setOsUsedInPos] = useState(null); // {top,left} — portaled out of the modal's overflow:auto, see below
  const [osSecUsedInOpen, setOsSecUsedInOpen] = useState(null);
  const [osSecUsedInPos, setOsSecUsedInPos] = useState(null); // same portal pattern, keyed per section-cell instead of per item name
  const [osSecEditDraft, setOsSecEditDraft] = useState("");
  // Phone list only: the "Move…" menu that replaced the native <select> there.
  const [osMoveOpen, setOsMoveOpen] = useState(null);
  const [osMovePos, setOsMovePos] = useState(null);
  const [osSecSaving, setOsSecSaving] = useState(false);
  const [osEdits, setOsEdits] = useState({});
  // Collapsed-category set, not an open-category one — so a category that
  // shows up for the first time (a new dish pulling in a new ingredient
  // category) starts expanded, same as every category did before grouping
  // existed, instead of silently starting hidden.
  const [osCollapsed, setOsCollapsed] = useState(() => new Set());
  const [osSearch, setOsSearch] = useState('');
  // Phone list: categories start folded (an opened-set, the inverse of the
  // laptop table's collapsed-set) so the sheet opens as a short index of
  // categories; a tap opens one. Search still opens every matching category.
  const [osPhoneOpen, setOsPhoneOpen] = useState(() => new Set());
  // A changed yield % invalidates every override's basis — same reset the
  // yield controls already trigger explicitly; this covers it even if a
  // future caller changes yieldAdjustPct some other way.
  useEffect(()=>{ setOsEdits({}); }, [yieldAdjustPct]);
  // Phone list: a tap anywhere outside its popovers/menu (and outside the
  // controls that open them, which toggle themselves) closes whichever is open.
  useEffect(()=>{
    if (!phone || !(osMoveOpen || osUsedInOpen || osSecUsedInOpen)) return undefined;
    const onDown = e => {
      const t = e.target;
      if (t && t.closest && t.closest('.kh-ospop, .kh-osm-move, .kh-osm-sec, .kh-osm-n')) return;
      setOsMoveOpen(null); setOsUsedInOpen(null); setOsSecUsedInOpen(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [phone, osMoveOpen, osUsedInOpen, osSecUsedInOpen]);
  const roundQ = q => { if(!q) return "—"; if(q>=10) return String(Math.round(q*10)/10); if(q>=1) return String(Math.round(q*100)/100); return String(Math.round(q*1000)/1000); };
  // Sits below the search bar's own sticky row, not stacked at the same
  // top:0 — two sticky rows at an identical offset paint on top of each other.
  const SEARCH_BAR_H = 44;
  const thStyle = {padding:"6px 4px",textAlign:"right",fontSize:9,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:.3,borderBottom:`2px solid ${C.border}`,whiteSpace:"nowrap",position:"sticky",top:SEARCH_BAR_H,background:C.surface,zIndex:4};
  const secThStyle = {...thStyle,width:56,maxWidth:56,whiteSpace:"normal",wordBreak:"break-word",lineHeight:1.25,verticalAlign:"bottom"};
  const tdStyle = {padding:"5px 4px",textAlign:"right",color:C.text,fontSize:11,whiteSpace:"nowrap"};
  if (rows.length===0) {
    return <div style={{padding:"30px 0",fontSize:12,color:C.muted,fontStyle:"italic",textAlign:"center"}}>{T2("No ingredient data for this event's dishes")}</div>;
  }
  const searchQ = osSearch.trim().toLowerCase();
  const visibleRows = searchQ ? rows.filter(r=>r.n.toLowerCase().includes(searchQ)) : rows;
  // Same store-walking-order categorizer the Collect-from-store view already
  // groups by — ingredients don't need a second, different classification
  // scheme just because this is a different screen.
  const byCat = {};
  visibleRows.forEach(r=>{ const cat = categorizeIngredientWithOverride(r.n, ingrCatOverrides); (byCat[cat]=byCat[cat]||[]).push(r); });
  const orderedCats = INGR_CATEGORY_ORDER.filter(cat=>byCat[cat]&&byCat[cat].length>0);
  const colSpan = 2 + osGroups.length + 1;
  function toggleCat(cat) {
    setOsCollapsed(prev=>{ const n=new Set(prev); if(n.has(cat)) n.delete(cat); else n.add(cat); return n; });
  }
  // Shared by the laptop table and the phone list below — same popovers, same
  // handlers, so both layouts open, save and reset exactly the same way.
  function openItemUsedIn(e, key, r){
    e.stopPropagation();
    setOsMoveOpen(null); setOsSecUsedInOpen(null);
    if (!r.usedIn.length) return;
    if (osUsedInOpen===key) { setOsUsedInOpen(null); return; }
    // Portaled to <body> (see below) — the modal's own
    // overflow:auto body was clipping this to a sliver,
    // same class of bug the notification bell had.
    var rect = e.currentTarget.getBoundingClientRect();
    setOsUsedInPos({ top: rect.bottom+4, left: Math.min(rect.left, window.innerWidth-240-12) });
    setOsUsedInOpen(key);
  }
  function openSecUsedIn(e, secKey, dishesHere, curQty){
    e.stopPropagation();
    setOsMoveOpen(null); setOsUsedInOpen(null);
    if (!dishesHere.length || !curQty) return;
    if (osSecUsedInOpen===secKey) { setOsSecUsedInOpen(null); return; }
    var rect = e.currentTarget.getBoundingClientRect();
    setOsSecUsedInPos({ top: rect.bottom+4, left: Math.min(rect.left, window.innerWidth-240-12) });
    setOsSecEditDraft(roundQ(curQty));
    setOsSecUsedInOpen(secKey);
  }
  function itemUsedInPop(r, key){
    return (osUsedInOpen===key && r.usedIn.length>0 && osUsedInPos && createPortal(
                  <div className="kh-ospop" onClick={e=>e.stopPropagation()} style={{position:"fixed",top:osUsedInPos.top,left:osUsedInPos.left,zIndex:10030,minWidth:180,maxWidth:240,maxHeight:180,overflowY:"auto",background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,boxShadow:"0 6px 20px rgba(0,0,0,.18)",padding:"8px 10px"}}>
                    <div style={{fontSize:9.5,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:.4,marginBottom:5}}>{T2("Used in")}</div>
                    {r.usedIn.map((dn,dni)=>(<div key={dni} style={{fontSize:12,color:C.text,padding:"2px 0",whiteSpace:"nowrap"}}>{dn}</div>))}
                  </div>,
                  document.body
                ));
  }
  function secUsedInPop(r, g, secKey, dishesHere){
    return (osSecUsedInOpen===secKey && dishesHere.length>0 && osSecUsedInPos && createPortal(
                    <div className="kh-ospop" onClick={e=>e.stopPropagation()} style={{position:"fixed",top:osSecUsedInPos.top,left:osSecUsedInPos.left,zIndex:10030,minWidth:190,maxWidth:240,maxHeight:260,overflowY:"auto",background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,boxShadow:"0 6px 20px rgba(0,0,0,.18)",padding:"8px 10px",textAlign:"left"}}>
                      <div style={{fontSize:9.5,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:.4,marginBottom:5}}>{T2("Used in")} · {g.name}</div>
                      {dishesHere.map((dn,dni)=>(<div key={dni} style={{fontSize:12,color:C.text,padding:"2px 0",whiteSpace:"nowrap"}}>{dn}</div>))}
                      {onEditSectionQty && (<>
                        <div style={{borderTop:`1px solid ${C.borderLight}`,marginTop:7,paddingTop:7,display:"flex",alignItems:"center",gap:6}}>
                          <input type="number" step="any" value={osSecEditDraft} disabled={osSecSaving}
                            onChange={e=>setOsSecEditDraft(e.target.value)}
                            onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
                            style={{width:70,boxSizing:"border-box",padding:"4px 6px",border:`1px solid ${C.border}`,borderRadius:6,fontSize:12,fontFamily:K.fontBody,outline:"none"}}/>
                          <button disabled={osSecSaving} onClick={async()=>{
                              const v = parseFloat(osSecEditDraft);
                              if(isNaN(v)||v<0) return;
                              setOsSecSaving(true);
                              try { await onEditSectionQty(r, g.id, v); setOsSecUsedInOpen(null); }
                              finally { setOsSecSaving(false); }
                            }}
                            className="kh-ospop-save" style={{flex:1,padding:"4px 8px",borderRadius:6,border:"none",background:C.wine,color:"#fff",fontSize:11,fontWeight:700,cursor:osSecSaving?"progress":"pointer"}}>
                            {osSecSaving?T2("Saving…"):T2("Save")}
                          </button>
                        </div>
                        <div style={{fontSize:9,color:C.faint,marginTop:5,lineHeight:1.3}}>{T2("Scales each dish above's own yield by the same ratio.")}</div>
                        {onResetSectionQty && (
                          <button disabled={osSecSaving} onClick={async()=>{
                              setOsSecSaving(true);
                              try { await onResetSectionQty(r, g.id); setOsSecUsedInOpen(null); }
                              finally { setOsSecSaving(false); }
                            }}
                            style={{width:"100%",marginTop:6,padding:"4px 8px",borderRadius:6,border:`1px solid ${C.border}`,background:"transparent",color:C.muted,fontSize:10.5,fontWeight:600,cursor:osSecSaving?"progress":"pointer"}}>
                            {T2("Reset to original")}
                          </button>
                        )}
                      </>)}
                    </div>,
                    document.body
                  ));
  }
  const searchBar = (
    <div className="kh-os-search" style={{display:"flex",alignItems:"center",gap:8,height:SEARCH_BAR_H,boxSizing:"border-box",padding:"0 4px",position:"sticky",top:0,zIndex:7,background:C.surface}}>
      <Icon name="search" size={14} strokeWidth={2} color={C.muted}/>
      <input type="text" value={osSearch} onChange={e=>setOsSearch(e.target.value)}
        placeholder={T2("Search ingredient…")} className="kh-os-sinput"
        style={{flex:1,maxWidth:260,border:`1px solid ${C.border}`,borderRadius:8,padding:"7px 10px",
          fontSize:12,fontFamily:K.fontBody,color:C.text,outline:"none"}}/>
      {osSearch && (
        <button onClick={()=>setOsSearch('')} style={{border:"none",background:"transparent",color:C.muted,fontSize:11,fontWeight:600,cursor:"pointer"}}>
          {T2("Clear")}
        </button>
      )}
    </div>
  );
  if (visibleRows.length===0) {
    return (<>
      {searchBar}
      <div style={{padding:"30px 0",fontSize:12,color:C.muted,fontStyle:"italic",textAlign:"center"}}>{T2("No ingredients match")} "{osSearch}"</div>
    </>);
  }
  // Phone: the same rows as an ingredient list instead of a table that had to
  // be scrolled sideways. Each ingredient shows its total, then one chip per
  // section that actually uses it (the table's blank "—" cells carry nothing,
  // so they are left out). Name tap, chip tap, Move… and the category fold all
  // call the same handlers as the table above.
  if (phone) {
    return (<>
      {searchBar}
      <div className="kh-osm" onClick={()=>{setOsUsedInOpen(null);setOsSecUsedInOpen(null);setOsMoveOpen(null);}}>
        {orderedCats.map(cat=>{
          const catRows = byCat[cat];
          const isOpen = searchQ ? true : osPhoneOpen.has(cat);
          return (
            <section key={cat} className="kh-osm-grp">
              <button type="button" className="kh-osm-gh" aria-expanded={isOpen} onClick={e=>{
                e.stopPropagation();
                setOsPhoneOpen(prev=>{ const n=new Set(prev); if(n.has(cat)) n.delete(cat); else n.add(cat); return n; });
              }}>
                <span className="kh-osm-gchev" style={{transform:isOpen?"rotate(180deg)":"none"}}><Icon name="chevronD" size={14} strokeWidth={2.1}/></span>
                <span className="kh-osm-gemo" aria-hidden="true">{catMeta(cat).emoji}</span>
                <span className="kh-osm-gn">{T2(cat)}</span>
                <span className="kh-osm-gc">{catRows.length}</span>
              </button>
              {isOpen && catRows.map((r,i)=>{
                const key = cat+i;
                const secs = osGroups.filter(g=>r.bySection[g.id]);
                return (
                  <div key={i} className="kh-osm-row">
                    {/* One grid for the total line and every section line
                        (name | qty | unit), so all the numbers line up in one
                        column under the total. */}
                    <div className="kh-osm-top">
                      <span className={"kh-osm-n"+(r.usedIn.length?" is-tap":"")} onClick={e=>openItemUsedIn(e, key, r)}>{r.n}</span>
                      <b className="kh-osm-q">{roundQ(r.total)}</b>
                      <span className="kh-osm-u">{r.u}</span>
                    </div>
                    {itemUsedInPop(r, key)}
                    {secs.length>0 && <div className="kh-osm-secs">
                      {secs.map(g=>{
                        const secKey = key+"|"+g.id;
                        const dishesHere = (r.usedInBySection && r.usedInBySection[g.id]) || [];
                        const curQty = r.bySection[g.id];
                        return (
                          <React.Fragment key={g.id}>
                            <span className={"kh-osm-sec"+(dishesHere.length?" is-tap":"")+(osSecUsedInOpen===secKey?" is-open":"")}
                              onClick={e=>openSecUsedIn(e, secKey, dishesHere, curQty)}>
                              <span className="kh-osm-secn">{g.icon} {g.name}</span>
                              <span className="kh-osm-sq">{roundQ(curQty)}</span>
                              <span className="kh-osm-su">{r.u}</span>
                            </span>
                            {secUsedInPop(r, g, secKey, dishesHere)}
                          </React.Fragment>
                        );
                      })}
                    </div>}
                    <div className="kh-osm-foot">
                      {onSaveCategory && (<>
                        {/* Same choice the table's <select> offers (every other
                            category) and the same onSaveCategory call; drawn as
                            the app's own menu instead of the browser's list. */}
                        <button type="button" aria-haspopup="menu" aria-expanded={osMoveOpen===key}
                          className={"kh-osm-move"+(osMoveOpen===key?" is-open":"")}
                          onClick={e=>{
                            e.stopPropagation();
                            setOsUsedInOpen(null); setOsSecUsedInOpen(null);
                            if (osMoveOpen===key) { setOsMoveOpen(null); return; }
                            var rect = e.currentTarget.getBoundingClientRect();
                            var left = Math.max(12, Math.min(rect.left, window.innerWidth-256-12));
                            // Opens upward when the row is near the bottom of the screen.
                            setOsMovePos(window.innerHeight-rect.bottom < 300
                              ? { bottom: window.innerHeight-rect.top+6, left }
                              : { top: rect.bottom+6, left });
                            setOsMoveOpen(key);
                          }}>
                          {T2("Move…")}<Icon name="chevronD" size={13} strokeWidth={2.1}/>
                        </button>
                        {osMoveOpen===key && osMovePos && createPortal(
                          <div className="kh-ospop kh-osmenu" role="menu" onClick={e=>e.stopPropagation()}
                            style={{position:"fixed",...osMovePos,zIndex:10030,width:256,maxHeight:340,overflowY:"auto",
                              background:K.surface,border:`1px solid ${K.cardWarmLine}`,borderRadius:12,
                              boxShadow:"0 10px 28px rgba(10,16,12,.2)",padding:6,fontFamily:K.fontBody}}>
                            {/* Same category look as Collect from store: its emoji on its tone. */}
                            <div className="kh-osmenu-h">
                              <div className="kh-osmenu-t">{T2("Move to a category")}</div>
                              <div className="kh-osmenu-nm">{r.n}</div>
                            </div>
                            {(()=>{ const m = catMeta(cat), t = tone(m.toneName); return (
                              <div className="kh-osmenu-cur">
                                <span className="kh-osmenu-ic" aria-hidden="true" style={{background:t.bg,borderColor:t.border}}>{m.emoji}</span>
                                <span className="kh-osmenu-l">{T2(cat)}<small>{T2("Current category")}</small></span>
                                <span className="kh-osmenu-tick"><Icon name="check" size={16} strokeWidth={2.4}/></span>
                              </div>
                            ); })()}
                            {INGR_CATEGORY_ORDER.filter(c=>c!==cat).map(c=>{
                              const m = catMeta(c), t = tone(m.toneName);
                              return (
                                <button key={c} type="button" role="menuitem" className="kh-osmenu-i"
                                  onClick={()=>{ setOsMoveOpen(null); onSaveCategory(r.n, c); }}>
                                  <span className="kh-osmenu-ic" aria-hidden="true" style={{background:t.bg,borderColor:t.border}}>{m.emoji}</span>
                                  <span className="kh-osmenu-l">{T2(c)}</span>
                                  <Icon name="chevronR" size={14} strokeWidth={2.1}/>
                                </button>
                              );
                            })}
                          </div>,
                          document.body
                        )}
                      </>)}
                    </div>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </>);
  }
  return (<>
    {searchBar}
    <table onClick={()=>{setOsUsedInOpen(null);setOsSecUsedInOpen(null);}} style={{width:"100%",borderCollapse:"collapse",fontSize:11,tableLayout:"fixed"}}>
      <colgroup>
        <col style={{width:140}}/>
        <col style={{width:44}}/>
        {osGroups.map(g=><col key={g.id} style={{width:56}}/>)}
        <col style={{width:56}}/>
      </colgroup>
      <thead>
        <tr>
          <th style={{...thStyle,textAlign:"left",left:0,zIndex:6}}>{T2("Item")}</th>
          <th style={thStyle}>{T2("UM")}</th>
          {osGroups.map(g=><th key={g.id} style={secThStyle} title={g.name}>{g.icon} {g.name}</th>)}
          <th style={{...secThStyle,color:C.text}}>{T2("Total")}</th>
        </tr>
      </thead>
      {orderedCats.map(cat=>{
        const catRows = byCat[cat];
        // While searching, every category with a match stays open regardless
        // of its collapsed state — collapsing is a "tidy the full list" tool,
        // not something that should hide the thing just searched for.
        const isOpen = searchQ ? true : !osCollapsed.has(cat);
        return (
          <tbody key={cat}>
            <tr onClick={e=>{e.stopPropagation(); toggleCat(cat);}} style={{cursor:"pointer"}}>
              <td colSpan={colSpan} style={{padding:"7px 4px",background:C.purpleBg,borderBottom:`1px solid ${C.border}`,borderTop:`1px solid ${C.border}`}}>
                <div style={{display:"flex",alignItems:"center",gap:8}}>
                  <span style={{display:"flex",color:C.purple,transform:isOpen?"rotate(180deg)":"none",transition:"transform .15s ease"}}>
                    <Icon name="chevronD" size={13} strokeWidth={2.1}/>
                  </span>
                  <span style={{fontSize:11.5,fontWeight:700,color:C.purple,textAlign:"left"}}>{T2(cat)}</span>
                  <span style={{fontSize:10,fontWeight:700,color:C.purple,opacity:.75}}>{catRows.length}</span>
                </div>
              </td>
            </tr>
            {isOpen && catRows.map((r,i)=>(
          <tr key={i} style={{borderBottom:`1px solid ${C.borderLight}`}}>
            <td style={{...tdStyle,textAlign:"left",fontWeight:500,color:C.text,position:"sticky",left:0,background:C.surface,whiteSpace:"normal",wordBreak:"break-word",zIndex:osUsedInOpen===(cat+i)?5:"auto"}}>
              <span style={{position:"relative",display:"inline-block"}}>
                <span onClick={e=>openItemUsedIn(e, cat+i, r)}
                  style={{cursor:r.usedIn.length?"pointer":"default",textDecoration:r.usedIn.length?"underline dotted":"none",textUnderlineOffset:2}}>
                  {r.n}
                </span>
                {itemUsedInPop(r, cat+i)}
              </span>
              {onSaveCategory && (
                <select onClick={e=>e.stopPropagation()} value="" onChange={e=>{if(e.target.value) onSaveCategory(r.n, e.target.value);}}
                  title={T2("Move to a category")}
                  style={{marginLeft:8,fontSize:9.5,border:`1px solid ${C.border}`,borderRadius:6,padding:"1px 3px",color:C.muted,background:"#fff",cursor:"pointer"}}>
                  <option value="">{T2("Move…")}</option>
                  {INGR_CATEGORY_ORDER.filter(c=>c!==cat).map(c=><option key={c} value={c}>{T2(c)}</option>)}
                </select>
              )}
            </td>
            <td style={{...tdStyle,color:C.muted}}>{r.u}</td>
            {OS_EDIT_ENABLED ? osGroups.map(g=>{
              const k = r.n+"|"+g.id;
              const overridden = osEdits[k]!==undefined;
              const shown = overridden ? osEdits[k] : (r.bySection[g.id] ? roundQ(r.bySection[g.id]) : "");
              return (
                <td key={g.id} style={{...tdStyle,padding:0}}>
                  <input type="number" step="any" value={shown}
                    placeholder={r.bySection[g.id]?undefined:"—"}
                    title={overridden?T2("Computed: ")+roundQ(r.bySection[g.id]):""}
                    onChange={e=>{const v=e.target.value;setOsEdits(prev=>{const n={...prev};if(v==="")delete n[k];else n[k]=v;return n;});}}
                    style={{width:"100%",boxSizing:"border-box",padding:"5px 4px",border:"none",outline:"none",
                      textAlign:"right",fontSize:11,fontFamily:K.fontBody,
                      background:overridden?C.amberBg:"transparent",
                      color:overridden?C.amber:C.text,fontWeight:overridden?700:400}}/>
                </td>
              );
            }) : osGroups.map(g=>{
              const secKey = cat+i+"|"+g.id;
              const dishesHere = (r.usedInBySection && r.usedInBySection[g.id]) || [];
              const curQty = r.bySection[g.id];
              return (
                <td key={g.id} style={{...tdStyle,position:"relative"}}>
                  <span onClick={e=>openSecUsedIn(e, secKey, dishesHere, curQty)}
                    style={{cursor:dishesHere.length?"pointer":"default",textDecoration:dishesHere.length?"underline dotted":"none",textUnderlineOffset:2}}>
                    {roundQ(curQty)}
                  </span>
                  {secUsedInPop(r, g, secKey, dishesHere)}
                </td>
              );
            })}
            <td style={{...tdStyle,fontWeight:700,color:C.text}}>{OS_EDIT_ENABLED ? roundQ(osGroups.reduce((s,g)=>{const k=r.n+"|"+g.id;const v=osEdits[k]!==undefined?parseFloat(osEdits[k]):r.bySection[g.id];return s+(isNaN(v)?0:(v||0));},0)) : roundQ(r.total)}</td>
          </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  </>);
}

// Planning → a section's dish table, opened from its tile. KModal's look, but its
// own component on purpose: KModal sits at z-index 10000, and the dish rows in
// here open the ingredient modal (planIngrModal, portalled to <body> at
// z-index 9500 — it used to render un-portalled, which trapped it in this
// component's own stacking context and put it BEHIND this table instead of
// on top of it). This one sits at 9000, so anything a row opens comes up on
// top. Portalled to <body>, Escape / scrim / × close it. Inputs inside keep
// saving on blur exactly as in the page.
function PlanSectionModal({ open, onClose, icon, title, meta, children }) {
  // onClose is a fresh arrow on every KitchenHub render (it re-renders on a 1s timer), so it is
  // read through a ref — the key listener and scroll lock are set up once per open, not per tick.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") closeRef.current?.(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div onClick={onClose} role="presentation" className="kh-psm"
      style={{ position: "fixed", inset: 0, zIndex: 9000, background: K.modalScrim,
        display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="kh-psm-panel"
        style={{ position: "relative", background: K.modalBg, border: `1px solid ${K.modalLine}`,
          borderRadius: K.modalRadius, boxShadow: K.shadowLift, width: "100%", maxWidth: 980,
          maxHeight: "88vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div className="kh-psm-head" style={{ display: "flex", alignItems: "center", gap: 12, padding: "18px 22px", flexWrap: "wrap",
          borderBottom: `1px solid ${K.cardWarmLine}` }}>
          <span style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, background: K.sageBg,
            border: `1px solid ${K.sageBorder}`, fontSize: 19, lineHeight: 1,
            display: "flex", alignItems: "center", justifyContent: "center" }}>{icon}</span>
          <div style={{ ...type.sectionHead, fontSize: 21, color: K.hdrTitle, minWidth: 0 }}>{title}</div>
          <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginRight: 44 }}>{meta}</div>
          <button type="button" onClick={onClose} aria-label="Close"
            style={{ position: "absolute", top: 16, right: 16, width: 34, height: 34, borderRadius: K.rPill,
              background: K.surface, border: `1px solid ${K.modalLine}`, color: K.textMuted,
              display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0 }}>
            <Icon name="close" size={16} strokeWidth={2.1} />
          </button>
        </div>
        <div className="kh-psm-body" style={{ overflowY: "auto", minHeight: 0 }}>{children}</div>
      </div>
    </div>,
    document.body
  );
}

function KitchenHub({ events, setEvents, kitchenTracking, setKitchenTracking, lang="en", odcOnly=false, currentUser=null, transportQueue=[], setTransportQueue }) {
  const T2 = s => T(s, lang);

  // Safe menu array — handles JSONB array or stringified JSON from Supabase.
  // Dishes tagged outsourced (vendor-supplied, Build Menu/Menu Builder toggle)
  // are dropped here so they never show up in prep tracking, planning, or
  // ingredient scanning — this is the one place nearly all of Kitchen Hub
  // reads an event's dish list from.
  function menuArr(ev) {
    // A third-party caterer on-site means this kitchen cooks none of this
    // event's menu — it should never add dishes to D-1/Event Day prep lists,
    // Pax Scaling demand, or Base Gravies demand, any more than an
    // individually outsourced dish does below.
    if (ev.external_caterer) return [];
    const m = ev.menu;
    let arr;
    if (Array.isArray(m)) arr = m;
    else if (typeof m === 'string' && m) { try { arr = JSON.parse(m); } catch(e) { arr = []; } }
    else arr = [];
    const out = ev.outsourced_dishes;
    if (Array.isArray(out) && out.length > 0) {
      const skip = new Set(out);
      arr = arr.filter(n => !skip.has(n));
    }
    // Ice cream / tea / coffee belong to Beverages, even on an event whose menu mirror has not been re-derived yet.
    arr = arr.filter(n => !pinnedDeptForDish(n));
    return arr;
  }

  

  // Section tablet filtering — always uses sop_categories (set in Access Manager)
  const isSectionUser = currentUser?.role?.startsWith('section_');
  const userCats = currentUser?.sop_categories;
  const hasCats = Array.isArray(userCats) && userCats.length > 0;
  const allowedCatIds = isSectionUser ? (hasCats ? userCats : null) : null;
  const sectionFilter = isSectionUser ? (hasCats ? userCats[0] : null) : null;
  // Kept as a list, not a pre-joined string. Eleven station names glued with
  // " + " ran the width of the screen and could not be read; the banner renders
  // them as chips instead.
  const sectionCatNames = isSectionUser && hasCats
    ? [...new Set(userCats.map(c => { const cat = RECIPE_DB.cats.find(cc=>cc.id===c); return cat ? cat.name : c; }).filter(Boolean))]
    : [];
  const sectionDisplayName = sectionCatNames.length ? sectionCatNames.join(' + ') : null;

  // Memoized — this component re-renders constantly (a live :2152 tick,
  // every dish-panel toggle, every local UI state change), and these five
  // derivations used to run fresh every single time, each one a brand-new
  // array even when `events`/`kitchenTracking` hadn't actually changed. That
  // also silently defeated the two useMemos further down that key off
  // `evList` itself, since a new array reference looks like a real change.
  // Safe to key purely on the plain inputs below: nothing in this file or
  // EventDayTab.jsx ever sorts/pushes/splices these specific arrays in
  // place (verified) — every mutation goes through setEvents/setKitchenTracking.
  const evList0 = useMemo(function(){ return safeArr(events); }, [events]);
  const evList = useMemo(function(){ return odcOnly ? evList0.filter(e=>/outdoor|odc/i.test(e.venue)) : evList0; }, [evList0, odcOnly]);
  const kt = useMemo(function(){ return kitchenTracking && typeof kitchenTracking === "object" ? kitchenTracking : {}; }, [kitchenTracking]);
  const todayEvs = useMemo(function(){ return evList.filter(e=>e.date===TODAY).sort((a,b)=>(a.time||"").localeCompare(b.time||"")); }, [evList]);
  const tomorrowEvs = useMemo(function(){ return evList.filter(e=>e.date===TOMORROW).sort((a,b)=>(a.time||"").localeCompare(b.time||"")); }, [evList]);

  const [tab, setTab] = useState(()=>todayEvs.length>0?"today":"d1");
  const [expandedDishes, setExpandedDishes] = useState(()=>new Set());
  function toggleDish(key){setExpandedDishes(p=>{const n=new Set(p);n.has(key)?n.delete(key):n.add(key);return n;});}
  const [expandedSecs, setExpandedSecs] = useState({});
  const toggleSec = (sec)=>setExpandedSecs(p=>({...p,[sec]:!p[sec]}));
  const isSecOpen = (sec)=>expandedSecs[sec]===true; // default collapsed
  const [sopCat, setSopCat] = useState(null);
  const [renamingCatId, setRenamingCatId] = useState(null);
  const [renameCatBuf, setRenameCatBuf] = useState("");
  const [renameCatIconBuf, setRenameCatIconBuf] = useState("");
  const [sopRecipe, setSopRecipe] = useState(null);
  const [sopSearch, setSopSearch] = useState("");
  const [sopNoStepsOnly, setSopNoStepsOnly] = useState(false);
  const [editingSteps, setEditingSteps] = useState(false);
  const [sopBulkMode, setSopBulkMode] = useState(false);
  const [sopSelected, setSopSelected] = useState(()=>new Set());
  const [sopBulkTarget, setSopBulkTarget] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCatBuf, setNewCatBuf] = useState("");
  // SOP overview controls. catMenuId is the card whose "..." menu is open —
  // one id, not a per-card flag, so opening one closes any other.
  const [sopCatSort, setSopCatSort] = useState("name");
  const [sopSortOpen, setSopSortOpen] = useState(false);
  const [catMenuId, setCatMenuId] = useState(null);
  const [recipeMenu, setRecipeMenu] = useState(null);
  const [recipeMoveFor, setRecipeMoveFor] = useState(null); // rk of the card whose "..." menu is showing its Move-to category list, not Edit/Delete
  const [dupModal, setDupModal] = useState(null); // {recipe, catId, name} — Duplicate recipe name prompt
  const [stepDragIdx, setStepDragIdx] = useState(null);
  // The shell renders the header slot; its DOM node only exists after that
  // commit, so it is read in an effect rather than during render.
  const [hdrSlot, setHdrSlot] = useState(null);
  useEffect(()=>{ setHdrSlot(document.getElementById("kh-hdr-slot")); }, [tab, sopRecipe, sopCat]);
  // Phone (<=640px): the screen's title and Reset current move up onto the
  // shell's menu-button row (otherwise a whole row for one button), and the
  // tab strip becomes one 5-up bar. Layout only - same buttons, same handlers.
  const [isPhone, setIsPhone] = useState(()=>typeof window!=="undefined"&&!!window.matchMedia&&window.matchMedia("(max-width: 640px)").matches);
  useEffect(()=>{
    if(typeof window==="undefined"||!window.matchMedia) return;
    const mq=window.matchMedia("(max-width: 640px)");
    const on=()=>setIsPhone(mq.matches);
    if(mq.addEventListener) mq.addEventListener("change",on); else mq.addListener(on);
    return ()=>{ if(mq.removeEventListener) mq.removeEventListener("change",on); else mq.removeListener(on); };
  },[]);

  // -- Ingredient Matrix Editor --
  // New schema: {base_pax:300, base_yield:{kg,pcs}, items:[{name, hi, unit, qty:number, qty_nv?:number}]}
  // Reads legacy field names (hindi, nv_qty, qty[]) for backward-compat.
  function openIngEditor(recipe, catId) {
    const ex = recipe.ingredients;
    if (ex && Array.isArray(ex.items) && ex.items.length > 0) {
      const items = ex.items.map(it => {
        if (it.isSection) {
          return { isSection: true, name: it.name || "", hi: it.hi ?? "", yield: {kg: it.yield?.kg ?? null, pcs: it.yield?.pcs ?? null} };
        }
        // qty: scalar (new) or array (legacy — pick 500-pax value if present, else 0)
        let qty = 0;
        if (typeof it.qty === 'number') qty = it.qty;
        else if (Array.isArray(it.qty)) {
          const sizes = ex.pax_sizes || [200,500,1000];
          const i500 = sizes.indexOf(500);
          qty = i500 >= 0 ? (it.qty[i500] || 0) : (it.qty[0] || 0);
        }
        // 9A round-trip fix — preserve type + ops_inventory_id so inv/bg rows survive re-open
        const base = { name: it.name || "", hi: it.hi ?? it.hindi ?? "", unit: it.unit || "kg", qty, notes: it.notes || "" };
        if (it.type) base.type = it.type;
        if (it.ops_inventory_id) base.ops_inventory_id = it.ops_inventory_id;
        return base;
      });
      setIngForm({
        base_pax: ex.base_pax || 300,
        base_yield: {kg: ex.base_yield?.kg ?? null, pcs: ex.base_yield?.pcs ?? null},
        items
      });
    } else {
      setIngForm({base_pax: 300, base_yield: {kg:null, pcs:null}, items: []});
    }
    setIngModal({recipeName:recipe.n, recipeId:recipe.id, catId});
    setIngDirty(false);
    loadIimMapOnce();   // 9E — kick off IIM load so migration chips can appear on eligible raw rows
  }
  function ingAddItem() {
    setIngForm(f=>({...f,items:[...f.items,{name:"",hi:"",unit:"kg",qty:0,notes:""}]}));
    setIngDirty(true);
  }
  function ingAddSection() {
    setIngForm(f=>({...f,items:[...f.items,{isSection:true,name:"",hi:"",yield:{kg:null,pcs:null}}]}));
    setIngDirty(true);
  }
  // Same rule as the step list: a blank row goes without a word, a filled one
  // asks first. A section row asks even when unnamed, since removing it merges
  // its ingredients into whatever section sits above.
  function ingRemoveItem(idx) {
    const rm = () => { setIngForm(f=>({...f,items:f.items.filter((_,i)=>i!==idx)})); setIngDirty(true); };
    const it = safeArr(ingForm.items)[idx] || {};
    const hasWork = !!(String(it.name||"").trim() || String(it.hi||"").trim() || it.qty || it.isSection);
    if(!hasWork){ rm(); return; }
    setResetModal({tone:"danger",icon:"trash",
      title: it.isSection ? T2("Remove this section?") : T2("Remove this ingredient?"),
      subhead:(<div style={{fontSize:15,fontWeight:700,color:K.hdrTitle,overflowWrap:"anywhere"}}>
        {String(it.name||"").trim()||T2("Untitled")}</div>),
      body: it.isSection
        ? T2("Its ingredients stay, but they fold into the section above it.")
        : T2("It is removed from this recipe when you save."),
      confirmLabel: it.isSection ? T2("Remove section") : T2("Remove ingredient"),
      onConfirm:()=>{ setResetModal(null); rm(); }});
  }
  // kg<->gm and L<->ml are the only pairs worth auto-converting here — the
  // rest of this file's unit list (tsp/tbsp/pcs/slice/Bot/tin/bunch/dozen)
  // has no unambiguous numeric ratio between members, so those are left as a
  // plain relabel same as before.
  const ING_ROW_WEIGHT_G = { kg: 1000, kgs: 1000, kilo: 1000, kilos: 1000, gm: 1, gms: 1, g: 1, gram: 1, grams: 1 };
  const ING_ROW_VOLUME_ML = { l: 1000, lt: 1000, ltr: 1000, litre: 1000, liter: 1000, ml: 1, mls: 1 };
  function convertIngRowQty(qty, fromUnit, toUnit) {
    // fromUnit is whatever's already stored on the row — hand-entered recipes
    // mix "ml"/"ML"/"gm"/"GMS"/"gms" — while toUnit comes from this dropdown's
    // own fixed-case options. An exact-case lookup here used to silently skip
    // the rescale for any row whose stored unit wasn't cased to match the
    // dropdown, keeping qty as-is under the NEW unit (the exact 1000x error
    // the comment above warns about), instead of actually converting it.
    const f = String(fromUnit || '').toLowerCase().trim();
    const t = String(toUnit || '').toLowerCase().trim();
    if (ING_ROW_WEIGHT_G[f] != null && ING_ROW_WEIGHT_G[t] != null) {
      return Math.round(qty * ING_ROW_WEIGHT_G[f] / ING_ROW_WEIGHT_G[t] * 1e6) / 1e6;
    }
    if (ING_ROW_VOLUME_ML[f] != null && ING_ROW_VOLUME_ML[t] != null) {
      return Math.round(qty * ING_ROW_VOLUME_ML[f] / ING_ROW_VOLUME_ML[t] * 1e6) / 1e6;
    }
    return null;
  }
  function ingUpdateItem(idx, field, val) {
    setIngForm(f=>{
      const items=[...f.items];
      const cur = items[idx];
      // Changing the unit alone used to just relabel qty in place — 0.05 "kg"
      // switched to "gm" stayed 0.05, silently meaning 0.05g instead of 50g,
      // a 1000x error. Rescale qty to match whenever the pair is convertible.
      if (field === "unit" && cur && cur.unit !== val) {
        const converted = convertIngRowQty(Number(cur.qty) || 0, cur.unit, val);
        items[idx] = converted != null ? { ...cur, unit: val, qty: converted } : { ...cur, unit: val };
      } else {
        items[idx] = { ...cur, [field]: val };
      }
      return {...f, items};
    });
    setIngDirty(true);
  }
  function ingUpdateQty(idx, val) {
    setIngForm(f=>{const items=[...f.items];items[idx]={...items[idx],qty:Math.max(0,parseFloat(val)||0)};return{...f,items};});
    setIngDirty(true);
  }
  
  function ingMoveItem(idx, dir) {
    setIngForm(f=>{const items=[...f.items];const t2=idx+dir;if(t2<0||t2>=items.length)return f;[items[idx],items[t2]]=[items[t2],items[idx]];return{...f,items};});
    setIngDirty(true);
  }
  // 9A — Change ingredient row type (raw / inv / bg). Resets type-specific fields.
  function ingChangeType(idx, newType) {
    setIngForm(f => {
      const items = [...f.items];
      const cur = items[idx];
      if (!cur || cur.isSection) return f;
      const base = { qty: cur.qty || 0 };
      if (cur.notes) base.notes = cur.notes;
      if (newType === 'raw') {
        items[idx] = { name: cur.name || "", hi: cur.hi || "", unit: cur.unit || "kg", ...base };
      } else if (newType === 'inv') {
        items[idx] = { type:'inv', name: cur.name || "", hi: cur.hi || "", unit: cur.unit || "kg", ops_inventory_id: cur.ops_inventory_id || null, ...base };
      } else if (newType === 'bg') {
        // V72: preserve cur.unit — user can pick any unit, aggregation converts kg/gm and L/ml
        items[idx] = { type:'bg', name: cur.name || "", unit: cur.unit || "kg", ...base };
      }
      return { ...f, items };
    });
    setIngDirty(true);
    setTypePickerIdx(null);
    setTypePickerPos(null);
    if (newType === 'inv') { setOpsPickerIdx(idx); setOpsPickerSearch(""); loadOpsPickerItems(); }
    else if (newType === 'bg') { setBgPickerIdx(idx); setBgPickerSearch(""); }
  }
  // 9A — Lazy-load Ops items on first modal open, cached for session
  async function loadOpsPickerItems() {
    if (opsPickerItems.length > 0 || opsPickerLoading) return;
    setOpsPickerLoading(true);
    try {
      if (!opsSupabase) { setOpsPickerLoading(false); return; }
      const { data, error } = await opsSupabase
        .from('catering_store_items')
        .select('id, inventory_id, name, name_hindi, unit, categories(name)')
        .eq('status', 'approved')
        .order('name', { ascending: true });
      if (error) console.error('Ops picker load err:', error);
      else setOpsPickerItems((data||[]).map(it => ({
        invId: it.inventory_id || "",
        name: it.name || "",
        hi: it.name_hindi || "",
        unit: it.unit || "kg",
        cat: it.categories?.name || "",
      })));
    } catch(e){ console.error('Ops picker load failed:', e); }
    setOpsPickerLoading(false);
  }
  // 9A — Commit Ops item selection into the row
  function selectOpsItem(item) {
    if (opsPickerIdx == null) return;
    const idx = opsPickerIdx;
    setIngForm(f => {
      const items = [...f.items];
      const cur = items[idx] || {};
      items[idx] = {
        type: 'inv',
        name: item.name,
        hi: item.hi,
        unit: item.unit || cur.unit || "kg",
        qty: cur.qty || 0,
        ops_inventory_id: item.invId || null,
        ...(cur.notes ? { notes: cur.notes } : {}),
      };
      return { ...f, items };
    });
    setIngDirty(true);
    setOpsPickerIdx(null);
    setOpsPickerSearch("");
  }
  // 9A — Commit BG recipe selection into the row
  function selectBgRecipe(recipe) {
    if (bgPickerIdx == null) return;
    const idx = bgPickerIdx;
    setIngForm(f => {
      const items = [...f.items];
      const cur = items[idx] || {};
      items[idx] = {
        type: 'bg',
        name: recipe.n,
        // V72: preserve cur.unit — was locked to kg/L; now full list allowed
        unit: cur.unit || "kg",
        qty: cur.qty || 0,
        ...(cur.notes ? { notes: cur.notes } : {}),
      };
      return { ...f, items };
    });
    setIngDirty(true);
    setBgPickerIdx(null);
    setBgPickerSearch("");
  }
  // 9E — lazy-load ingredient_item_map once per session for migration-nudge chips
  async function loadIimMapOnce() {
    if (iimLoaded) return;
    try {
      if (!supabase) return;
      const { data, error } = await supabase
        .from('ingredient_item_map')
        .select('ingredient_name, ops_inventory_id, ops_item_name');
      if (error) { console.warn('[9E] IIM load err:', error); return; }
      const m = {};
      (data || []).forEach(r => {
        if (r.ingredient_name && r.ops_inventory_id) {
          m[r.ingredient_name.toLowerCase().trim()] = {
            ops_inventory_id: r.ops_inventory_id,
            ops_item_name: r.ops_item_name || null,
          };
        }
      });
      setIimMap(m);
      setIimLoaded(true);
    } catch(e){ console.warn('[9E] IIM load failed:', e); }
  }
  // 9E — one-click upgrade a raw row to type='inv' using an ingredient_item_map hit
  function convertRowToInvFromIim(idx, iimHit) {
    if (!iimHit || !iimHit.ops_inventory_id) return;
    setIngForm(f => {
      const items = [...f.items];
      const cur = items[idx] || {};
      if (cur.isSection) return f;
      items[idx] = {
        type: 'inv',
        name: iimHit.ops_item_name || cur.name || "",
        hi: cur.hi || "",
        unit: cur.unit || "kg",
        qty: cur.qty || 0,
        ops_inventory_id: iimHit.ops_inventory_id,
        ...(cur.notes ? { notes: cur.notes } : {}),
      };
      return { ...f, items };
    });
    setIngDirty(true);
  }
  // 9A — All bg=true recipes across categories, for the BG picker list
  function getAllBgRecipes() {
    const out = [];
    for (const cat of safeArr(RECIPE_DB.cats)) {
      for (const r of safeArr(RECIPE_DB.recipes[cat.id])) {
        if (r.bg) out.push({ n: r.n, catId: cat.id, catName: cat.name || cat.id });
      }
    }
    return out;
  }
  // -- Bridge: resolve ingredients for any dish (new JSONB ? old format fallback) --
  
  function findRecipeAndCat(dishName) {
    if (!dishName) return null;
    for (const cat of safeArr(RECIPE_DB.cats)) {
      const recipes = safeArr(RECIPE_DB.recipes[cat.id]);
      const r = recipes.find(rx => rx.n.toLowerCase() === dishName.toLowerCase().trim());
      if (r) return { recipe: r, catId: cat.id };
    }
    return null;
  }

  async function saveIngredients() {
    if(!ingModal)return;
    // Build new-schema payload. Field names locked to `hi` and `qty_nv`.
    const items = ingForm.items.filter(it=>(it.name||"").trim()).map(it => {
      if (it.isSection) {
        const row = { isSection: true, name: it.name.trim() };
        if (it.hi) row.hi = (it.hi||"").trim();
        const yKg = it.yield?.kg==null||it.yield?.kg===""?null:Number(it.yield.kg);
        const yPcs = it.yield?.pcs==null||it.yield?.pcs===""?null:Number(it.yield.pcs);
        if((yKg&&yKg>0)||(yPcs&&yPcs>0)) row.yield = {kg:yKg||null, pcs:yPcs||null};
        return row;
      }
      const t = it.type;
      const qtyN = typeof it.qty === 'number' ? it.qty : parseFloat(it.qty) || 0;
      // 9A — type='inv': carries ops_inventory_id, still keeps name/hi/unit for display + fallback
      if (t === 'inv') {
        const row = {
          type: 'inv',
          name: it.name.trim(),
          hi: (it.hi||"").trim(),
          unit: it.unit || "kg",
          qty: qtyN,
        };
        if (it.ops_inventory_id) row.ops_inventory_id = it.ops_inventory_id;
        if (it.notes) row.notes = it.notes;
        return row;
      }
      // 9A — type='bg': name = bg recipe name.
      // V72: unit was formerly locked to kg/L; now any unit allowed. Demand
      // aggregation is unit-aware (kg↔gm, L↔ml). Non-mass/volume units
      // (pcs/slice/tsp/tbsp/Bot/tin/bunch/dozen) won't aggregate in the
      // demand scanner (see chef signal at bg demand pass).
      if (t === 'bg') {
        const row = {
          type: 'bg',
          name: it.name.trim(),
          unit: it.unit || "kg",
          qty: qtyN,
        };
        if (it.notes) row.notes = it.notes;
        return row;
      }
      // Default: raw (no type key, back-compat)
      const row = {
        name: it.name.trim(),
        hi: (it.hi||"").trim(),
        unit: it.unit || "kg",
        qty: qtyN,
      };
      if (it.notes) row.notes = it.notes;
      return row;
    });
    const payload = {
      base_pax: ingForm.base_pax || 300,
      base_yield: ingForm.base_yield || {kg:null, pcs:null},
      items,
    };
    // Update local RECIPE_DB — matched by id when known, since two recipes can
    // share the same name (and even the same category): a dish_name+category_id
    // filter would silently overwrite every row that matches, not just this one.
    const catRecipes=safeArr(RECIPE_DB.recipes[ingModal.catId]);
    const ri=ingModal.recipeId!=null ? catRecipes.findIndex(r=>r.id===ingModal.recipeId) : catRecipes.findIndex(r=>r.n===ingModal.recipeName);
    if(ri>=0) catRecipes[ri].ingredients=payload;
    // Persist to Supabase
    try {
      if(supabase){
        const q=supabase.from('recipes').update({ingredients:payload});
        const {error}=await (ingModal.recipeId!=null ? q.eq('id',ingModal.recipeId) : q.eq('dish_name',ingModal.recipeName).eq('category_id',ingModal.catId));
        if(error) console.error('Ingredient save error:',error);
        else console.log('✅ Ingredients saved for',ingModal.recipeName,'—',items.length,'items');
      }
    }catch(e){console.error('Ingredient save failed:',e);}
    setIngDirty(false);
    if(sopRecipe&&sopRecipe.n===ingModal.recipeName) setSopRecipe(p=>({...p,ingredients:payload}));
    setIngModal(null);
  }

  // -- CSV Import/Export for Ingredients --
  function csvEscape(v){const s=v==null?"":String(v);return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
  function csvBuildFromRecipe(rec){
    const items=rec.ingredients?.items||[];
    const lines=["name,hi,unit,qty,isSection,notes"];
    for(const it of items){
      if(it.isSection) lines.push([csvEscape(it.name),csvEscape(it.hi||""),"","","true",""].join(","));
      else lines.push([csvEscape(it.name),csvEscape(it.hi||""),csvEscape(it.unit||"kg"),csvEscape(it.qty??""),"",csvEscape(it.notes||"")].join(","));
    }
    return "\uFEFF"+lines.join("\r\n");
  }
  function csvDownloadFromRecipe(rec){
    const text=csvBuildFromRecipe(rec);
    const pax=rec.ingredients?.base_pax||300;
    const fn=(rec.n||"recipe").replace(/[^\w\-]+/g,"_")+"_"+pax+"pax_ingredients.csv";
    const blob=new Blob([text],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a"); a.href=url; a.download=fn;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  function csvParseText(text){
    if(text.charCodeAt(0)===0xFEFF) text=text.slice(1);
    const rows=[]; let cur=[],field="",inQ=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(inQ){
        if(c==='"'){ if(text[i+1]==='"'){field+='"';i++;} else inQ=false; }
        else field+=c;
      } else {
        if(c==='"') inQ=true;
        else if(c===',') { cur.push(field); field=""; }
        else if(c==='\r') { /* skip */ }
        else if(c==='\n') { cur.push(field); rows.push(cur); cur=[]; field=""; }
        else field+=c;
      }
    }
    if(field!==""||cur.length){ cur.push(field); rows.push(cur); }
    return rows;
  }
  function csvImportParse(text){
    const rows=csvParseText(text);
    if(rows.length===0) return {items:[],warnings:["Empty file"]};
    const header=rows[0].map(h=>(h||"").trim().toLowerCase());
    const ix={name:header.indexOf("name"),hi:header.indexOf("hi"),unit:header.indexOf("unit"),qty:header.indexOf("qty"),isSection:header.indexOf("issection"),notes:header.indexOf("notes")};
    if(ix.name<0) return {items:[],warnings:["CSV must have a 'name' column in row 1"]};
    const validUnits=["kg","gm","L","ml","tsp","tbsp","pcs","slice","Bot","tin","bunch","dozen","Packets"];
    const items=[],warnings=[];
    for(let r=1;r<rows.length;r++){
      const row=rows[r];
      if(!row||row.every(c=>(c||"").trim()==="")) continue;
      const name=(row[ix.name]||"").trim();
      if(!name){warnings.push(`Row ${r+1}: no name, skipped`);continue;}
      const hi=ix.hi>=0?(row[ix.hi]||"").trim():"";
      const isSec=ix.isSection>=0&&/^(true|1|yes|y)$/i.test((row[ix.isSection]||"").trim());
      if(isSec){ const it={isSection:true,name}; if(hi) it.hi=hi; items.push(it); continue; }
      let unit=ix.unit>=0?(row[ix.unit]||"").trim():"kg";
      if(!unit) unit="kg";
      if(!validUnits.includes(unit)) warnings.push(`Row ${r+1}: unknown unit '${unit}', kept as-is`);
      const qtyRaw=ix.qty>=0?(row[ix.qty]||"").trim():"";
      let qty=0;
      if(qtyRaw!==""){ const p=parseFloat(qtyRaw); if(isNaN(p)) warnings.push(`Row ${r+1}: qty '${qtyRaw}' not numeric, defaulted to 0`); else if(p<0){ warnings.push(`Row ${r+1}: qty '${qtyRaw}' is negative, defaulted to 0`); } else qty=p; }
      const notes=ix.notes>=0?(row[ix.notes]||"").trim():"";
      const it={name,hi,unit,qty};
      if(notes) it.notes=notes;
      items.push(it);
    }
    return {items,warnings};
  }
  async function csvImportSave(){
    if(!csvImport?.parsedItems) return;
    const {recipe,catId,parsedItems}=csvImport;
    const payload={
      base_pax: recipe.ingredients?.base_pax||300,
      base_yield: recipe.ingredients?.base_yield||{kg:null,pcs:null},
      items: parsedItems,
    };
    const catRecipes=safeArr(RECIPE_DB.recipes[catId]);
    const ri=recipe.id!=null ? catRecipes.findIndex(r=>r.id===recipe.id) : catRecipes.findIndex(r=>r.n===recipe.n);
    if(ri>=0) catRecipes[ri].ingredients=payload;
    try{
      if(supabase){
        const q=supabase.from('recipes').update({ingredients:payload});
        const {error}=await (recipe.id!=null ? q.eq('id',recipe.id) : q.eq('dish_name',recipe.n).eq('category_id',catId));
        if(error){ console.error('CSV import save error:',error); alert('Save failed: '+error.message); return; }
        console.log('✅ CSV imported for',recipe.n,'—',parsedItems.length,'items');
      }
    }catch(e){ console.error('CSV import save failed:',e); alert('Save failed: '+e.message); return; }
    if(sopRecipe&&sopRecipe.n===recipe.n) setSopRecipe(p=>({...p,ingredients:payload}));
    setCsvImport(null);
  }

  // scaleEventId — REMOVED in Phase 4
  const [yieldAdjustPct, setYieldAdjustPct] = useState(100); // global multiplier applied to planned yields (100 = exactly as planned)
  const [yieldSavedPct,  setYieldSavedPct]  = useState(100); // last successfully persisted yield pct (drives Apply dirty state)
  const [yieldSaving,    setYieldSaving]    = useState(false);
  const [ingModal, setIngModal] = useState(null);
  const [ingForm, setIngForm] = useState({base_pax:300, base_yield:{kg:null, pcs:null}, items:[]});
  // 9A — type picker + Ops/BG picker state
  const [typePickerIdx, setTypePickerIdx] = useState(null);   // row idx showing type dropdown
  const [typePickerPos, setTypePickerPos] = useState(null);   // {top,left} of the open dropdown's trigger button, viewport coords
  const [opsPickerIdx, setOpsPickerIdx]   = useState(null);   // row idx picking Ops item
  const [bgPickerIdx, setBgPickerIdx]     = useState(null);   // row idx picking BG recipe
  const [opsPickerItems, setOpsPickerItems] = useState([]);   // lazy cache
  const [opsPickerLoading, setOpsPickerLoading] = useState(false);
  const [opsPickerSearch, setOpsPickerSearch] = useState("");
  const [bgPickerSearch, setBgPickerSearch] = useState("");
  // 9E — ingredient_item_map cache for migration nudges (lazy loaded on ing editor open)
  const [iimMap, setIimMap] = useState({});                    // {ingredient_name_lowercase: {ops_inventory_id, ops_item_name}}
  const [iimLoaded, setIimLoaded] = useState(false);
  // Ordering Sheet "Other" category override — a separate small fetch from
  // iimMap above (different purpose, different key normalization: this one
  // strips Hindi via normIngName so it lines up with a plain recipe
  // ingredient name, iimMap doesn't need to). {normIngName(name): category}
  const [ingrCatOverrides, setIngrCatOverrides] = useState({});
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await fetchAllRows(() => supabase.from('ingredient_item_map').select('ingredient_name, category_override'));
      if (cancelled) return;
      const m = {};
      (rows || []).forEach(r => { if (r.category_override) m[normIngName(r.ingredient_name)] = r.category_override; });
      setIngrCatOverrides(m);
    })();
    const ch = supabase.channel('iim-cat-rt').on('postgres_changes', { event: '*', schema: 'public', table: 'ingredient_item_map' }, (p) => {
      const row = p.new || p.old;
      if (!row || !row.ingredient_name) return;
      const key = normIngName(row.ingredient_name);
      setIngrCatOverrides(prev => {
        const n = { ...prev };
        if (p.eventType === 'DELETE' || !p.new || !p.new.category_override) delete n[key];
        else n[key] = p.new.category_override;
        return n;
      });
    }).subscribe();
    return () => { cancelled = true; supabase.removeChannel(ch); };
  }, []);
  async function saveIngrCategoryOverride(ingName, category) {
    const key = normIngName(ingName);
    setIngrCatOverrides(prev => { const n = { ...prev }; if (category) n[key] = category; else delete n[key]; return n; });
    const { error } = await supabase.from('ingredient_item_map').upsert(
      { ingredient_name: ingName, category_override: category || null },
      { onConflict: 'ingredient_name' }
    );
    if (error) console.error('[KitchenHub] saveIngrCategoryOverride failed:', error);
  }
  const [ingDirty, setIngDirty] = useState(false);
  const [csvImport, setCsvImport] = useState(null); // {recipe, catId, recipeName, basePax, currentCount, parsedItems, warnings} | null
  const [ingDragIdx, setIngDragIdx] = useState(null);
  function ingReorderTo(target) {
    if (ingDragIdx===null || ingDragIdx===target) return;
    setIngForm(f => {
      const items=[...f.items];
      const [moved]=items.splice(ingDragIdx,1);
      items.splice(target,0,moved);
      return {...f, items};
    });
    setIngDirty(true);
    setIngDragIdx(null);
  }
  // appliedScales — REMOVED in Phase 4 (superseded by events.yield_multiplier)
  // scalePlanRows — REMOVED in Phase 4 (superseded by evPlanRows for all events)
  const [evPlanRows, setEvPlanRows] = useState({}); // {[evId]: {[dishName]: production_plans row}} — loaded for all events currently in evList, drives yield-based ingredient scaling
  const [d1View, setD1View] = useState("all"); // "all" | "cont" | "new"
  const [d1FnFilter, setD1FnFilter] = useState("combined"); // "combined" | eventId
  const [tick, setTick] = useState(0);
  const [dishSignoff, setDishSignoff] = useState(null); // {evId,idx,mode:"completed"|"ready_for_transport",chefName,selfie}

  // -- Dish Name Mapping --
  const [showDishMap, setShowDishMap] = useState(false);
  // Reset-current flow: one modal drives the confirm, the stale-tab block and the
  // result, replacing the browser confirm()/alert() chain.
  const [resetModal, setResetModal] = useState(null);
  // Function picker for Reset. Present = the picker modal is open.
  const [resetPick, setResetPick] = useState(null);  // { evs:[…], dates:[today,tomorrow] }
  const [resetSel,  setResetSel]  = useState([]);    // selected event ids

  // Shared by both paths (single function goes straight to confirm, multiple
  // goes through the picker) so the delete behaves identically either way.
  // `partial` (optional): {combinedId, resetEvIds, survivingEvIds} — passed
  // whenever targetIds resets SOME but not ALL of a day's functions, so the
  // shared "__combined_"+day bucket (deliberately NOT in targetIds in that
  // case — wiping it would also erase the surviving functions' own combined
  // progress) gets corrected instead of silently going stale. See
  // combinedBucketAfterPartialReset's own header comment in
  // src/lib/kitchenDishKey.js for why this is needed at all. Omitted for a
  // full-day reset (targetIds already includes the combined id directly) or
  // a single-function reset with no other function that day to share with.
  function runReset(targetIds, doneLabel, partial){
    setResetModal(null);
    setResetPick(null);
    // Which dishes the reset events were tracking — computed from the state
    // as it is RIGHT NOW, since it needs their own rows before the delete
    // below removes them. Deliberately just the NAMES, not a full
    // correction: a correction computed from this same early snapshot and
    // applied later (after the round-trip below) would silently revert
    // anything that changed in the meantime — another tablet's realtime
    // echo, a local tap on an untouched dish, a survivor starting a touched
    // dish. The actual combined-bucket rebuild happens later, against the
    // LATEST state, once it's safe to apply (see below). Caught by
    // adversarial review 2026-11-22.
    //
    // flushSync: two setState calls already ran above this one in the same
    // click handler (setResetModal/setResetPick) — React does not guarantee
    // this updater runs eagerly/synchronously just because it's called from
    // an event handler (confirmed empirically against this project's real
    // react-dom build during review: a later setState call in the same
    // interaction is NOT guaranteed the same-tick treatment a fresh one
    // gets). `touchedNames` isn't actually READ until after the import()+
    // network round-trip below, by which point React will certainly have
    // flushed this update on its own regardless — but that's relying on
    // "always happens in practice" rather than an actual guarantee, which is
    // exactly the gap this same review found a real bug in just below (the
    // second setKitchenTracking call, where there's no such natural delay).
    let touchedNames = null;
    flushSync(() => {
      setKitchenTracking(p=>{
        const o = (p&&typeof p==="object") ? {...p} : {};
        if (partial) touchedNames = dishesTrackedByEvents(p, partial.resetEvIds);
        targetIds.forEach(id => { delete o[id]; });
        return o;
      });
    });
    try{localStorage.removeItem('ambria_kitchen_tracking');}catch(e){}
    try{localStorage.removeItem('ambria_kt');}catch(e){}
    import('../lib/supabase.js').then(function(mod){
      // Must `return` this promise into the outer chain -- otherwise a
      // genuine network failure here (the delete call itself rejecting,
      // not just resolving with {error}) was an unhandled rejection the
      // outer .catch() below never saw: the local optimistic clear above
      // had already applied, so the screen just sat on a wrongly-emptied
      // view with no "Reset failed" message and no way to tell the delete
      // never reached the server.
      return mod.supabase.from('kitchen_tracking').delete().in('ev_id', targetIds).then(function(r){
        if(r.error){
          console.error('KT scoped clear error:', r.error);
          setResetModal({ tone:"danger", icon:"alert", title:T2("Reset failed"), body:r.error.message });
          return;
        }
        if (!touchedNames || touchedNames.length === 0){
          setResetModal({ tone:"ok", icon:"check", title:T2("Reset complete"), body:doneLabel });
          return;
        }
        // The reset functions' own rows are confirmed gone — safe to
        // rebuild the combined bucket now. Computed against the LATEST
        // state (not the snapshot above), so anything that arrived during
        // the round-trip (a realtime echo, a tap on an untouched or even a
        // touched dish) is preserved rather than reverted.
        //
        // flushSync, not a plain setKitchenTracking call: this runs inside a
        // promise callback (after the import()+delete round-trip), by which
        // point this component has already re-rendered once from the FIRST
        // setKitchenTracking call above — React does not guarantee running a
        // later updater like this one synchronously/eagerly just because an
        // earlier one in the same function happened to (confirmed empirically
        // against this project's actual react-dom build during adversarial
        // review 2026-11-22: it does NOT run eagerly here, on React 19). Without
        // flushSync, `correction` below is read before the updater has
        // actually run, so it's always null, and the orphan-keys delete after
        // it never fires — the exact stale-server-row bug this whole fix
        // exists to close, just for the orphan path specifically.
        let correction = null;
        flushSync(() => {
          setKitchenTracking(p=>{
            const o = (p&&typeof p==="object") ? {...p} : {};
            correction = combinedBucketAfterPartialReset(p, partial.combinedId, touchedNames, partial.survivingEvIds);
            o[partial.combinedId] = correction.row;
            return o;
          });
        });
        if (!correction || correction.orphanKeys.length === 0) {
          setResetModal({ tone:"ok", icon:"check", title:T2("Reset complete"), body:doneLabel });
          return;
        }
        // A dish no surviving function shares any more. The ordinary sync
        // effect (App.jsx) uploads a SHARED dish's corrected/nulled fields
        // fine (its row is still present locally, just changed) — but it
        // only ever uploads keys present in the new state, never a key's
        // outright disappearance, so an orphaned dish_key needs its own
        // explicit delete here.
        return mod.supabase.from('kitchen_tracking').delete().eq('ev_id', partial.combinedId).in('dish_key', correction.orphanKeys).then(function(r2){
          if(r2.error){
            console.error('KT combined-bucket cleanup error:', r2.error);
            setResetModal({ tone:"danger", icon:"alert", title:T2("Reset failed"), body:r2.error.message });
            return;
          }
          setResetModal({ tone:"ok", icon:"check", title:T2("Reset complete"), body:doneLabel });
        });
      });
    }).catch(function(e){
      console.error('KT clear import error:', e);
      setResetModal({ tone:"danger", icon:"alert", title:T2("Reset failed"), body:String(e&&e.message||e) });
    });
  }
  const [dishMapSel, setDishMapSel] = useState({}); // {lmsName: recipeDishName}
  const [dishMapSaving, setDishMapSaving] = useState(false);
  const [dishMapSearch, setDishMapSearch] = useState("");
  const [dishMapDrop, setDishMapDrop] = useState(null); // lms_name of open dropdown row
  const [dishMapDropQ, setDishMapDropQ] = useState("");
  // "all" | "unlinked" | "mapped" | "auto" — the header chips double as filters.
  // With 163 dishes, the ~30 unlinked ones are the only actionable set, and
  // hunting for them by scrolling was the whole problem with this screen.
  const [dishMapFilter, setDishMapFilter] = useState("all");

  // -- Yield editing --
  const YIELD_UNITS = ["kg","gm","ltr","ml","piece","chafing dish"];
  const [editingYield, setEditingYield] = useState(false);
  const [yieldForm, setYieldForm] = useState({kg:"", pcs:""});

  // -- Yield Capture + Ingredient Usage Modal --
  const [yieldModal, setYieldModal] = useState(null);
  const [yieldQty, setYieldQty] = useState("");
  const [yieldUnit, setYieldUnit] = useState("kg");
  const [usageModal, setUsageModal] = useState(null);
  const [savingUsage, setSavingUsage] = useState(false);
  const [usageActuals, setUsageActuals] = useState({});
  function openUsageModal(dish, pax, isPrepDay, onConfirm) {
    setYieldModal({dish:dish, pax:pax, isPrepDay:isPrepDay, onConfirm:onConfirm});
    setYieldQty(""); setYieldUnit("kg");
  }
  function proceedToIngredientUsage() {
    if (!yieldModal) return;
    var ym = yieldModal;
    setYieldModal(null);
    var ingr = getIngrForDish(ym.dish.name, ym.pax);
    // What was actually made. Handed back to the caller so it lands on the dish
    // and the dispatch list can say how much is going out, not just how many.
    var qty = parseFloat(yieldQty) || null;
    var made = qty ? { madeQty: qty, madeUnit: yieldUnit } : null;
    if (ingr && ingr.length > 0) {
      setUsageModal({evId:ym.dish.fEvId, idx:ym.dish.fIdx, dishName:ym.dish.name, pax:ym.pax, isPrepDay:ym.isPrepDay, ingredients:ingr, onConfirm:ym.onConfirm, yieldQty:qty, yieldUnit:yieldUnit, made:made});
      setUsageActuals({});
    } else { ym.onConfirm(made); }
  }
  async function saveUsageAndDone() {
    if (!usageModal || savingUsage) return;
    const rows = usageModal.ingredients.map(ing => {
      const actual = usageActuals[ing.n];
      return { name: ing.n, hindi: ing.h||"", scaled_qty: Math.round(ing.q*100)/100, unit: ing.u, actual_qty: actual !== undefined && actual !== "" ? parseFloat(actual) : null };
    });
    setSavingUsage(true);
    try {
      // dbInsert throws on a genuine (non-retryable) failure and queues
      // offline writes for replay, unlike the raw .insert() this replaced —
      // that never checked {error} at all, so a rejected write looked
      // exactly like a successful one and the dish still got marked done
      // with the actual-usage figures silently gone for good.
      await dbInsert('ingredient_usage_log', { event_id: usageModal.evId, dish_name: usageModal.dishName, pax: usageModal.pax, ingredients: rows, is_prep_day: usageModal.isPrepDay, recorded_by: currentUser?.name||"Unknown", yield_qty: usageModal.yieldQty||null, yield_unit: usageModal.yieldQty?usageModal.yieldUnit:null });
    } catch(e) {
      console.error('Usage log save error:', e);
      setSavingUsage(false);
      // The kitchen's live progress (the dish is actually done, staff are
      // moving on) matters more than this analytics log, so this doesn't
      // block marking done the way a failed issue/FP write does — but it
      // must ask, not silently proceed, since cancelling keeps the modal
      // open with everything already entered so it can just be retried.
      const proceed = window.confirm(T2('Ingredient usage could NOT be saved')+': '+(e.message||e)+'. '+T2('Mark dish done anyway? The usage figures entered here will be lost.'));
      if (!proceed) return;
      usageModal.onConfirm(usageModal.made);
      setUsageModal(null);
      return;
    }
    setSavingUsage(false);
    usageModal.onConfirm(usageModal.made);
    setUsageModal(null);
  }

  // -- Analytics --
  const [analyticsEvId, setAnalyticsEvId] = useState(null);
  const [analyticsDate, setAnalyticsDate] = useState(null);
  const [calMo, setCalMo] = useState(()=>new Date().getMonth());
  const [calYr, setCalYr] = useState(()=>new Date().getFullYear());
  const ANA_VP={"Ambria Pushpanjali":{code:"AP",c:"#D85A30"},"Ambria Exotica":{code:"AE",c:"#BA7517"},"Manaktala Farm":{code:"MKT",c:"#2563EB"},"Ambria Restro":{code:"AR",c:"#1D9E75"},"Outdoor Catering (ODC)":{code:"ODC",c:"#7F77DD"},"Ambria Manaktala":{code:"AM",c:"#BA7517"}};
  const anaGp=v=>ANA_VP[v]||{code:"EV",c:"#2563EB"};
  const [usageLogs, setUsageLogs] = useState([]);
  const [analyticsExp, setAnalyticsExp] = useState(new Set());
  const [anSecModal, setAnSecModal] = useState(null);
  const [anFnSheet, setAnFnSheet] = useState(null); // Analytics (phone): the function open in a sheet
  useEffect(()=>{ if(tab!=="analytics") setAnFnSheet(null); },[tab]); // Analytics: the section (cid) whose dishes are open in a modal
  function toggleAnalyticsDish(n){setAnalyticsExp(p=>{const s=new Set(p);s.has(n)?s.delete(n):s.add(n);return s;});}
  function fetchUsageLogs(evIds){fetchAllRows(()=>supabase.from('ingredient_usage_log').select('*').in('event_id',evIds)).then(data=>setUsageLogs(data||[])).catch(()=>setUsageLogs([]));}
  // dbLoad('kitchen_tracking', ...) now only boots the last 3 days (see
  // db.js) to keep egress flat instead of growing forever — but Analytics
  // can look up ANY past event. historicalKt is a local, read-only cache
  // fetched on demand per event the moment it's actually opened here, kept
  // entirely separate from the `kt` prop/App.jsx's kitchenTracking state so
  // it can never trigger App.jsx's sync-to-Supabase effect (which would
  // otherwise treat these freshly-merged-in keys as new local edits and
  // write them straight back up).
  const [historicalKt, setHistoricalKt] = useState({});
  const KT_RESERVED_KEYS_LOCAL = useRef(new Set(["id","ev_id","dish_key","data","created_at","updated_at","client_id","client_write_ts"])).current;
  function fetchHistoricalKt(evIds, combinedKey){
    const wantedKeys=[...evIds,combinedKey].filter(Boolean).filter(k=>!(kt && kt[k]));
    if(wantedKeys.length===0) return;
    fetchAllRows(()=>supabase.from('kitchen_tracking').select('*').in('ev_id',wantedKeys)).then(rows=>{
      if(!rows||!rows.length) return;
      setHistoricalKt(prev=>{
        const merged={...prev};
        rows.forEach(row=>{
          if(KT_RESERVED_KEYS_LOCAL.has(row.dish_key)) return;
          if(!merged[row.ev_id]) merged[row.ev_id]={...(merged[row.ev_id]||{})};
          merged[row.ev_id]={...merged[row.ev_id],[row.dish_key]:row.data??{}};
        });
        return merged;
      });
    }).catch(e=>console.error('[Analytics] historical kitchen_tracking fetch failed:',e));
  }
  useEffect(()=>{
    if(tab!=="analytics"||!analyticsEvId) return;
    const aEvs=safeArr(events);
    const evIds=analyticsEvId==="__combined"?aEvs.map(e=>e.id):[analyticsEvId];
    if(evIds.length===0) return;
    fetchUsageLogs(evIds);
    // Live subscribe: refetch on any insert/update/delete for these event_ids
    let channel=null, mounted=true;
    if(mounted&&supabase){
      channel=supabase
        .channel('ing_usage_'+analyticsEvId)
        .on('postgres_changes',{event:'*',schema:'public',table:'ingredient_usage_log'},(payload)=>{
          const evId=payload.new?.event_id||payload.old?.event_id;
          if(evIds.includes(evId)) fetchUsageLogs(evIds);
        })
        .subscribe();
    }
    return ()=>{
      mounted=false;
      if(channel&&supabase) supabase.removeChannel(channel);
    };
  },[tab,analyticsEvId]);
  // Separate from the usage-log effect above on purpose: this one fires as
  // soon as a DATE is picked, before any single event is — so the per-date
  // event list's "tracked" badges resolve correctly for an old date without
  // needing the user to click into each event first. Scoped to just that
  // date's events, never the whole table.
  useEffect(()=>{
    if(tab!=="analytics") return;
    const aEvs=safeArr(events);
    // Analytics looks up past events (see the historicalKt comment above) —
    // picking the single latest date in the WHOLE table as a fallback could
    // land on a function booked years out that has no cooking data yet, so
    // prefer today-or-the-most-recent-past date first.
    const aDatesDesc=[...new Set(aEvs.map(e=>e.date))].sort().reverse();
    const aPastOrToday=aDatesDesc.filter(d=>d<=TODAY);
    const targetDate=analyticsDate||(analyticsEvId&&analyticsEvId!=="__combined"?aEvs.find(e=>e.id===analyticsEvId)?.date:null)||aPastOrToday[0]||aDatesDesc[aDatesDesc.length-1];
    if(!targetDate) return;
    const dateEvIds=aEvs.filter(e=>e.date===targetDate).map(e=>e.id);
    fetchHistoricalKt(dateEvIds,"__combined_"+targetDate);
  },[tab,analyticsEvId,analyticsDate]);

  // -- Planning (Phase 4) --
  const [planEvId, setPlanEvId] = useState(null);
  // Self-heal events.menu (the Kitchen-only mirror) the moment Planning opens
  // a function — otherwise a dish swapped in Items/FP only shows up here once
  // someone separately opens that event's Items or FP tab (which runs its own
  // self-heal). Combined-day mode spans multiple events; heal each of them.
  useEffect(function(){
    if(!planEvId) return;
    // syncKitchenMenuMirror only writes the DB — without patching this tab's
    // own `events` copy too, Planning kept showing the pre-heal menu (the
    // category counts wouldn't catch up) until a full page reload re-fetched
    // the already-corrected row. setEvents here is the raw local setter, not
    // the DB-writing wrapper — this is reflecting what's already in the DB.
    function heal(e){
      syncKitchenMenuMirror(e).then(function(menu){
        if(menu && setEvents) setEvents(function(prev){ return safeArr(prev).map(function(x){ return x.id===e.id ? {...x, menu:menu} : x; }); });
      });
    }
    const COMBINED_PREFIX = '__combined__:';
    if(typeof planEvId==='string' && planEvId.startsWith(COMBINED_PREFIX)){
      // "<from>..<to>" — a single date encodes as "<d>..<d>" (see
      // makeCombinedId below), so this one split handles both a single day
      // and a multi-day range.
      const raw = planEvId.slice(COMBINED_PREFIX.length);
      const sep = raw.indexOf('..');
      const from = sep>=0 ? raw.slice(0,sep) : raw;
      const to = sep>=0 ? raw.slice(sep+2) : raw;
      safeArr(events).filter(e=>e.date>=from && e.date<=to).forEach(heal);
    } else {
      const ev = safeArr(events).find(e=>e.id===planEvId);
      if(ev) heal(ev);
    }
  },[planEvId]);
  const [planSelDate, setPlanSelDate] = useState(null);
  // Phone only: the Planning function row a tap opened in a bottom sheet (its id),
  // and whether that sheet lists every dish or the first few.
  const [planFnSheet, setPlanFnSheet] = useState(null);
  const [planFnAll, setPlanFnAll] = useState(false);
  // In-app confirm / notice (KModal) for Planning's yield + ordering-sheet
  // actions, in place of the browser's own alert()/confirm() boxes. Same
  // promise pattern as DishLibrary's askConfirm: askConfirm resolves true/false,
  // askAlert resolves when it is dismissed.
  const [khDlg, setKhDlg] = useState(null);
  const askConfirm = o => new Promise(resolve => setKhDlg({ ...o, resolve }));
  const askAlert = o => new Promise(resolve => setKhDlg({ ...o, alertOnly: true, resolve }));
  const answerKhDlg = v => { const d = khDlg; setKhDlg(null); if (d) d.resolve(v); };
  // End date of a multi-day "plan between 2 dates" range — null means the
  // range is just planSelDate alone (the original single-day behaviour).
  const [planRangeEnd, setPlanRangeEnd] = useState(null);
  const [planCalMo, setPlanCalMo] = useState(()=>new Date().getMonth());
  const [planUnmappedOpen, setPlanUnmappedOpen] = useState(false); // Planning: the "Unmapped" list starts folded
  const [planSecModal, setPlanSecModal] = useState(null); // Planning: the section (cat id) whose dish table is open in a modal
  const [showDaySheet, setShowDaySheet] = useState(false); // Planning: the combined "Download Day Sheet" print overlay
  const [showManpowerPlan, setShowManpowerPlan] = useState(false); // Planning: the "Manpower Plan" editable screen, beside Day Sheet -- its own "Print" button opens ManpowerPlanPrint on top
  const [daySheetBreadDishes, setDaySheetBreadDishes] = useState(null); // Day Sheet: dish names tagged to the "Assorted Indian Breads"/"Meerut Ka Tandoor" dish_catalogue_sections — null until fetched once, then a Set (lazy, only on first open per session)
  const [daySheetCatSectionsById, setDaySheetCatSectionsById] = useState(null); // Day Sheet: every dish_catalogue_sections row, keyed by id ({name, sort_order, parent_section_id}) — the catalogue-section FALLBACK for a dish not found in its own function's package section list. Same lazy-once-per-session fetch as daySheetBreadDishes (and the same underlying query, extended with the extra columns), not re-fetched per event.
  const [planCalYr, setPlanCalYr] = useState(()=>new Date().getFullYear());
  const [planRows, setPlanRows] = useState({});          // {dishName: row}
  const [planDrafts, setPlanDrafts] = useState({});      // {dishName: string being edited}
  const [planPcsDrafts, setPlanPcsDrafts] = useState({}); // {dishName: pieces string being edited} — mirrors planDrafts' kg value, converted via the recipe's base_yield kg/pcs ratio
  const [planSaving, setPlanSaving] = useState(new Set());// dishNames currently saving
  const [planLoading, setPlanLoading] = useState(false);
  const [planIngrModal, setPlanIngrModal] = useState(null); // V74: {dish, effKg, mult, isOverride, yieldAdjustPct, pax}
  const [showOrderingSheet, setShowOrderingSheet] = useState(false); // section-wise ingredient ordering sheet modal; "Used in" popover + edit overrides are owned by OrderingSheetTable itself now
  // V74 — per-section ingredient panel UI state for Prep Day Collect from store view (session-local)
  const [d1SecIngrOpen, setD1SecIngrOpen] = useState({});   // { [catId]: bool }
  const [d1SecSearch,   setD1SecSearch]   = useState({});   // { [catId]: string }
  const [d1SecSort,     setD1SecSort]     = useState({});   // { [catId]: 'qty'|'name' }

  // Load production_plans whenever the selected event changes. Combined mode
  // has no single event_id — it derives its own view from evPlanRows instead
  // (already loaded for every event below), so skip this fetch entirely.
  useEffect(()=>{
    if(!planEvId || planEvId.startsWith('__combined__:')){ setPlanRows({}); setPlanDrafts({}); return; }
    let cancelled = false;
    setPlanLoading(true);
    supabase.from('production_plans').select('*').eq('event_id', planEvId).then(({data,error})=>{
      if(cancelled) return;
      if(error){ console.error('[production_plans load]', error); setPlanRows({}); }
      else {
        const map = {};
        (data||[]).forEach(row => { map[row.dish_name] = row; });
        setPlanRows(map);
      }
      setPlanDrafts({});
      setPlanLoading(false);
    }).catch(e=>{ if(!cancelled){ console.error('[production_plans load]', e); setPlanLoading(false);}});
    return ()=>{ cancelled=true; };
  },[planEvId]);

  // Day Sheet: lazy, one-time fetch of every dish tagged to the "Assorted
  // Indian Breads" / "Meerut Ka Tandoor" dish_catalogue_sections — per the
  // user's explicit ask, bread items are identified via the SALES CATALOGUE
  // section (dish_section_links), not the SOP/recipe category, so this is a
  // separate lookup from dishStatus()'s RECIPE_DB.cats resolution. Matched
  // by name rather than a hardcoded id since dish_catalogue_sections rows
  // are user-editable (DishSectionsEditor.jsx) with no stable id contract.
  useEffect(()=>{
    if(!showDaySheet || daySheetBreadDishes!==null) return;
    let cancelled = false;
    (async()=>{
      try{
        // Also used to build daySheetCatSectionsById below — one query, not
        // two, now that the catalogue-section-fallback grouping needs the
        // full row (sort_order/parent_section_id), not just id+name.
        const secRes = await supabase.from('dish_catalogue_sections').select('id, name, sort_order, parent_section_id');
        if(secRes.error) throw secRes.error;
        const sectionsById = {};
        (secRes.data||[]).forEach(s=>{ sectionsById[s.id] = s; });
        if(!cancelled) setDaySheetCatSectionsById(sectionsById);
        const breadSecIds = (secRes.data||[])
          .filter(s=>/assorted indian breads/i.test(s.name||'') || /meerut.*tandoor/i.test(s.name||''))
          .map(s=>s.id);
        if(breadSecIds.length===0){ if(!cancelled) setDaySheetBreadDishes(new Set()); return; }
        const linkRes = await supabase.from('dish_section_links').select('dish_name').in('section_id', breadSecIds);
        if(linkRes.error) throw linkRes.error;
        if(!cancelled) setDaySheetBreadDishes(new Set((linkRes.data||[]).map(r=>r.dish_name)));
      }catch(e){
        console.error('[DayDishSheet] failed to load bread-section dish list', e);
        if(!cancelled){
          setDaySheetBreadDishes(new Set());
          // Only if the catalogue-sections query itself never landed — a
          // failure in the LATER dish_section_links (bread) query must not
          // wipe out catalogue data that already loaded successfully a few
          // lines up, or every catalogue-fallback dish would show under
          // "Other" for the rest of the session.
          setDaySheetCatSectionsById(prev => prev===null ? {} : prev);
        }
      }
    })();
    return ()=>{ cancelled=true; };
  },[showDaySheet, daySheetBreadDishes]);

  // Day Sheet: lazy, one-time fetch of EVERY dish_section_links row (886
  // live rows as of writing — small enough to load whole, same as
  // MENU_PACKAGE_SECTIONS/RECIPE_DB are already cached whole) — the
  // catalogue-section FALLBACK for grouping a function's dish list by
  // package section (dayDishGroupInfoFor below): a dish the function's own
  // package doesn't list (an ad hoc addition, or a no-package event) still
  // needs a section to group under, resolved the same way
  // FunctionPlanPrintView.jsx's own dishSectionOrder/dishSectionName already
  // do for "one heading per dish on one printed sheet" — buildDishSectionsMap
  // + primarySectionFor's deterministic tie-break, not sectionIdsFor (that
  // one's for catalogue BROWSING, where a dish should show under every
  // section it belongs to — wrong fit for a printed list that needs exactly
  // one heading per dish).
  const [daySheetDishSectionLinks, setDaySheetDishSectionLinks] = useState(null); // buildDishSectionsMap() result, null until fetched once per session
  useEffect(()=>{
    if(!showDaySheet || daySheetDishSectionLinks!==null) return;
    let cancelled = false;
    (async()=>{
      try{
        const rows = await fetchAllRows(()=>supabase.from('dish_section_links').select('dish_name, section_id, sort_order, created_at'));
        if(!cancelled) setDaySheetDishSectionLinks(buildDishSectionsMap(rows));
      }catch(e){
        console.error('[DayDishSheet] failed to load dish_section_links', e);
        if(!cancelled) setDaySheetDishSectionLinks({});
      }
    })();
    return ()=>{ cancelled=true; };
  },[showDaySheet, daySheetDishSectionLinks]);

  // Day Sheet: which dishes actually belong to a function — read from
  // event_items (CLAUDE.md's own documented source of truth for "is this
  // dish selected"), NOT from events.menu (the Kitchen-only mirror
  // `menuArr()` reads everywhere else in this file). Reported live: the
  // mirror can disagree with what's actually ticked in the Menu Builder's
  // package/catalogue-section pills, so the Day Sheet specifically needs
  // the real selection, not the mirror every OTHER Kitchen Hub screen is
  // content to read.
  // Deliberately NOT event_item_placements — spot-checked live across 60
  // upcoming events and found a real one (100 event_items, only 65 with a
  // placement row — 35 selected dishes with none at all) where sourcing
  // from placements, even with an event_items fallback gated on "zero
  // placements", would have silently dropped those 35 dishes. event_items
  // alone has no such coverage gap; which catalogue section a dish sits
  // under is irrelevant to this feature's own grouping anyway (it prints by
  // SOP/recipe category, see dishStatus() below — unchanged by this fetch).
  // {event_id: Set<dishName>}, null until first loaded.
  const [daySheetDishesByEvent, setDaySheetDishesByEvent] = useState(null);
  // A fetch error also leaves daySheetDishesByEvent at {} — same shape as a
  // day with genuinely zero event_items anywhere. Without this flag,
  // daySheetMenuArr's "never opened, fall back to the mirror" branch below
  // couldn't tell a real network/Supabase failure from that, and would
  // silently fall every function on the day back to the events.menu mirror
  // on error — exactly the mirror-disagrees-with-real-selections bug this
  // fetch exists to avoid, with no visible sign anything had failed.
  const [daySheetDishesByEventFailed, setDaySheetDishesByEventFailed] = useState(false);
  // Inlines the same "__combined__:from..to" parsing the Planning tab IIFE's
  // own isCombinedId/combinedRangeOf do, so this top-level effect can
  // compute the same event-id set dateEvs itself resolves to, without
  // needing those IIFE-scoped helpers to exist outside a render.
  const daySheetEvIdsKey = useMemo(()=>{
    if(!showDaySheet || !planSelDate) return '';
    // Must mirror the Planning tab's own upcomingEvs exactly (see its own
    // comment) — a past-date selection needs its events found here too, or
    // a chef opening a historical Day Sheet gets a correctly non-empty
    // calendar day but an empty print-out.
    const upcoming = evList;
    let ids;
    if(planEvId && typeof planEvId==='string' && planEvId.startsWith('__combined__:')){
      const raw = planEvId.slice('__combined__:'.length);
      const sep = raw.indexOf('..');
      const from = sep>=0 ? raw.slice(0,sep) : raw;
      const to = sep>=0 ? raw.slice(sep+2) : raw;
      ids = upcoming.filter(e=>e.date>=from && e.date<=to).map(e=>e.id);
    } else {
      ids = upcoming.filter(e=>e.date===planSelDate).map(e=>e.id);
    }
    // '' is reserved for "the sheet isn't open" (the effect below treats it
    // as "reset to null" — i.e. nothing to show yet, still loading). Without
    // this sentinel, a genuinely empty id list ALSO joins to '' — a realtime
    // delete removing the viewed date's last function while the sheet is
    // already open would then look identical to "sheet just closed," and
    // the loading spinner (gated on daySheetDishesByEvent===null) would spin
    // forever instead of correctly settling on "no dishes."
    return ids.length>0 ? ids.slice().sort().join(',') : '__none__';
  },[showDaySheet, planSelDate, planEvId, evList]);
  useEffect(()=>{
    if(!daySheetEvIdsKey){ setDaySheetDishesByEvent(null); setDaySheetDishesByEventFailed(false); return; }
    if(daySheetEvIdsKey==='__none__'){ setDaySheetDishesByEvent({}); setDaySheetDishesByEventFailed(false); return; }
    const ids = daySheetEvIdsKey.split(',').filter(Boolean);
    // Reset to null (not left holding the PREVIOUS key's data) the moment
    // the key itself changes, not just when the sheet closes — otherwise a
    // realtime add/remove changing which events are "today's" while the
    // sheet is already open kept showing the old fetch's result (and
    // daySheetLoading staying false) for the one round trip until this
    // refetch actually lands, which looked like "loaded, but empty" rather
    // than "still loading" for that window.
    let cancelled = false;
    setDaySheetDishesByEvent(null);
    setDaySheetDishesByEventFailed(false);
    (async()=>{
      try{
        // fetchAllRows, not a bare .select() — a busy day's combined
        // event_items across every function can exceed Supabase's default
        // 1000-row cap (confirmed live: 6 functions on one real day already
        // totalled 1007 rows), which a plain .in() query silently truncates
        // rather than erroring on.
        //
        // .order('ordering', {ascending:true}) is NOT optional here — without
        // it, Postgres is free to return these rows in a different order on
        // every call (same root cause eventItems.js's own loadEventMenuArr
        // already documents and fixes for this exact table). fetchAllRows
        // pages through .range() in a loop, and with no stable sort across
        // the two paginated requests a >1000-row day's result can silently
        // DROP whichever rows land in the gap between the two differently-
        // ordered scans — reproduced live: a 2026-12-05 day with ~1466 total
        // event_items rows across 11 functions silently lost every dish for
        // 2 of them (Himanshu, Vivek) from the Day Sheet, with no error
        // anywhere, while those same functions' dishes resolved completely
        // normally via dishStatus() in the Planning tab's own per-event view
        // (which doesn't go through this fetch). `ordering` is the column
        // every other event_items query in this codebase already sorts by.
        const rows = await fetchAllRows(()=>supabase.from('event_items').select('event_id, dish_name').in('event_id', ids).order('ordering', { ascending: true }));
        const byEvent = {};
        rows.forEach(r=>{ (byEvent[r.event_id] = byEvent[r.event_id] || new Set()).add(r.dish_name); });
        if(!cancelled) setDaySheetDishesByEvent(byEvent);
      }catch(e){
        console.error('[DayDishSheet] failed to load real per-function selection', e);
        if(!cancelled){ setDaySheetDishesByEvent({}); setDaySheetDishesByEventFailed(true); }
      }
    })();
    return ()=>{ cancelled=true; };
  },[daySheetEvIdsKey]);

  // Day Sheet: real event_item_placements rows for the day's functions — the
  // authoritative "which catalogue section(s) is this dish actually placed
  // under, for THIS function" answer. Unlike daySheetDishesByEvent just
  // above (which deliberately does NOT source the dish SELECTION from this
  // table — see that fetch's own comment on the 35/100 coverage gap), this
  // is safe to use for GROUPING: a dish with zero placement rows here simply
  // falls through to dayDishGroupInfoFor's existing package/catalogue
  // fallback below, unchanged from today.
  // A dish CAN have 2+ placement rows for one event — Menu Builder's own
  // multi-pill placement UI allows placing one dish under e.g. both "Chaat
  // Station" and "Assembly" at once (same real data FunctionPlanPrintView.jsx's
  // dishPrintPlacements already prints every one of, for the Function Plan).
  // Reported live: a dish placed under both for one function only ever
  // printed on the Day Sheet under one of them, because grouping used to
  // resolve to a single section no matter how many real placements existed.
  // {event_id: {dish_name: [catalogue_section_id, ...]}}, null until fetched.
  const [daySheetPlacementsByEvent, setDaySheetPlacementsByEvent] = useState(null);
  useEffect(()=>{
    if(!daySheetEvIdsKey){ setDaySheetPlacementsByEvent(null); return; }
    if(daySheetEvIdsKey==='__none__'){ setDaySheetPlacementsByEvent({}); return; }
    const ids = daySheetEvIdsKey.split(',').filter(Boolean);
    let cancelled = false;
    setDaySheetPlacementsByEvent(null);
    (async()=>{
      try{
        const rows = await fetchAllRows(()=>supabase.from('event_item_placements').select('event_id, dish_name, catalogue_section_id').in('event_id', ids).order('id', { ascending: true }));
        const byEvent = {};
        rows.forEach(r=>{
          if(!r.catalogue_section_id) return;
          const m = (byEvent[r.event_id] = byEvent[r.event_id] || {});
          (m[r.dish_name] = m[r.dish_name] || []).push(r.catalogue_section_id);
        });
        if(!cancelled) setDaySheetPlacementsByEvent(byEvent);
      }catch(e){
        console.error('[DayDishSheet] failed to load event_item_placements', e);
        if(!cancelled) setDaySheetPlacementsByEvent({});
      }
    })();
    return ()=>{ cancelled=true; };
  },[daySheetEvIdsKey]);

  // Day Sheet: the admin-editable "which Timings field does this section
  // heading show" map (section_timing_map) — lazy, one-time fetch per
  // session, same pattern as the bread-dishes/dish_section_links fetches
  // above. Null until fetched; an empty Map (not null) once loaded, even on
  // failure, so DayDishSheetPrint can tell "still loading" from "nothing
  // mapped yet" the same way it already does for orderedGroups/loading.
  const [daySheetSectionTimingMap, setDaySheetSectionTimingMap] = useState(null);
  useEffect(()=>{
    if(!showDaySheet || daySheetSectionTimingMap!==null) return;
    let cancelled = false;
    (async()=>{
      try{
        const rows = await fetchAllRows(()=>supabase.from('section_timing_map').select('section_label, timing_field'));
        if(!cancelled) setDaySheetSectionTimingMap(buildSectionTimingLookup(rows));
      }catch(e){
        console.error('[DayDishSheet] failed to load section_timing_map', e);
        if(!cancelled) setDaySheetSectionTimingMap(new Map());
      }
    })();
    return ()=>{ cancelled=true; };
  },[showDaySheet, daySheetSectionTimingMap]);

  // Day Sheet: child catalogue-section NAME -> its PARENT's name — lets a
  // subsection heading with no mapping of its OWN inherit its parent
  // section's mapped timing instead of showing nothing (see
  // DayDishSheetPrint.jsx's resolveTimingField). Per the user's explicit
  // ask: map a timing once on the parent section, and every one of its
  // sub-sections picks it up automatically — a direct mapping on the
  // subsection itself, if one exists, still wins (buildSectionParentByChildName
  // is pure/unit-tested in sectionTimingMap.test.js). Built off
  // daySheetCatSectionsById, already fetched whole for the bread-dishes
  // lookup above — no new fetch needed.
  const daySheetSectionParentNameByChildName = useMemo(()=>{
    return buildSectionParentByChildName(daySheetCatSectionsById);
  },[daySheetCatSectionsById]);

  // Day Sheet: per-function Timings (event_function_plans.*_time) for
  // whichever fields a section mapping might point at — keyed the same way,
  // and refetched on the same trigger, as the event_items fetch just above
  // (a new day/range selection needs new functions' timings too).
  const [daySheetTimingsByEvent, setDaySheetTimingsByEvent] = useState(null); // {event_id: event_function_plans row}, null until fetched
  useEffect(()=>{
    if(!daySheetEvIdsKey){ setDaySheetTimingsByEvent(null); return; }
    if(daySheetEvIdsKey==='__none__'){ setDaySheetTimingsByEvent({}); return; }
    const ids = daySheetEvIdsKey.split(',').filter(Boolean);
    // Reset to null (not left holding the PREVIOUS key's data) the moment the
    // key itself changes — same reasoning as daySheetDishesByEvent's own
    // reset just above: otherwise a realtime add/remove changing which
    // events are "today's" while the sheet is already open keeps showing the
    // old fetch's timings for the one round trip until this refetch lands.
    let cancelled = false;
    setDaySheetTimingsByEvent(null);
    (async()=>{
      try{
        // assembly_enabled isn't itself a TIMING_FIELD_GROUPS entry (that list
        // is just field id/label/end pairs) but formatSectionTiming() now
        // gates assembly_time's display on it, so it has to be fetched
        // alongside assembly_time or that gate always reads as "off".
        // guest_preference rides along on this same fetch (DayDishSheetPrint.jsx
        // prints it on every function's own card, same per-function FP data
        // this query already carries) rather than a second round trip just for
        // one more column.
        const timingCols = ['event_id', 'assembly_enabled', 'guest_preference'].concat(TIMING_FIELD_GROUPS.map(g=>g.id)).concat(TIMING_FIELD_GROUPS.filter(g=>g.end).map(g=>g.end));
        const rows = await fetchAllRows(()=>supabase.from('event_function_plans').select(timingCols.join(',')).in('event_id', ids));
        const byEvent = {};
        rows.forEach(r=>{ byEvent[r.event_id] = r; });
        if(!cancelled) setDaySheetTimingsByEvent(byEvent);
      }catch(e){
        console.error('[DayDishSheet] failed to load event_function_plans timings', e);
        if(!cancelled) setDaySheetTimingsByEvent({});
      }
    })();
    return ()=>{ cancelled=true; };
  },[daySheetEvIdsKey]);

  // Same post-selection filtering menuArr() applies (outsourced dishes,
  // external caterer, pinned-dept exclusions) — just sourced from the real
  // event_items fetch above instead of the stale events.menu mirror.
  //
  // Per-function fallback: a function whose Items tab has never been opened
  // has ZERO event_items rows — not "selections that happen to be empty."
  // Without this, such a function (e.g. a brand-new test booking) prints
  // "0 dishes" forever, even though a package/menu IS assigned and mirrored
  // onto events.menu. So once daySheetDishesByEvent has actually loaded (not
  // null — mid-fetch must still render as empty, not fall back early), any
  // function with no real event_items rows at all falls back to menuArr(ev)
  // (the events.menu mirror, with its own equivalent filtering). The moment
  // a function has ANY real event_items rows, this keeps trusting them
  // exclusively, same as before — that's what protects the original
  // Tanya Ahlawat bug fix (mirror disagreeing with real per-dish section
  // reassignments) for every function that HAS actually been customized.
  // Also gated on !daySheetDishesByEventFailed — a fetch error leaves
  // daySheetDishesByEvent at {}, identical in shape to "genuinely zero
  // event_items on this day," and must NOT be read as "never opened" or
  // every function on the day would silently fall back to the mirror.
  function daySheetMenuArr(ev){
    if (ev.external_caterer) return [];
    const realSet = (daySheetDishesByEvent||{})[ev.id];
    if (daySheetDishesByEvent !== null && !daySheetDishesByEventFailed && (!realSet || realSet.size === 0)) {
      return menuArr(ev);
    }
    let arr = Array.from(realSet || []);
    const out = ev.outsourced_dishes;
    if (Array.isArray(out) && out.length > 0) {
      const skip = new Set(out);
      arr = arr.filter(n => !skip.has(n));
    }
    arr = arr.filter(n => !pinnedDeptForDish(n));
    return arr;
  }

  // Precomputed ONCE per actual data change, not per (dish, function) pair —
  // the Planning tab's own `dayContributingEvsForDish` used to be
  // `dish => dateEvs.filter(ev => daySheetMenuArr(ev).includes(dish))`,
  // called once per dish per function from the Day Sheet print view. Each
  // call re-scanned every one of the day's events AND rebuilt that event's
  // whole menu array (including re-running pinnedDeptForDish's regexes on
  // every dish in it) from scratch — effectively O(functions² × dishes per
  // menu) for the whole sheet, re-paid on EVERY render. This tab re-renders
  // every second (its own tick), so a busy day's Day Sheet was silently
  // redoing that full quadratic scan once a second for as long as the sheet
  // stayed open — confirmed by adversarial review as the actual cause of a
  // reported near-minute-long freeze, not the (already-fast) Supabase query.
  // Builds the map the other way around instead: walk each of the day's
  // events' menus exactly once, so a later per-dish lookup is a plain O(1)
  // Map.get — and only recomputes when the day's real dish selection or
  // event-id set actually changes, not on every tick.
  const dayDishToEvs = useMemo(()=>{
    const map = new Map();
    if (!showDaySheet || !daySheetEvIdsKey || daySheetEvIdsKey==='__none__') return map;
    const idSet = new Set(daySheetEvIdsKey.split(',').filter(Boolean));
    // Order doesn't matter here — this map is only ever read for per-dish
    // MEMBERSHIP (which events contributed a given dish), never iterated for
    // display. The Day Sheet's own printed function order comes from its
    // dateEvs prop, which is already date/time-sorted (see upcomingEvs).
    evList.forEach(ev=>{
      if (!idSet.has(ev.id)) return;
      daySheetMenuArr(ev).forEach(dish=>{
        if (!map.has(dish)) map.set(dish, []);
        map.get(dish).push(ev);
      });
    });
    return map;
  },[showDaySheet, daySheetEvIdsKey, daySheetDishesByEvent, evList]);

  // Day Sheet: per function, where a dish sorts/groups within that
  // function's own dish list for one SOP section — PACKAGE SECTION first (in
  // that function's own package's defined order), falling back to the
  // dish's CATALOGUE section (daySheetDishSectionLinks) for anything the
  // package doesn't list. Catalogue-fallback entries always sort AFTER every
  // package-matched one (CATALOGUE_FALLBACK_ORDER_BASE) — package-defined
  // dishes lead, ad hoc/no-package ones trail, never interleaved (the two
  // use unrelated numbering, package section order vs. catalogue sort_order,
  // so there's no meaningful way to interleave them anyway). A dish
  // resolving to neither (no package match, no catalogue link at all) gets
  // `key: null`, which DayDishSheetPrint.jsx's own groupDishesFor buckets
  // under "Other".
  //
  // Also builds catIdToPkgInfo: catalogue_section_id -> this same {key,
  // order, label} whenever that id resolves to one of the package's own
  // sections/subsections (by name — MENU_PACKAGE_SECTIONS carries no
  // catalogue_section_id of its own, same id-first/name-second convention
  // EventMenuBuilderView.jsx's own catalogueIdFor already uses). This lets
  // dayDishGroupInfoFor below resolve a REAL event_item_placements row back
  // to the package's own slot/name when it lands on a package-native
  // section, instead of a second, differently-keyed/differently-named
  // catalogue-fallback group for the exact same physical section.
  //
  // One Map built per DAY, not per (dish, function) call — same reasoning as
  // dayDishToEvs above: this used to be recomputed from scratch per lookup,
  // which re-ran every second off this tab's own tick.
  const CATALOGUE_FALLBACK_ORDER_BASE = 1000000;
  const dayDishGroupInfoByEvent = useMemo(()=>{
    const out = {}; // eventId -> { map: Map<dishName,{key,order,subOrder,label}>, catIdToPkgInfo: Map<catId,{key,order,label}> }
    if (!showDaySheet || !daySheetEvIdsKey || daySheetEvIdsKey==='__none__') return out;
    const idSet = new Set(daySheetEvIdsKey.split(',').filter(Boolean));
    const catSections = daySheetCatSectionsById || {};
    const catIdByName = {};
    Object.keys(catSections).forEach(id=>{
      const n = (catSections[id].name||'').toLowerCase().trim();
      if (n && catIdByName[n]==null) catIdByName[n] = catSections[id].id;
    });
    evList.forEach(ev=>{
      if (!idSet.has(ev.id)) return;
      const pkgName = resolvePkgName(ev.menu_package || ev.menuPackage);
      const pkgSecs = pkgName ? MENU_PACKAGE_SECTIONS[pkgName] : null;
      const map = new Map();
      const catIdToPkgInfo = new Map();
      if (pkgSecs) {
        let order = 0;
        pkgSecs.forEach(sec=>{
          // key is 'pkg:'+order, NOT the section's own name — two sections
          // (or a section and a subsection) sharing a display name is real
          // (packages often reuse a catalogue section's own name), and
          // grouping by name alone would silently merge them into one
          // heading with an arbitrary position (whichever dish happened to
          // be seen first in g.items' own, otherwise-meaningless order).
          // order is already unique per section/subsection within this one
          // event's own package map, so it doubles as a stable group identity.
          // id-first, name-second — same convention
          // useMenuItemGrouping.js's own catalogueIdFor already uses. A
          // package section's `catalogue_section_id` (set by
          // MenuPackagesView.jsx's linkSectionToCatalogue) can legitimately
          // outlive a later rename of either side (renameSection changes
          // sec.name independently of the link), so name-only matching here
          // missed a real, supported case and misgrouped a dish whose
          // placement pointed at such a section (caught by review).
          const topCatId = sec.catalogue_section_id || catIdByName[(sec.name||'').toLowerCase().trim()];
          if (topCatId!=null && !catIdToPkgInfo.has(topCatId)) catIdToPkgInfo.set(topCatId, {key:'pkg:'+order, order, label: sec.name});
          (sec.dishes||[]).forEach((name, i)=>{ if (name && !map.has(name)) map.set(name, {key:'pkg:'+order, order, subOrder:i, label: sec.name}); });
          order++;
          (sec.subsections||[]).forEach(sub=>{
            const subCatId = sub.catalogue_section_id || catIdByName[(sub.name||'').toLowerCase().trim()];
            if (subCatId!=null && !catIdToPkgInfo.has(subCatId)) catIdToPkgInfo.set(subCatId, {key:'pkg:'+order, order, label: sub.name});
            (sub.dishes||[]).forEach((name, i)=>{ if (name && !map.has(name)) map.set(name, {key:'pkg:'+order, order, subOrder:i, label: sub.name}); });
            order++;
          });
        });
      }
      out[ev.id] = { map, catIdToPkgInfo };
    });
    return out;
  },[showDaySheet, daySheetEvIdsKey, evList, daySheetCatSectionsById]);

  // Returns an ARRAY of {key, order, subOrder, label} — almost always one
  // entry, but 2+ when the function's own real event_item_placements rows
  // place this dish under 2+ catalogue sections at once (e.g. both "Chaat
  // Station" and "Assembly" — see the placements fetch's own comment above).
  // DayDishSheetPrint.jsx's groupDishesFor prints the dish under every
  // entry returned here, not just the first.
  function dayDishGroupInfoFor(eventId, dishName){
    const evInfo = dayDishGroupInfoByEvent[eventId];
    const pkgMap = evInfo && evInfo.map;
    const catIdToPkgInfo = evInfo && evInfo.catIdToPkgInfo;
    const catSections = daySheetCatSectionsById || {};
    const pkgDishHit = pkgMap && pkgMap.get(dishName);
    const placementIds = ((daySheetPlacementsByEvent||{})[eventId]||{})[dishName];
    if (placementIds && placementIds.length > 0) {
      const seen = new Set();
      const infos = [];
      placementIds.forEach(sid=>{
        if (seen.has(sid)) return;
        seen.add(sid);
        // Lands on a package-native section — reuse that section's own
        // key/order/label (and, when this dish is itself one of that
        // section's native picks, its own defined subOrder too) so the
        // common case prints byte-for-byte the same as before this fix.
        const pkgCatHit = catIdToPkgInfo && catIdToPkgInfo.get(sid);
        if (pkgCatHit) {
          const subOrder = (pkgDishHit && pkgDishHit.key === pkgCatHit.key) ? pkgDishHit.subOrder : 0;
          infos.push({ key: pkgCatHit.key, order: pkgCatHit.order, subOrder, label: pkgCatHit.label });
          return;
        }
        // No package covers this id (ad hoc section, or a no-package
        // event) — same catalogue-fallback order space dayDishGroupInfoFor
        // has always used for a dish with no package match at all.
        const sec = catSections[sid];
        if (!sec) return; // a placement pointing at a section this fetch doesn't know — skip rather than guess
        const parent = sec.parent_section_id && catSections[sec.parent_section_id];
        const orderKey = parent ? (parent.sort_order||0)*1000 + (sec.sort_order||0) : (sec.sort_order||0)*1000;
        infos.push({ key: 'cat:'+sid, order: CATALOGUE_FALLBACK_ORDER_BASE + orderKey, subOrder: 0, label: sec.name });
      });
      if (infos.length > 0) return infos;
      // Every placement id failed to resolve to a known section (fetch
      // ordering edge case) — fall through to the pre-placements logic
      // below rather than returning nothing for a dish that IS selected.
    }
    if (pkgDishHit) return [pkgDishHit];
    const sid = primarySectionFor(dishName, daySheetDishSectionLinks || {});
    // Lands on a section the package ITSELF already has a native slot for
    // (e.g. an ad hoc dish whose catalogue default is "Chaat Station", the
    // exact same real section a different dish already matched via the
    // package's own dish list) — reuse that native group instead of
    // minting a second 'cat:'+sid one. Without this, two physically
    // identical sections (same catalogue_section_id) printed as two
    // separate same-name/same-timing headings for one function, because
    // 'pkg:'+order and 'cat:'+sid are different key spaces even when they
    // resolve to the same real section. Reported live: an ad hoc "Dahi
    // Bhalla" (no package match, no real placement row) printed its own
    // standalone second "Chaat Station" block after every other section.
    const pkgCatHit = sid!=null && catIdToPkgInfo && catIdToPkgInfo.get(sid);
    if (pkgCatHit) return [{ key: pkgCatHit.key, order: pkgCatHit.order, subOrder: 0, label: pkgCatHit.label }];
    const sec = sid && catSections[sid];
    if (!sec) return [{ key: null, order: Infinity, subOrder: 0, label: null }];
    const parent = sec.parent_section_id && catSections[sec.parent_section_id];
    const orderKey = parent ? (parent.sort_order||0)*1000 + (sec.sort_order||0) : (sec.sort_order||0)*1000;
    // key is 'cat:'+sid (the catalogue section's own real id), not its name
    // — same reasoning as the package branch above: a catalogue section can
    // share a name with another one (or with a package section), and the
    // id is the one thing guaranteed not to collide.
    return [{ key: 'cat:'+sid, order: CATALOGUE_FALLBACK_ORDER_BASE + orderKey, subOrder: 0, label: sec.name }];
  }

  // -- Sync yieldAdjustPct + yieldSavedPct UI from event.yield_multiplier when a Planning event is selected (Phase 3) --
  useEffect(()=>{
    if(!planEvId) return;
    if(planEvId.startsWith('__combined__:')){
      // No single event's multiplier applies to a combined day — start from
      // the pax-tier default for the day's combined pax each time; Apply
      // then writes that value (and pins it) uniformly to every function.
      const date = planEvId.slice('__combined__:'.length);
      const totalPax = evList.filter(e=>e.date===date).reduce((s,e)=>s+(+e.pax||0),0);
      const pct = defaultYieldPctForPax(totalPax);
      setYieldAdjustPct(pct);
      setYieldSavedPct(pct);
      return;
    }
    const ev = evList.find(e=>e.id===planEvId);
    if(!ev) return;
    // yield_multiplier_auto:false means a chef has explicitly Applied a
    // value for this event — that pin sticks regardless of pax. Still true
    // (the default, including for any event from before this column
    // existed) means nobody has touched it yet, so the pax-tier default
    // applies instead of a flat 100%.
    const pct = ev.yield_multiplier_auto===false
      ? Math.round((Number(ev.yield_multiplier)||1.0) * 100)
      : defaultYieldPctForPax(ev.pax);
    setYieldAdjustPct(pct);
    setYieldSavedPct(pct);
    // Deliberately NOT depending on evList — realtime updates from other tabs shouldn't clobber a slider mid-drag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[planEvId]);

  // -- Yield multiplier is now saved on explicit Apply click (see Yield Adjustment card in Planning tab render).
  //    Debounced auto-save removed — was too easy to trigger unintended cascades on Event Day / Prep Day scaling.

  // scaleEventId useEffect — REMOVED in Phase 4

  // -- Load production_plans for ALL events in evList (Path B: drives yield-based ingredient scaling on Event Day + Prep Day tabs) --
  const evListIds = useMemo(()=>Array.from(new Set((evList||[]).map(e=>e.id))).sort().join(","),[evList]);
  useEffect(()=>{
    const ids = evListIds ? evListIds.split(",").filter(Boolean) : [];
    if(!ids.length){ setEvPlanRows({}); return; }
    let cancelled=false;
    fetchAllRows(()=>supabase.from('production_plans').select('*').in('event_id', ids)).then((data)=>{
      if(cancelled) return;
      const map={};
      (data||[]).forEach(row=>{
        if(!map[row.event_id]) map[row.event_id]={};
        map[row.event_id][row.dish_name]=row;
      });
      setEvPlanRows(map);
    }).catch(e=>{ if(!cancelled) console.error('[evPlanRows load]', e); });
    return ()=>{ cancelled=true; };
  },[evListIds]);

  // Save (upsert or delete) a single dish yield for the current event.
  // `ctx` = { evId, evDate, venue, recipe }.
  async function savePlanYield(dish, rawVal, ctx, section){
    // If section given → merge into section_yields blob and recompute target_yield_kg = sum
    // If section null → treat rawVal as whole-dish target_yield_kg (legacy path)
    const trimmed = (rawVal==null?"":String(rawVal)).trim();
    const num = trimmed==="" ? null : parseFloat(trimmed);
    const draftKey = section ? (dish+"|"+section) : dish;
    const savingKey = draftKey;
    setPlanSaving(p=>{const s=new Set(p);s.add(savingKey);return s;});
    try{
      if(section){
        // Fresh-fetch-then-merge: two chefs pinning different sections of
        // the same dish around the same time used to each merge onto
        // whatever this tab loaded once at open (no realtime here) — the
        // second save's stale section_yields snapshot predated the first
        // chef's pin, silently erasing it when this save's full-row upsert
        // went out. A typed 0 is a real pin (chef is saying "skip this
        // section"), not a blank — only an actual empty/invalid entry
        // clears it.
        const freshRes = await supabase.from('production_plans').select('id, section_yields').eq('event_id',ctx.evId).eq('dish_name',dish).maybeSingle();
        if(freshRes.error) throw freshRes.error;
        const fresh = freshRes.data;
        const existSY = (fresh && fresh.section_yields) || {};
        const nextSY = {...existSY};
        if(num===null || isNaN(num) || num<0) delete nextSY[section];
        else nextSY[section] = num;
        const anyLeft = Object.keys(nextSY).length>0;
        if(!anyLeft && !fresh){
          setPlanDrafts(p=>{const c={...p};delete c[draftKey];return c;});
          return;
        }
        const sumKg = Object.values(nextSY).reduce((s,v)=>s+(Number(v)||0),0);
        const payload = {
          event_id: ctx.evId, event_date: ctx.evDate, venue: ctx.venue,
          dish_name: dish, recipe_id: ctx.recipe?.id || null,
          target_yield_kg: anyLeft?sumKg:null,
          section_yields: anyLeft?nextSY:null,
          planned_by: currentUser?.name || currentUser?.id || 'Unknown',
          status: 'draft'
        };
        const {data, error} = await supabase.from('production_plans').upsert(payload, {onConflict:'event_id,dish_name'}).select();
        if(error) throw error;
        if(data && data[0]) setPlanRows(p=>({...p,[dish]:data[0]}));
      } else if(num===null || isNaN(num) || num<0){
        if(planRows[dish]){
          const {error} = await supabase.from('production_plans').delete().eq('event_id',ctx.evId).eq('dish_name',dish);
          if(error) throw error;
          setPlanRows(p=>{const c={...p};delete c[dish];return c;});
        }
      } else {
        // Setting a whole-dish yield deliberately replaces any section
        // breakdown (section_yields: null below) — but that must only ever
        // erase a breakdown THIS tab actually knew about. Checking fresh
        // section_yields first catches another chef having just pinned a
        // section this tab's stale local state never saw, surfacing it
        // instead of silently wiping their pin.
        const freshRes = await supabase.from('production_plans').select('section_yields').eq('event_id',ctx.evId).eq('dish_name',dish).maybeSingle();
        if(freshRes.error) throw freshRes.error;
        const freshSY = (freshRes.data && freshRes.data.section_yields) || {};
        const localSY = (planRows[dish] && planRows[dish].section_yields) || {};
        if(Object.keys(freshSY).length>0 && JSON.stringify(freshSY)!==JSON.stringify(localSY)){
          alert(T2("This dish's section-level plan changed on another device since you loaded it — reload before setting a whole-dish yield, so it doesn't get erased by accident."));
          return;
        }
        const payload = {
          event_id: ctx.evId, event_date: ctx.evDate, venue: ctx.venue,
          dish_name: dish, recipe_id: ctx.recipe?.id || null,
          target_yield_kg: num, section_yields: null,
          planned_by: currentUser?.name || currentUser?.id || 'Unknown',
          status: 'draft'
        };
        const {data, error} = await supabase.from('production_plans').upsert(payload, {onConflict:'event_id,dish_name'}).select();
        if(error) throw error;
        if(data && data[0]) setPlanRows(p=>({...p,[dish]:data[0]}));
      }
      setPlanDrafts(p=>{const c={...p};delete c[draftKey];return c;});
    } catch(e){
      console.error('[savePlanYield]', dish, section, e);
      alert('Failed to save yield for '+dish+(section?` (${section})`:'')+': '+(e.message||e));
    } finally {
      setPlanSaving(p=>{const s=new Set(p);s.delete(savingKey);return s;});
    }
  }

  // Upsert/delete one production_plans row for a specific event — the write
  // primitive combined-mode planning (Planning tab, saveYield) fans out into
  // per-function, keeping evPlanRows (not the single-event planRows state) as
  // the source of truth it updates, since a combined write can touch any
  // number of events, not just whichever one planEvId currently points at.
  async function saveProductionPlanRow(evObj, dish, num, recipe){
    try{
      if(num===null || num===undefined || isNaN(num) || num<0){
        const existing = evPlanRows?.[evObj.id]?.[dish];
        if(existing){
          const {error} = await supabase.from('production_plans').delete().eq('event_id',evObj.id).eq('dish_name',dish);
          if(error) throw error;
          setEvPlanRows(p=>{
            if(!p[evObj.id]) return p;
            const nextForEv = {...p[evObj.id]};
            delete nextForEv[dish];
            return {...p,[evObj.id]:nextForEv};
          });
        }
        return;
      }
      // Same guard as savePlanYield's whole-dish branch: this write
      // deliberately replaces any section breakdown, but only one THIS
      // caller's local evPlanRows actually knew about — a fresh check
      // catches a concurrent section pin this fan-out never saw before
      // silently erasing it.
      const freshRes = await supabase.from('production_plans').select('section_yields').eq('event_id',evObj.id).eq('dish_name',dish).maybeSingle();
      if(freshRes.error) throw freshRes.error;
      const freshSY = (freshRes.data && freshRes.data.section_yields) || {};
      const localSY = (evPlanRows?.[evObj.id]?.[dish]?.section_yields) || {};
      if(Object.keys(freshSY).length>0 && JSON.stringify(freshSY)!==JSON.stringify(localSY)){
        alert(T2("This dish's section-level plan changed on another device since you loaded it — reload before setting a whole-dish yield, so it doesn't get erased by accident."));
        return;
      }
      const payload = {
        event_id: evObj.id, event_date: evObj.date, venue: evObj.venue||"",
        dish_name: dish, recipe_id: recipe?.id || null,
        target_yield_kg: num, section_yields: null,
        planned_by: currentUser?.name || currentUser?.id || 'Unknown',
        status: 'draft'
      };
      const {data, error} = await supabase.from('production_plans').upsert(payload, {onConflict:'event_id,dish_name'}).select();
      if(error) throw error;
      if(data && data[0]) setEvPlanRows(p=>({...p, [evObj.id]:{...(p[evObj.id]||{}), [dish]: data[0]}}));
    } catch(e){
      console.error('[saveProductionPlanRow]', evObj.id, dish, e);
      alert('Failed to save yield for '+dish+': '+(e.message||e));
    }
  }

  // -- SOP Add/Edit Modal --
  const [sopModal, setSopModal] = useState(null); // null | {mode:'add'|'edit', catId, origName}
  const emptySopStep = ()=>({t:"",i:"",tm:0,ccp:"",d1:false,subs:[]});
  const emptyCpFields = {cpRole:"",cpPct:"",cpOffset:"1",cpBaseRate:"",cpBaseRateUnit:"g"};
  const [sopForm, setSopForm] = useState({name:"",sub:"",catId:"",bg:false,steps:[emptySopStep()],...emptyCpFields});
  function openSopAdd(catId){
    setSopForm({name:"",sub:"",catId:catId||safeArr(RECIPE_DB.cats)[0]?.id||"",bg:false,steps:[emptySopStep()],...emptyCpFields});
    setSopModal({mode:"add",catId:catId||""});
  }
  function openSopEdit(recipe,catId){
    setSopForm({name:recipe.n,sub:recipe.sub||"",catId:catId||sopCat||"",bg:!!recipe.bg,steps:safeArr(recipe.steps).map(s=>({t:s.t||"",i:s.i||s.desc||"",tm:s.tm||0,ccp:s.ccp||"",d1:!!s.d1,subs:Array.isArray(s.subs)?s.subs.map(sb=>({t:sb.t||"",i:sb.i||"",tm:sb.tm||0,ccp:sb.ccp||""})):[]})),...emptyCpFields});
    setSopModal({mode:"edit",catId:catId||sopCat||"",origName:recipe.n,origId:recipe.id});
  }
  // Consumption Profile — a dedicated card + modal on the recipe's own SOP
  // page (the detail view below), independent of the Add/Edit Recipe SOP
  // dialog above. That dialog still writes one of these rows itself when
  // creating a brand-new dish (mode 'add', where there's no detail page yet
  // to edit it from) — once a recipe exists, this card is the only place its
  // profile is edited, so there's one surface per dish instead of two that
  // could drift out of sync.
  const [dishCp, setDishCp] = useState(null); // the loaded profile row for sopRecipe, or null if none
  const [dishCpLoading, setDishCpLoading] = useState(false);
  const dishCpLoadTokenRef = useRef(0);
  // Which dish's page is actually showing right now — a ref, not state,
  // read inside loadDishCp's async callback so a response that lands after
  // the user has already moved on to a different dish's page can tell and
  // bail, instead of overwriting that dish's card with this one's data. The
  // token above only orders calls by recency; it doesn't by itself know
  // they're answering different questions, so both checks are needed.
  const currentSopDishNameRef = useRef(null);
  // Exposed (not just the useEffect below) so saveSop can call it again once
  // its own async recipe/profile writes actually land — opening a renamed or
  // brand-new dish's page fires the effect below immediately, which races
  // the save that's still in flight and loads "nothing yet". The token guard
  // means whichever call resolves last wins, so this just upgrades the
  // display to correct once the backend catches up, instead of leaving it
  // stuck on a stale read until the next reload.
  function loadDishCp(dishName){
    const myToken=++dishCpLoadTokenRef.current;
    if(!dishName||!supabase) return;
    supabase.from('dish_consumption_profiles').select('*').eq('dish_name',dishName).maybeSingle().then(({data,error})=>{
      if(dishCpLoadTokenRef.current!==myToken) return; // a different/newer load started since
      if(currentSopDishNameRef.current!==dishName) return; // the SOP page has since moved to a different dish
      setDishCpLoading(false);
      if(error){ console.error('[dish_consumption_profiles] load err',error); return; }
      setDishCp(data||null);
    });
  }
  useEffect(()=>{
    currentSopDishNameRef.current=sopRecipe?.n||null;
    setDishCp(null);
    setDishCpLoading(!!sopRecipe);
    if(sopRecipe) loadDishCp(sopRecipe.n);
  },[sopRecipe?.n]);
  const [cpModal, setCpModal] = useState(null); // null | {cpRole,cpPct,cpOffset,cpBaseRate,cpBaseRateUnit}
  function openCpModal(existing){
    setCpModal({
      cpRole:existing?.role||"",
      cpPct:existing?.pct_consumption==null?"":String(existing.pct_consumption),
      cpOffset:String(existing?.nonveg_menu_offset==null?1:existing.nonveg_menu_offset),
      cpBaseRate:existing?.base_rate==null?"":String(existing.base_rate),
      cpBaseRateUnit:existing?.base_rate_unit||"g",
    });
  }
  const savingCpRef=useRef(false);
  async function saveCpModal(){
    if(savingCpRef.current||!cpModal||!sopRecipe) return;
    savingCpRef.current=true;
    const f=cpModal, dishName=sopRecipe.n, sb=supabase;
    const payload={
      dish_name:dishName,
      role:f.cpRole||null,
      // `||` would treat a genuine 0 (fully displaced / zero base rate) as
      // falsy and silently fall back to the default — isNaN is the only
      // correct way to tell "blank/invalid" from "the user entered 0".
      pct_consumption:f.cpPct===""?null:Math.max(0,Math.min(100,isNaN(parseFloat(f.cpPct))?0:parseFloat(f.cpPct))),
      nonveg_menu_offset:f.cpOffset===""?1:Math.max(0,isNaN(parseFloat(f.cpOffset))?1:parseFloat(f.cpOffset)),
      base_rate:f.cpBaseRate===""?null:(isNaN(parseFloat(f.cpBaseRate))?null:parseFloat(f.cpBaseRate)),
      base_rate_unit:f.cpBaseRateUnit||"g",
      updated_at:new Date().toISOString(),
    };
    const hasData=!!(payload.role||payload.pct_consumption!=null||payload.base_rate!=null||(f.cpOffset!==""&&f.cpOffset!=="1"));
    try{
      if(!sb) throw new Error('Not connected to the server');
      if(hasData){
        const{error}=await sb.from('dish_consumption_profiles').upsert(payload,{onConflict:'dish_name'});
        if(error) throw error;
        setDishCp(payload);
      }else{
        const{error}=await sb.from('dish_consumption_profiles').delete().eq('dish_name',dishName);
        if(error) throw error;
        setDishCp(null);
      }
      logActivity('kitchen',(hasData?'Consumption profile updated: ':'Consumption profile cleared: ')+dishName,'consumption_profile_update',{dish:dishName},currentUser?.id);
      setCpModal(null);
    }catch(e){
      console.error('[dish_consumption_profiles] save err',e);
      alert('Could not save consumption profile: '+(e.message||e));
    }finally{
      savingCpRef.current=false;
    }
  }
  function sopFormStep(si,field,val){setSopForm(p=>({...p,steps:p.steps.map((s,i)=>i!==si?s:{...s,[field]:val})}));}
  function sopAddStep(){setSopForm(p=>({...p,steps:[...p.steps,emptySopStep()]}));}
  // Confirm only when there is something to lose. An empty row is removed on
  // the spot - asking there is friction for nothing - but a step somebody has
  // typed instructions and sub-steps into has no undo behind it.
  function sopRemoveStep(si){
    const st = safeArr(sopForm.steps)[si] || {};
    const nSubs = safeArr(st.subs).length;
    const hasWork = !!(String(st.t||"").trim() || String(st.i||"").trim() || String(st.ccp||"").trim() || st.tm || nSubs);
    if(!hasWork){ setSopForm(p=>({...p,steps:p.steps.filter((_,i)=>i!==si)})); return; }
    setResetModal({tone:"danger",icon:"trash",
      title:T2("Delete this step?"),
      subhead:(
        <div>
          <div style={{fontSize:15,fontWeight:700,color:K.hdrTitle,overflowWrap:"anywhere"}}>
            {String(st.t||"").trim()||`${T2("Step")} ${si+1}`}
          </div>
          {nSubs>0&&<div style={{fontSize:13,color:K.hdrMeta,marginTop:2}}>{nSubs} {nSubs===1?T2("sub-step"):T2("sub-steps")}</div>}
        </div>
      ),
      body:T2("Its instructions and sub-steps go with it."),
      confirmLabel:T2("Delete step"),
      onConfirm:()=>{ setResetModal(null); setSopForm(p=>({...p,steps:p.steps.filter((_,i)=>i!==si)})); }});
  }
  // Copy a step, sub-steps and all, and drop the copy right after it. Recipes
  // routinely repeat a step with one quantity changed, and retyping four
  // sub-steps to change one word is how they end up inconsistent.
  // Recipe photo. The URL is kept inside the existing `ingredients` JSON rather
  // than a new column: that column is already there and already written by the
  // yield editor, so this needs no migration. If an image_url column is ever
  // added to `recipes`, move it and drop this note.
  const [photoBusy, setPhotoBusy] = useState(false);
  const recipePhoto = r => (r && r.ingredients && r.ingredients.photo_url) || null;
  async function saveRecipePhoto(recipe, catId, file){
    if(!recipe) return;
    setPhotoBusy(true);
    try{
      const url = file ? await uploadRecipePhoto(supabase, slugRecipeKey(recipe.n), file) : null;
      if(file && !url){
        // Most likely cause is a missing storage bucket, and a silent failure
        // here would look like the upload worked until the next reload.
        setResetModal({tone:"danger",icon:"alert",title:T2("Could not upload the photo"),
          body:T2("The image did not reach storage. Check that a public bucket named recipe-photos exists, then try again."),
          confirmLabel:T2("Close")});
        return;
      }
      const nextIng = {...(recipe.ingredients||{}), photo_url: url};
      const arr = RECIPE_DB.recipes[catId]||[];
      const ri = recipe.id!=null ? arr.findIndex(x=>x.id===recipe.id) : arr.findIndex(x=>x.n===recipe.n);
      if(ri>=0) arr[ri] = {...arr[ri], ingredients: nextIng};
      setSopRecipe(prev => prev && (recipe.id!=null ? prev.id===recipe.id : prev.n===recipe.n) ? {...prev, ingredients: nextIng} : prev);
      if(supabase){
        const q = supabase.from("recipes").update({ingredients:nextIng});
        const r = await (recipe.id!=null ? q.eq("id",recipe.id) : q.eq("dish_name",recipe.n).eq("category_id",catId));
        if(r.error) console.error("recipe photo save:", r.error);
      }
      logActivity("kitchen", (url?"Recipe photo set: ":"Recipe photo removed: ")+recipe.n, "sop_photo", {dish:recipe.n, catId}, currentUser?.id);
    } finally { setPhotoBusy(false); }
  }
  // Drag feedback. `draggable` has to sit on the grip - putting it on the whole
  // row would hijack text selection in the inputs inside it - but that makes the
  // browser's drag ghost the grip itself, which is why dragging looked like a
  // few dots floating around. setDragImage hands it the row instead, so the
  // whole row travels with the cursor, grabbed at the point actually clicked.
  function armRowDrag(e, setIdx, idx){
    const row = e.currentTarget.closest("[data-dragrow]");
    if(row && e.dataTransfer){
      const r = row.getBoundingClientRect();
      try { e.dataTransfer.setDragImage(row, e.clientX - r.left, e.clientY - r.top); } catch(_) {}
      e.dataTransfer.effectAllowed = "move";
    }
    setIdx(idx);
  }
  function sopDuplicateStep(si){setSopForm(p=>{
    const s=[...p.steps];
    const copy=JSON.parse(JSON.stringify(s[si]));
    s.splice(si+1,0,copy);
    return{...p,steps:s};
  });}
  // Drag-reorder, same shape as the ingredient list: move the dragged step to
  // the drop index rather than swapping, or dragging across several rows would
  // scramble the ones in between.
  function sopReorderStepTo(to){setSopForm(p=>{
    if(stepDragIdx==null||stepDragIdx===to) return p;
    const s=[...p.steps];
    const [moved]=s.splice(stepDragIdx,1);
    s.splice(to,0,moved);
    return{...p,steps:s};
  });setStepDragIdx(null);}
  function sopMoveStep(si,dir){setSopForm(p=>{const s=[...p.steps];const ni=si+dir;if(ni<0||ni>=s.length)return p;[s[si],s[ni]]=[s[ni],s[si]];return{...p,steps:s};});}
  function sopAddSub(si){setSopForm(p=>({...p,steps:p.steps.map((s,i)=>i!==si?s:{...s,subs:[...(s.subs||[]),{t:"",i:"",tm:0,ccp:""}]})}));}
  function sopRemoveSub(si,sbi){
    const rm = () => setSopForm(p=>({...p,steps:p.steps.map((s,i)=>i!==si?s:{...s,subs:(s.subs||[]).filter((_,j)=>j!==sbi)})}));
    const sb = safeArr(safeArr(sopForm.steps)[si]?.subs)[sbi] || {};
    const hasWork = !!(String(sb.t||"").trim() || String(sb.i||"").trim() || String(sb.ccp||"").trim() || sb.tm);
    if(!hasWork){ rm(); return; }
    setResetModal({tone:"danger",icon:"trash",
      title:T2("Delete this sub-step?"),
      subhead:(<div style={{fontSize:15,fontWeight:700,color:K.hdrTitle,overflowWrap:"anywhere"}}>
        {String(sb.t||"").trim()||`${si+1}${String.fromCharCode(97+sbi)}`}</div>),
      body:T2("This cannot be undone from here."),
      confirmLabel:T2("Delete sub-step"),
      onConfirm:()=>{ setResetModal(null); rm(); }});
  }
  function sopEditSub(si,sbi,field,val){setSopForm(p=>({...p,steps:p.steps.map((s,i)=>i!==si?s:{...s,subs:(s.subs||[]).map((sb,j)=>j!==sbi?sb:{...sb,[field]:val})})}));}
  // RECIPE_DB (and the cat objects inside it) is a plain module-level object,
  // not React state — the functions below mutate it optimistically, then fire
  // a Supabase write in the background. On a failed write they mutate it back,
  // but that revert needs its own re-render trigger since nothing else is
  // guaranteed to re-render this component after the async error lands.
  const [, bumpSopDb] = useState(0);
  // A ref, not state: a fast double-tap (the "Save recipe"/"Save changes"
  // button isn't disabled while saving, and the modal only unmounts once
  // React processes setSopModal(null) a render later — plenty of time for a
  // second tap, especially on a kitchen tablet's touch input, which fires a
  // second event before that re-render lands) ran this whole function twice,
  // pushing the same new recipe into RECIPE_DB.recipes twice: two cards on
  // screen immediately, but only ever one real row actually reached Supabase
  // (the second push's own insert either duplicated server-side too or — for
  // most of this bug's reports — the second call's `recipeNameTaken` check
  // should have caught it but ran against a RECIPE_DB that already had the
  // first call's optimistic push in it, so it's genuinely ambiguous which
  // one "wins"). A reload re-fetches RECIPE_DB fresh from that one real row,
  // which is why it always "self-fixes" to 1 card on refresh. A ref (not
  // state) blocks the second call synchronously, before React even gets a
  // chance to re-render and disable the button on its own.
  const savingSopRef=useRef(false);
  function saveSop(){
    if(savingSopRef.current) return;
    const f=sopForm;
    if(!f.name.trim()||!f.catId||f.steps.length===0)return alert("Name, category and at least 1 step required");
    const blankStepIdx=f.steps.findIndex(s=>!s.t.trim());
    if(blankStepIdx>=0)return alert(`Step ${blankStepIdx+1} needs a title`);
    // Same guard as Duplicate: a new recipe (or a rename) landing on a name
    // another recipe already has doesn't become a second, independent entry —
    // findRecipeForDish only ever resolves one of the two, by scan order.
    const selfId=sopModal.mode==="edit"?sopModal.origId:null;
    if(recipeNameTaken(f.name,selfId))return alert(T2("A recipe is already named this — pick a different name."));
    savingSopRef.current=true;
    const recObj={n:f.name.trim(),sub:f.sub.trim(),bg:!!f.bg,steps:f.steps.map(s=>{const hasSubs=s.subs&&s.subs.filter(sb=>sb.t.trim()).length>0;return{t:s.t,i:s.i,tm:hasSubs?0:(+s.tm||0),ccp:s.ccp||null,d1:!!s.d1,...(hasSubs?{subs:s.subs.filter(sb=>sb.t.trim()).map(sb=>({t:sb.t,i:sb.i||"",tm:+sb.tm||0,ccp:sb.ccp||""}))}:{})};})};
    // Update local RECIPE_DB — matched by id (sopModal.origId), not name: two
    // recipes can share a dish_name (even in the same category), and finding
    // "the" row by r.n===origName used to grab whichever one happened to be
    // first, silently editing/deleting the WRONG duplicate.
    if(!RECIPE_DB.recipes[f.catId])RECIPE_DB.recipes[f.catId]=[];
    let origRecipe=null, origCatId=null;
    if(sopModal.mode==="edit"&&sopModal.origId!=null){
      const arr=RECIPE_DB.recipes[sopModal.catId]||[];
      const idx=arr.findIndex(r=>r.id===sopModal.origId);
      let oldIngredients=null;
      if(idx>=0){origRecipe=arr[idx];oldIngredients=arr[idx].ingredients||null;arr.splice(idx,1);origCatId=sopModal.catId;} // remove from old category
      if(oldIngredients)recObj.ingredients=oldIngredients;
      recObj.id=sopModal.origId;
      RECIPE_DB.recipes[f.catId].push(recObj);
    }else{
      RECIPE_DB.recipes[f.catId].push(recObj);
    }
    // Save to Supabase — a single UPDATE by id, whether or not the name or
    // category changed. The old code re-keyed a rename/move as fetch-
    // ingredients -> delete-by-name -> insert, which (a) deleted EVERY row
    // sharing that dish_name, not just this one, and (b) used .single() on
    // the fetch, which throws outright when a duplicate name exists — both
    // are exactly how one duplicate's edit wiped out the other's data.
    // Updating the existing row by its own id needs none of that: the
    // ingredients column is untouched because it's the same row.
    (async()=>{
      try{
        const sb=supabase;if(!sb)return;
        let error;
        if(sopModal.mode==="edit"&&sopModal.origId!=null){
          ({error}=await sb.from('recipes').update({dish_name:recObj.n,category_id:f.catId,sub:recObj.sub,steps:recObj.steps,bg:!!recObj.bg}).eq('id',sopModal.origId));
        }else{
          // A brand-new recipe's optimistic recObj has no id yet — asking
          // Postgres to hand the inserted row's id straight back and setting
          // it here (same object already sitting in RECIPE_DB.recipes[f.catId],
          // mutated in place) lets the realtime INSERT echo's id-based dedup
          // (recipeData.js/StoreModule.jsx both do `findIndex(x=>x.id===r.id)`)
          // actually match it and overwrite in place. Without this, the echo's
          // real id never matches the optimistic entry's undefined id, so it
          // got pushed as a second, differently-keyed card — the "2 cards
          // until refresh" bug, since a reload rebuilds RECIPE_DB from one row
          // per real id and the id-less ghost never survives that rebuild.
          let data;
          ({data,error}=await sb.from('recipes').insert({dish_name:recObj.n,category_id:f.catId,sub:recObj.sub,steps:recObj.steps,bg:!!recObj.bg}).select('id').single());
          if(!error&&data){
            // Covers the race the other way too: a realtime echo that landed
            // and pushed its own copy before this REST response did — drop
            // that one and keep recObj (already referenced by sopRecipe)
            // as the single surviving entry.
            const arr=RECIPE_DB.recipes[f.catId]||[];
            const dupIdx=arr.findIndex(r=>r!==recObj&&r.id===data.id);
            if(dupIdx>=0) arr.splice(dupIdx,1);
            recObj.id=data.id;
          }
        }
        if(error) throw error;
        bumpSopDb(x=>x+1);
        console.log('✅ SOP '+(sopModal.mode==='edit'?'updated (in-place)':'saved'));
        // Consumption profile — a separate table (dish_consumption_profiles,
        // keyed by dish_name), independent of the recipe row's own save above:
        // a failure here shouldn't be reported as "could not save recipe",
        // since the recipe itself already saved fine. Only written here for a
        // brand-new dish (mode 'add') — once a recipe exists, its profile is
        // edited from the dedicated card + modal on the recipe's own SOP
        // page, not from this dialog, so an edit-mode save has nothing of its
        // own to write beyond carrying the row forward on a rename.
        try{
          if(sopModal.mode==='add'){
            const cpPayload={
              dish_name:recObj.n,
              role:f.cpRole||null,
              // `||` would treat a genuine 0 (fully displaced / zero base
              // rate) as falsy and silently fall back to the default —
              // isNaN is the only correct way to tell "blank/invalid" from
              // "the user entered 0".
              pct_consumption:f.cpPct===""?null:Math.max(0,Math.min(100,isNaN(parseFloat(f.cpPct))?0:parseFloat(f.cpPct))),
              nonveg_menu_offset:f.cpOffset===""?1:Math.max(0,isNaN(parseFloat(f.cpOffset))?1:parseFloat(f.cpOffset)),
              base_rate:f.cpBaseRate===""?null:(isNaN(parseFloat(f.cpBaseRate))?null:parseFloat(f.cpBaseRate)),
              base_rate_unit:f.cpBaseRateUnit||"g",
              updated_at:new Date().toISOString(),
            };
            const cpHasData=!!(cpPayload.role||cpPayload.pct_consumption!=null||cpPayload.base_rate!=null||(f.cpOffset!==""&&f.cpOffset!=="1"));
            if(cpHasData){
              const{error:cpErr}=await sb.from('dish_consumption_profiles').upsert(cpPayload,{onConflict:'dish_name'});
              if(cpErr) console.error('[dish_consumption_profiles] save err',cpErr);
            }
          }else if(sopModal.mode==='edit'&&sopModal.origName&&sopModal.origName!==recObj.n){
            // A rename carries the existing profile row forward under the
            // new name (role/%/offset/base_rate all untouched) instead of
            // losing it, UNLESS another recipe (two recipes can share a
            // dish_name — see the comment on recObj above) still carries
            // that same old name, in which case the row is still live and
            // theirs, not an orphan to rename away.
            const otherStillNamedOrig=Object.keys(RECIPE_DB.recipes).some(cid=>(RECIPE_DB.recipes[cid]||[]).some(r=>r.n===sopModal.origName));
            if(!otherStillNamedOrig){
              // dish_name is this table's primary key, so the rename-UPDATE
              // below would collide if the new name already owns its own
              // profile row (e.g. renaming into an existing dish name — two
              // recipes can share one, see the comment on recObj above).
              // Check first: the new name's existing profile wins, and the
              // old row is dropped outright rather than left to error out
              // and linger orphaned under a name no recipe has anymore.
              const{data:newNameRow,error:checkErr}=await sb.from('dish_consumption_profiles').select('dish_name').eq('dish_name',recObj.n).maybeSingle();
              if(checkErr){
                console.error('[dish_consumption_profiles] rename pre-check err',checkErr);
              }else if(newNameRow){
                const{error:delErr}=await sb.from('dish_consumption_profiles').delete().eq('dish_name',sopModal.origName);
                if(delErr) console.error('[dish_consumption_profiles] rename cleanup err',delErr);
              }else{
                const{error:renErr}=await sb.from('dish_consumption_profiles').update({dish_name:recObj.n}).eq('dish_name',sopModal.origName);
                if(renErr) console.error('[dish_consumption_profiles] rename carry-forward err',renErr);
              }
            }
          }
        }catch(cpE){ console.error('[dish_consumption_profiles] unexpected err',cpE); }
        // The detail page's own profile fetch (keyed off sopRecipe.n, set
        // synchronously below) fires as soon as this function returns — long
        // before this async block above has actually finished writing, so it
        // reliably loads "nothing yet" for a rename or a brand-new dish with
        // a profile filled in on creation. Reload now that the write has
        // actually landed, so the card doesn't sit wrong until a refresh.
        loadDishCp(recObj.n);
      }catch(e){
        console.error('SOP save err:',e);
        RECIPE_DB.recipes[f.catId]=(RECIPE_DB.recipes[f.catId]||[]).filter(r=>r!==recObj);
        if(origRecipe&&origCatId){if(!RECIPE_DB.recipes[origCatId])RECIPE_DB.recipes[origCatId]=[];RECIPE_DB.recipes[origCatId].push(origRecipe);}
        bumpSopDb(x=>x+1);
        setSopRecipe(origRecipe||null);
        alert('Could not save recipe: '+(e.message||e));
      }finally{
        savingSopRef.current=false;
      }
    })();
    logActivity('kitchen', (sopModal.mode==='edit'?'SOP updated: ':'SOP created: ')+recObj.n, sopModal.mode==='edit'?'sop_update':'sop_create', {dish:recObj.n, catId:f.catId}, currentUser?.id);
    setSopModal(null);setSopRecipe(recObj);
  }
  function renameCategory(catId,newName){
    var trimmed=(newName||'').trim();
    if(!trimmed) return;
    var cat=RECIPE_DB.cats.find(c=>c.id===catId);
    if(!cat||cat.name===trimmed) return;
    var oldName=cat.name;
    cat.name=trimmed;
    supabase.from('recipe_categories').update({name:trimmed}).eq('id',catId).then(r=>{
      if(r.error){
        console.error('Cat rename err:',r.error);
        cat.name=oldName;
        bumpSopDb(x=>x+1);
        alert('Could not rename category: '+(r.error.message||r.error));
      }
    });
    logActivity('kitchen','SOP section renamed: '+oldName+' → '+trimmed,'sop_category_rename',{catId:catId,from:oldName,to:trimmed},currentUser?.id);
  }
  function updateCategoryIcon(catId,newIcon){
    var trimmed=(newIcon||'').trim();
    if(!trimmed) return;
    var cat=RECIPE_DB.cats.find(c=>c.id===catId);
    if(!cat||cat.icon===trimmed) return;
    var oldIcon=cat.icon;
    cat.icon=trimmed;
    supabase.from('recipe_categories').update({icon:trimmed}).eq('id',catId).then(r=>{
      if(r.error){
        console.error('Cat icon update err:',r.error);
        cat.icon=oldIcon;
        bumpSopDb(x=>x+1);
        alert('Could not update category icon: '+(r.error.message||r.error));
      }
    });
    logActivity('kitchen','SOP section icon changed: '+cat.name+' ('+oldIcon+' → '+trimmed+')','sop_category_icon',{catId:catId,from:oldIcon,to:trimmed},currentUser?.id);
  }
  function saveCategoryEdit(catId,newName,newIcon){
    renameCategory(catId,newName);
    updateCategoryIcon(catId,newIcon);
  }
  async function addCategory(name){
    var trimmed=(name||'').trim();
    if(!trimmed) return;
    var slug=trimmed.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'')||'category';
    var existing={}; RECIPE_DB.cats.forEach(c=>{existing[c.id]=true;});
    var id=slug;
    if(existing[id]) id=slug+'_'+Date.now().toString(36);
    var row={id:id,name:trimmed,icon:'📋',sort_order:RECIPE_DB.cats.length};
    var res=await supabase.from('recipe_categories').insert(row);
    if(res.error){setResetModal({tone:"danger",icon:"alert",title:T2("Could not add the category"),body:String(res.error.message||res.error),confirmLabel:T2("Close")});return;}
    RECIPE_DB.cats.push({id:id,name:trimmed,icon:'📋',color:'#8E8678',count:0});
    RECIPE_DB.recipes[id]=[];
    logActivity('kitchen','SOP category added: '+trimmed,'sop_category_add',{catId:id,name:trimmed},currentUser?.id);
    setAddingCategory(false);setNewCatBuf("");setSopCat(id);
  }
  // Destructive confirms go through the in-app dialog, not window.confirm: the
  // browser one is unstyled OS chrome, it cannot say WHAT is being deleted in
  // the app's own voice, and on a kiosk tablet it can be suppressed entirely —
  // which would make a delete silent.
  function deleteCategory(catId){
    var cat=safeArr(RECIPE_DB.cats).find(c=>c.id===catId);
    var n=safeArr(RECIPE_DB.recipes[catId]).length;
    if(n>0){
      setResetModal({tone:"warn",icon:"alert",
        title:T2("This category still has recipes"),
        body:`${T2("It holds")} ${n} ${n===1?T2("recipe"):T2("recipes")}. ${T2("Move or delete them first, then the category can go.")}`});
      return;
    }
    setResetModal({tone:"danger",icon:"trash",
      title:`${T2("Delete")} "${cat?cat.name:catId}"?`,
      body:T2("The category is removed for everyone. This cannot be undone."),
      confirmLabel:T2("Delete category"),
      onConfirm:function(){setResetModal(null);doDeleteCategory(catId);}});
  }
  function doDeleteCategory(catId){
    var arr=safeArr(RECIPE_DB.recipes[catId]);
    if(arr.length>0)return; // re-checked at commit time, not just at click time
    var cat=RECIPE_DB.cats.find(c=>c.id===catId);
    var catIdx=RECIPE_DB.cats.findIndex(c=>c.id===catId);
    RECIPE_DB.cats=RECIPE_DB.cats.filter(c=>c.id!==catId);
    delete RECIPE_DB.recipes[catId];
    supabase.from('recipe_categories').delete().eq('id',catId).then(r=>{
      if(r.error){
        console.error('Cat delete err:',r.error);
        if(cat){
          var next=RECIPE_DB.cats.slice();
          next.splice(Math.min(catIdx,next.length),0,cat);
          RECIPE_DB.cats=next;
        }
        RECIPE_DB.recipes[catId]=arr;
        bumpSopDb(x=>x+1);
        setSopCat(catId);
        alert('Could not delete category: '+(r.error.message||r.error));
      } else {
        console.log('✅ Category deleted:',catId);
      }
    });
    logActivity('kitchen','SOP category deleted: '+catId,'sop_category_delete',{catId:catId},currentUser?.id);
    setSopCat(null);
  }
  // Recipe names aren't unique anywhere in this app — findRecipeForDish just
  // takes whichever same-named recipe it meets first while scanning every
  // category, so a second recipe sharing a name doesn't get its own identity,
  // it silently shadows (or gets shadowed by) the first one depending on scan
  // order. excludeId lets a save re-check without a recipe flagging itself.
  function recipeNameTaken(name,excludeId){
    const n=(name||'').toLowerCase().trim();
    if(!n) return false;
    return RECIPE_DB.cats.some(c=>(RECIPE_DB.recipes[c.id]||[]).some(r=>r.n.toLowerCase().trim()===n && r.id!==excludeId));
  }
  // Full copy — steps, ingredients and yield all carry over, not just the
  // name, so "two near-identical recipes" (e.g. a no-onion-garlic variant)
  // starts from a working baseline instead of retyping everything. Lands the
  // chef straight in the new copy to make the quick tweaks right away.
  function duplicateRecipe(recipe,catId,newName){
    const trimmed=(newName||'').trim();
    if(!trimmed || recipeNameTaken(trimmed)) return;
    const recObj={
      n:trimmed,
      sub:recipe.sub||'',
      bg:!!recipe.bg,
      steps:JSON.parse(JSON.stringify(safeArr(recipe.steps))),
      ingredients:recipe.ingredients?JSON.parse(JSON.stringify(recipe.ingredients)):null,
      yield:recipe.yield?JSON.parse(JSON.stringify(recipe.yield)):null,
    };
    if(!RECIPE_DB.recipes[catId])RECIPE_DB.recipes[catId]=[];
    RECIPE_DB.recipes[catId].push(recObj);
    RECIPE_DB.cats.forEach(c=>{c.count=(RECIPE_DB.recipes[c.id]||[]).length;});
    supabase.from('recipes').insert({dish_name:recObj.n,category_id:catId,sub:recObj.sub,steps:recObj.steps,ingredients:recObj.ingredients,yield:recObj.yield,bg:recObj.bg}).then(r=>{
      if(r.error){
        console.error('Duplicate SOP err:',r.error);
        RECIPE_DB.recipes[catId]=(RECIPE_DB.recipes[catId]||[]).filter(x=>x!==recObj);
        RECIPE_DB.cats.forEach(c=>{c.count=(RECIPE_DB.recipes[c.id]||[]).length;});
        bumpSopDb(x=>x+1);
        setSopRecipe(null);
        alert('Could not duplicate recipe: '+(r.error.message||r.error));
      } else {
        console.log('✅ SOP duplicated:',recObj.n);
      }
    });
    logActivity('kitchen','SOP duplicated: '+recipe.n+' → '+trimmed,'sop_duplicate',{from:recipe.n,to:trimmed,catId:catId},currentUser?.id);
    setDupModal(null);
    setSopRecipe(recObj);
  }
  function moveRecipe(recipe,fromCatId,toCatId){
    if(!toCatId||toCatId===fromCatId) return;
    var fromArr=RECIPE_DB.recipes[fromCatId]||[];
    var idx=recipe.id!=null ? fromArr.findIndex(r=>r.id===recipe.id) : fromArr.findIndex(r=>r.n===recipe.n);
    if(idx>=0) fromArr.splice(idx,1);
    if(!RECIPE_DB.recipes[toCatId]) RECIPE_DB.recipes[toCatId]=[];
    RECIPE_DB.recipes[toCatId].push(recipe);
    RECIPE_DB.cats.forEach(c=>{c.count=(RECIPE_DB.recipes[c.id]||[]).length;});
    // By id — a dish_name+category_id filter moves EVERY duplicate sharing
    // that name in that category, not just the one the chef picked.
    var q=supabase.from('recipes').update({category_id:toCatId});
    (recipe.id!=null ? q.eq('id',recipe.id) : q.eq('dish_name',recipe.n).eq('category_id',fromCatId)).then(r=>{
      if(r.error){
        console.error('Move err:',r.error);
        var toArr=RECIPE_DB.recipes[toCatId]||[];
        var ti=toArr.indexOf(recipe);
        if(ti>=0) toArr.splice(ti,1);
        if(!RECIPE_DB.recipes[fromCatId]) RECIPE_DB.recipes[fromCatId]=[];
        RECIPE_DB.recipes[fromCatId].splice(idx>=0?idx:RECIPE_DB.recipes[fromCatId].length,0,recipe);
        RECIPE_DB.cats.forEach(c=>{c.count=(RECIPE_DB.recipes[c.id]||[]).length;});
        bumpSopDb(x=>x+1);
        setSopRecipe(recipe);setSopCat(fromCatId);
        alert('Could not move recipe: '+(r.error.message||r.error));
      } else {
        console.log('✅ Recipe moved:',recipe.n,'→',toCatId);
      }
    });
    logActivity('kitchen','SOP moved: '+recipe.n+' → '+toCatId,'sop_move',{dish:recipe.n,from:fromCatId,to:toCatId},currentUser?.id);
    setSopRecipe(null);setSopCat(toCatId);
  }
  function moveRecipesBulk(recipes,fromCatId,toCatId){
    if(!toCatId||toCatId===fromCatId||!recipes.length) return;
    var names=recipes.map(r=>r.n);
    var ids=recipes.map(r=>r.id).filter(id=>id!=null);
    var byId=ids.length===recipes.length;
    var fromArr=RECIPE_DB.recipes[fromCatId]||[];
    var prevFromArr=fromArr.slice();
    var prevToArr=(RECIPE_DB.recipes[toCatId]||[]).slice();
    RECIPE_DB.recipes[fromCatId]=byId ? fromArr.filter(r=>ids.indexOf(r.id)<0) : fromArr.filter(r=>names.indexOf(r.n)<0);
    if(!RECIPE_DB.recipes[toCatId]) RECIPE_DB.recipes[toCatId]=[];
    RECIPE_DB.recipes[toCatId]=RECIPE_DB.recipes[toCatId].concat(recipes);
    RECIPE_DB.cats.forEach(c=>{c.count=(RECIPE_DB.recipes[c.id]||[]).length;});
    // By id when every selected recipe has one — an `.in('dish_name',...)`
    // filter moves every duplicate sharing a selected name, not just the
    // ones the chef actually ticked.
    var q=supabase.from('recipes').update({category_id:toCatId});
    (byId ? q.in('id',ids) : q.in('dish_name',names).eq('category_id',fromCatId)).then(r=>{
      if(r.error){
        console.error('Bulk move err:',r.error);
        RECIPE_DB.recipes[fromCatId]=prevFromArr;
        RECIPE_DB.recipes[toCatId]=prevToArr;
        RECIPE_DB.cats.forEach(c=>{c.count=(RECIPE_DB.recipes[c.id]||[]).length;});
        bumpSopDb(x=>x+1);
        setSopCat(fromCatId);
        alert('Could not move recipes: '+(r.error.message||r.error));
      } else {
        console.log('✅ Bulk moved',names.length,'recipes ->',toCatId);
      }
    });
    logActivity('kitchen','SOP bulk moved: '+names.length+' recipes → '+toCatId,'sop_bulk_move',{dishes:names,from:fromCatId,to:toCatId},currentUser?.id);
    setSopSelected(new Set());setSopBulkMode(false);setSopBulkTarget("");
  }
  // Leaving the ingredient editor with unsaved rows is a real loss, so it
  // asks in the app's own dialog rather than a browser confirm.
  function askDiscardIng(){
    setResetModal({tone:"warn",icon:"alert",
      title:T2("Discard your changes?"),
      body:T2("The rows you edited since the last save will be lost."),
      confirmLabel:T2("Discard changes"),
      onConfirm:function(){setResetModal(null);setIngModal(null);setIngDirty(false);}});
  }
  function deleteSop(recipe,catId){
    const nSteps=safeArr(recipe.steps).length;
    const nIng=safeArr(recipe.ingredients?.items).filter(i=>!i.isSection).length;
    const detail=[nSteps?`${nSteps} ${nSteps===1?T2("step"):T2("steps")}`:null,
                  nIng?`${nIng} ${T2("ingredients")}`:null].filter(Boolean).join(" · ");
    // The recipe name goes in the subhead, not the title. Titles that quote a
    // long dish name wrap to two lines and bury the question being asked.
    setResetModal({tone:"danger",icon:"trash",
      title:T2("Delete this recipe?"),
      subhead:(
        <div>
          <div style={{fontSize:15,fontWeight:700,color:K.hdrTitle,overflowWrap:"anywhere"}}>{recipe.n}</div>
          {detail&&<div style={{fontSize:13,color:K.hdrMeta,marginTop:2}}>{detail}</div>}
        </div>
      ),
      body:T2("It is removed for everyone. This cannot be undone."),
      confirmLabel:T2("Delete recipe"),
      onConfirm:function(){setResetModal(null);doDeleteSop(recipe,catId);}});
  }
  function doDeleteSop(recipe,catId){
    const cid=catId||sopCat||"";
    const arr=RECIPE_DB.recipes[cid]||[];
    const idx=recipe.id!=null ? arr.findIndex(r=>r.id===recipe.id) : arr.findIndex(r=>r.n===recipe.n);
    if(idx>=0)arr.splice(idx,1);
    (async()=>{
      const sb=supabase;if(!sb)return;
      try{
        // By id, not just dish_name — a bare name filter deletes EVERY recipe
        // sharing that name across every category, not just this one.
        const q=sb.from('recipes').delete();
        const {error} = await (recipe.id!=null ? q.eq('id',recipe.id) : q.eq('dish_name',recipe.n).eq('category_id',cid));
        if(error) throw error;
        console.log('✅ SOP deleted');
      }catch(e){
        console.error('SOP delete err:',e);
        if(!RECIPE_DB.recipes[cid]) RECIPE_DB.recipes[cid]=[];
        RECIPE_DB.recipes[cid].splice(idx>=0?idx:RECIPE_DB.recipes[cid].length,0,recipe);
        bumpSopDb(x=>x+1);
        setSopRecipe(recipe);
        alert('Could not delete recipe: '+(e.message||e));
      }
    })();
    logActivity('kitchen', 'SOP deleted: '+recipe.n, 'sop_delete', {dish:recipe.n, catId:cid}, currentUser?.id);
    setSopRecipe(null);
  }

  // -- Camera for chef selfie --
  const camRef = useRef(null);
  const capRef = useRef(null);
  const camStreamRef = useRef(null);
  const [camOn, setCamOn] = useState(false);
  function openCam(fbId){
    if(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia){
      navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false})
        .then(function(stream){camStreamRef.current=stream;setCamOn(true);})
        .catch(function(){var el=document.getElementById(fbId);if(el)el.click();});
    }else{var el=document.getElementById(fbId);if(el)el.click();}
  }
  function capturePhoto(){
    var v=camRef.current;var c=capRef.current;if(!v||!c)return;
    c.width=v.videoWidth||320;c.height=v.videoHeight||240;
    c.getContext('2d').drawImage(v,0,0);
    var url=c.toDataURL('image/jpeg',0.7);
    setDishSignoff(function(p){return p?{...p,selfie:url}:p;});
    stopCam();
  }
  function stopCam(){
    if(camStreamRef.current){camStreamRef.current.getTracks().forEach(function(t){t.stop();});camStreamRef.current=null;}
    setCamOn(false);
  }
  useEffect(function(){return function(){stopCam();};},[]);

  // -- Chef Photo on Mark as Complete --
  const [readyModal, setReadyModal] = useState(null); // {evId,idx,dishName}
  const [readyPhoto, setReadyPhoto] = useState(null);
  const [readyCamOn, setReadyCamOn] = useState(false);
  const readyVidRef = useRef(null);
  const readyStreamRef = useRef(null);
  const [readySig, setReadySig] = useState(null);
  const sigCanvasRef = useRef(null);
  const sigDrawing = useRef(false);

  function sigCtx(){
    const c=sigCanvasRef.current;if(!c)return null;
    const ctx=c.getContext('2d');ctx.strokeStyle='#2563EB';ctx.lineWidth=2.5;ctx.lineCap='round';ctx.lineJoin='round';
    return ctx;
  }
  function sigPos(e,c){
    const r=c.getBoundingClientRect();
    const t=e.touches?e.touches[0]:e;
    return {x:(t.clientX-r.left)*(c.width/r.width),y:(t.clientY-r.top)*(c.height/r.height)};
  }
  function sigStart(e){
    e.preventDefault();const c=sigCanvasRef.current;if(!c)return;
    sigDrawing.current=true;const ctx=sigCtx();if(!ctx)return;
    const p=sigPos(e,c);ctx.beginPath();ctx.moveTo(p.x,p.y);
  }
  function sigMove(e){
    e.preventDefault();if(!sigDrawing.current)return;
    const c=sigCanvasRef.current;if(!c)return;
    const ctx=sigCtx();if(!ctx)return;
    const p=sigPos(e,c);ctx.lineTo(p.x,p.y);ctx.stroke();ctx.beginPath();ctx.moveTo(p.x,p.y);
  }
  function sigEnd(e){
    if(!sigDrawing.current)return;
    sigDrawing.current=false;
    if(sigCanvasRef.current) setReadySig(sigCanvasRef.current.toDataURL('image/png'));
  }
  function sigClear(){
    const c=sigCanvasRef.current;
    if(c){const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);}
    setReadySig(null);
  }
  function startReadyCam(){
    setReadyCamOn(true);
    setTimeout(()=>{
      navigator.mediaDevices?.getUserMedia({video:{facingMode:"user",width:480,height:360}})
        .then(s=>{readyStreamRef.current=s;if(readyVidRef.current){readyVidRef.current.srcObject=s;readyVidRef.current.play();}})
        .catch(()=>{setReadyCamOn(false);});
    },200);
  }
  function stopReadyCam(){if(readyStreamRef.current){readyStreamRef.current.getTracks().forEach(t=>t.stop());readyStreamRef.current=null;}setReadyCamOn(false);}
  function snapReady(){
    if(!readyVidRef.current||!readyCamOn) return null;
    const c=document.createElement("canvas");c.width=320;c.height=240;
    c.getContext("2d").drawImage(readyVidRef.current,0,0,320,240);
    return c.toDataURL("image/jpeg",0.7);
  }

  // Global 1-second tick drives all running timers. Only Event Day ("today")
  // and Prep Day ("d1") show running timers; on SOPs / Planning / Analytics a
  // tick just re-rendered the whole hub every second for nothing, and on a
  // phone that stalled scrolling once a second. Coming back to a timer tab
  // ticks at once so the clocks are current immediately.
  useEffect(()=>{
    if(tab!=="today"&&tab!=="d1") return;
    setTick(k=>k+1);
    const t=setInterval(()=>setTick(k=>k+1),1000);
    return()=>clearInterval(t);
  },[tab]);
  // Overtime siren on Prep Day — the same shared siren Event Day uses. Only
  // driven while the Prep Day tab is showing, so it never cuts off Event Day's
  // own alarm.
  // overdueCollector/prepOverdueRef still exists because StepRow still writes
  // to it (and still needs prepAlarmMuted/prepMuteAlarm/prepClearMuteAlarm for
  // its per-step mute button) — but it no longer decides whether the siren
  // plays: that used to be refilled by StepRow DURING ITS OWN RENDER, so a
  // dish (or its section accordion) had to be expanded on screen for its
  // overdue step to be reported at all. See the render-independent scan
  // below, which — like EventDayTab.jsx's matching fix — walks every D-1
  // dish directly off kitchenTracking instead.
  const prepOverdueRef=useRef([]);
  prepOverdueRef.current=[];
  const [prepAlarmMuted,setPrepAlarmMuted]=useState({});
  const prepMuteAlarm=key=>setPrepAlarmMuted(p=>p[key]?p:{...p,[key]:true});
  const prepClearMuteAlarm=key=>setPrepAlarmMuted(p=>{if(!p[key])return p;const n={...p};delete n[key];return n;});
  useEffect(()=>()=>{ if(tab==="d1") stopAlarm(); },[tab]);
  // Built unconditionally (tomorrowEvs/d1FnFilter are both top-level state,
  // not gated behind tab==="d1") so this hook's call order never changes —
  // a hook can't live inside the tab==="d1" IIFE lower down, which only runs
  // (and only builds its own bySecD1 dish list) while that tab is active.
  // Deliberately skips bg-gravy pseudo-dishes that block also injects, same
  // scope decision as EventDayTab.jsx's matching scan.
  const [overdueD1Dishes,setOverdueD1Dishes]=useState([]); // [{dKey,name}]
  useEffect(()=>{
    // Just skip the scan while not on Prep Day — NOT stopAlarm(). This effect
    // re-runs every tick regardless of which tab is active (see the comment
    // above), and EventDayTab mounts its OWN overdue scan + startAlarm() at
    // the same time whenever Event Day is the active tab. Effects fire
    // child-before-parent in a commit, so EventDayTab's effect (child) ran
    // first and started the siren for ITS overdue dishes — then this one
    // (parent, same tick) unconditionally killed it a moment later, every
    // single tick, which is why the siren never actually sounded on Event
    // Day: it was being started and immediately stopped again in the same
    // instant. The cleanup above (line 1923) already stops Prep Day's OWN
    // alarm exactly once when actually navigating away from "d1" — that's
    // the only place this scan needs to turn the siren off.
    if(tab!=="d1"){ return; }
    const d1IsCombined = d1FnFilter==="combined";
    const d1FilteredEvs = d1IsCombined ? tomorrowEvs : tomorrowEvs.filter(e=>e.id===d1FnFilter);
    const byDishD1Scan = {};
    d1FilteredEvs.forEach(ev=>{
      menuArr(ev).forEach((name,idx)=>{
        if(isExcludedFromKitchenTracking(name, ev)) return;
        if(allowedCatIds && !allowedCatIds.includes(getCatIdForDish(name))) return;
        if(!byDishD1Scan[name]) byDishD1Scan[name]={fEvId:ev.id,fIdx:idx,fns:[]};
        byDishD1Scan[name].fns.push({evId:ev.id,idx});
      });
    });
    const keys=[]; const dishesMap=new Map();
    Object.entries(byDishD1Scan).forEach(([name,info])=>{
      const d=ds(info.fEvId,info.fIdx,name,info.fns);
      if(!d||!d.starts) return;
      const allSteps=getStepsForDish(name);
      const steps=allSteps.length>0?allSteps:[{t:"Mesa",i:"",tm:600},{t:"Primary prep",i:"",tm:480}];
      const dKey="d1|"+name;
      steps.forEach((step,si)=>{
        const sk="step_"+si;
        if(step.subs&&step.subs.length>0){
          step.subs.forEach((sb,sbi)=>{
            if(!(sb.tm>0)) return;
            const subKey=sk+"_sub_"+sbi;
            const started=d.starts[subKey];
            if(!started||(d.manual&&d.manual[subKey])) return;
            if(Math.floor((Date.now()-started)/1000)<sb.tm) return;
            const alarmKey=dKey+"|"+subKey;
            if(prepAlarmMuted[alarmKey]) return;
            keys.push(alarmKey); if(!dishesMap.has(dKey)) dishesMap.set(dKey,{name,sk:subKey});
          });
        } else {
          const done=!!(d.manual&&d.manual[sk]);
          if(done) return;
          const started=d.starts[sk];
          if(!started) return;
          const tm=step.tm||0;
          if(!(tm>0)||Math.floor((Date.now()-started)/1000)<tm) return;
          const alarmKey=dKey+"|"+sk;
          if(prepAlarmMuted[alarmKey]) return;
          keys.push(alarmKey); if(!dishesMap.has(dKey)) dishesMap.set(dKey,{name,sk});
        }
      });
    });
    if(keys.length>0) startAlarm(); else stopAlarm();
    setOverdueD1Dishes(prev=>{
      const next=Array.from(dishesMap,([k,v])=>({dKey:k,name:v.name,stepKey:v.sk}));
      if(prev.length===next.length&&prev.every((p,i)=>p.dKey===next[i].dKey&&p.stepKey===next[i].stepKey)) return prev;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[tab,tick,kt,prepAlarmMuted,d1FnFilter]);
  // Expands the dish's section + card, then scrolls the actual overdue step
  // into view and flashes it — "open the card, scroll me TO the step, so I
  // can close it" was the ask: landing on the card and leaving the chef to
  // hunt through (possibly many) steps for the one that's overdue wasn't
  // actually faster than finding it by hand.
  const [flashStepId,setFlashStepId]=useState(null);
  function jumpToOverdueD1Dish(name,stepKey){
    setExpandedSecs(p=>({...p,["d1sec_"+getCatIdForDish(name)]:true}));
    setExpandedDishes(p=>{const n=new Set(p); n.add("d1dish_"+name.replace(/\s/g,"_")); return n;});
    // The id is on the wrapper around the whole STEP (StepRow renders a
    // sub-step's own timer/controls internally, not as a separate element to
    // target), so an overdue sub-step's key still resolves to its parent.
    const topStepKey=(stepKey||"").replace(/_sub_\d+$/,"");
    const elId="d1step-"+name.replace(/\s/g,"_")+"-"+topStepKey;
    let tries=0;
    const tryScroll=()=>{
      const el=document.getElementById(elId);
      if(el){
        el.scrollIntoView({behavior:"smooth",block:"center"});
        setFlashStepId(elId);
        setTimeout(()=>setFlashStepId(cur=>cur===elId?null:cur),2200);
      } else if(++tries<20){
        requestAnimationFrame(tryScroll);
      }
    };
    requestAnimationFrame(tryScroll);
  }

  // -- State helpers (auto-save to kitchenTracking — combined cooking keys) --
  // Per-function tracking used to be keyed by this dish's ARRAY INDEX inside
  // menuArr(ev) — but that array (events.menu) gets rebuilt from event_items
  // whenever the menu changes, and nothing guaranteed a dish kept the same
  // index across a rebuild (see eventItems.js's ordering fix). A reorder
  // silently reattached one dish's recorded steps/timestamps to whatever
  // OTHER dish ended up at its old index. Keying by the dish's own NAME
  // instead (same scheme ck() below already uses for the combined bucket,
  // which never had this bug) makes a dish's tracking immune to its menu
  // position ever changing again.
  function dk(evId,dishName){return kitchenDishKey(evId,dishName);}
  // Every row ever written before this change used the old idx-based key —
  // dkLegacy + the read-side fallback in ds() below keep that history
  // readable (by whatever index the dish CURRENTLY occupies) instead of
  // abandoning it the moment this ships. New writes only ever use dk().
  function dkLegacy(evId,idx){return evId+"|"+idx;}
  function ck(dishName){return "dish|"+dishName;}
  // Fresh TOMORROW re-derived on every call — module-load TOMORROW goes stale on tabs open across midnight
  function _freshTomorrow(){ const _d=new Date();_d.setDate(_d.getDate()+1);return localDateStr(_d); }
  function ds(evId,idx,dishName,fns){
    const _TOM=_freshTomorrow();
    if(d1FnFilter==="combined" && dishName){
      var cb0=kt["__combined_"+_TOM]?.[ck(dishName)];
      if(cb0 && Object.keys(cb0).length) return cb0;
      // Combined bucket empty doesn't mean no progress exists — a chef may
      // have tracked this dish while a SPECIFIC function's tab was selected
      // (not Combined), which only ever writes that function's own per-event
      // key (see setDs's non-combined branch). Switching to Combined
      // afterward used to show the dish as completely untouched even though
      // every step was ticked off — the data wasn't lost, this view just
      // never looked at it. Aggregate every contributing function's own key
      // (fns is the same list byDishD1 builds, already ALL functions sharing
      // this dish whenever d1FnFilter is "combined") so it surfaces here too.
      if(fns && fns.length){
        var agg={};
        fns.forEach(fn=>{
          var row=kt[fn.evId]?.[dk(fn.evId,dishName)];
          if(!(row && Object.keys(row).length) && fn.idx!=null) row=kt[fn.evId]?.[dkLegacy(fn.evId,fn.idx)];
          if(row && Object.keys(row).length) agg=mergeDishState(agg,row);
        });
        delete agg.mesaDone;
        if(Object.keys(agg).length) return agg;
      }
      return {};
    }
    var perEv=kt[evId]?.[dk(evId,dishName)]||{};
    if(!Object.keys(perEv).length && idx!=null) perEv=kt[evId]?.[dkLegacy(evId,idx)]||{};
    if(dishName && !Object.keys(perEv).length){
      var cb=kt["__combined_"+_TOM]?.[ck(dishName)]||{};
      if(Object.keys(cb).length){var r=Object.assign({},cb);delete r.mesaDone;return r;}
    }
    return perEv;
  }
  // Prep Day's station row — reuses Event Day's own "Kitchen Stations" row
  // anatomy exactly (the shared .kh-strow grid from theme.js: # / name /
  // dishes / ready / progress / status / chevron), not a hand-rolled flex
  // row of its own, so the two tabs are visually one product and Prep Day
  // gets Event Day's existing responsive column-dropping for free.
  function renderPrepSecHeader(secIdx, sec, name, icon, color, totalCount, doneCount, prepTotal, secOpen, large, eventOnlyCount){
    const pct = prepTotal>0 ? Math.round(doneCount/prepTotal*100) : 100;
    const allDone = prepTotal>0 && doneCount>=prepTotal;
    const st = allDone ? {l:T2("Done"),t:"ok"} : doneCount>0 ? {l:T2("In progress"),t:"warn"} : {l:T2("Pending"),t:"idle"};
    return (
      <div className="kh-row kh-strow kh-rip" onPointerDown={ripple} onClick={()=>toggleSec("d1sec_"+sec)}
        role="button" tabIndex={0} aria-expanded={secOpen}
        onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();toggleSec("d1sec_"+sec);}}}
        style={{
          padding: large?"16px 18px 16px 15px":"13px 18px 13px 15px",
          borderLeft:`3px solid ${allDone?K.ok:doneCount>0?K.warn:"transparent"}`,
          background: secOpen?K.surfaceAlt:K.surface,
          cursor:"pointer",
        }}>
        <div style={{fontSize:large?16:15,color:K.hdrMeta,fontWeight:700,fontVariantNumeric:"tabular-nums"}}>{secIdx+1}</div>
        <div style={{display:"flex",alignItems:"center",gap:11,minWidth:0}}>
          <span style={{width:large?38:32,height:large?38:32,borderRadius:K.rSm,background:color+"16",display:"flex",alignItems:"center",justifyContent:"center",fontSize:large?19:16,flexShrink:0}}>{icon}</span>
          <div style={{minWidth:0}}>
            <div className="kh-stname" style={{fontSize:large?16:13.5,fontWeight:600,color:K.text,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{T2(name)}</div>
            <div style={{fontSize:large?12.5:11.5,color:K.textMuted,marginTop:2}}>
              {doneCount} {T2("of")} {prepTotal} {T2("dishes prepped")}{eventOnlyCount>0?` · ${eventOnlyCount} ${T2("event-day only")}`:""}
            </div>
          </div>
        </div>
        <div className="kh-col-dishes" style={{fontSize:13.5,fontWeight:600,color:K.textBody,textAlign:"center"}}>{totalCount}</div>
        <div className="kh-col-ready" style={{fontSize:13.5,fontWeight:600,color:doneCount>0?K.ok:K.textFaint,textAlign:"center"}}>{doneCount}</div>
        <div className="kh-col-progress" style={{display:"flex",alignItems:"center",gap:9,minWidth:0}}>
          <div style={{flex:1,minWidth:40}}><KProgress pct={pct} toneName={st.t} h={6}/></div>
          <span style={{fontSize:12,fontWeight:600,color:K.textMuted,minWidth:32,textAlign:"right"}}>{pct}%</span>
        </div>
        <div><KPill toneName={st.t}>{st.l}</KPill></div>
        <div style={{color:K.textFaint,display:"flex",justifyContent:"flex-end",transform:secOpen?"rotate(90deg)":"none",transition:"transform .2s"}}>
          <Icon name="chevronR" size={16}/>
        </div>
      </div>
    );
  }
  // Prep Day's step list. Renders with EventDayTab's StepRow — the same row Event
  // Day uses — so the two screens look and behave alike (timers, ▶ buttons,
  // under/over, Undo). It used to be a hand-copied inline version that had
  // drifted: older styling, and none of Event Day's fixes. State keys are the
  // same "step_N" / "step_N_sub_M" shape StepRow already writes for sub-steps.
  function renderPrepSteps(dish, steps, large){
    const d2d = ds(dish.fEvId,dish.fIdx,dish.name,dish.fns);
    const setDsFn = upd => setDs(dish.fEvId,dish.fIdx,upd,dish);
    const subsOf = s => Array.isArray(s.subs)&&s.subs.length>0 ? s.subs : null;
    const isStepDone = (s,si)=>{ const sk="step_"+si; const subs=subsOf(s); return subs ? subs.every((_,sbi)=>!!(d2d.manual&&d2d.manual[sk+"_sub_"+sbi])) : !!(d2d.manual&&d2d.manual[sk]); };
    const dishDone = !!d2d.mesaDone;
    return steps.map((step,si)=>{
      const sk="step_"+si;
      const subs = subsOf(step);
      const done = isStepDone(step,si);
      const started = !!(d2d.starts&&d2d.starts[sk]);
      const tm = subs ? 0 : (step.tm||0);
      const el = started ? Math.floor((Date.now()-d2d.starts[sk])/1000) : 0;
      const overdue = !subs && started && tm>0 && el>=tm && !done;
      const prevDone = si===0 ? true : isStepDone(steps[si-1],si-1);
      const title = cleanStepText(step.t);
      const rawDesc = cleanStepText(step.i||step.desc||"");
      const desc = rawDesc && !title.includes(rawDesc) && !rawDesc.includes(title) ? rawDesc : "";
      const stepElId = "d1step-"+dish.name.replace(/\s/g,"_")+"-"+sk;
      return <div key={si} id={stepElId} className={flashStepId===stepElId?"kh-flashstep":undefined}>
      <StepRow num={si+1} title={title} desc={desc} ccp={step.ccp?cleanStepText(step.ccp):null}
        subs={subs?subs.map(sb=>({...sb,t:cleanStepText(sb.t),i:cleanStepText(sb.i||"")})):null}
        stepKey={sk} d2d={d2d} setDsFn={setDsFn}
        done={done} running={started&&!done} overdue={overdue}
        elapsedSec={el} timerSec={tm} locked={SEQUENTIAL_STEPS && !(prevDone||started||done)}
        onStart={()=>{ const upd={starts:{...(d2d.starts||{}),[sk]:Date.now()}}; if(si===0&&!d2d.dishStartedAt) upd.dishStartedAt=Date.now(); setDsFn(upd); }}
        onDone={()=>{ const elapsedNow = started ? Math.floor((Date.now()-d2d.starts[sk])/1000) : 0; const upd={manual:{...(d2d.manual||{}),[sk]:true},manualAt:{...(d2d.manualAt||{}),[sk]:fmtStamp()},doneElapsed:{...(d2d.doneElapsed||{}),[sk]:elapsedNow}}; if(si===0&&!d2d.dishStartedAt) upd.dishStartedAt=Date.now(); setDsFn(upd); }}
        onUndo={dishDone ? null : ()=>setDsFn({manual:{...(d2d.manual||{}),[sk]:false},starts:{...(d2d.starts||{}),[sk]:null}})}
        doneTime={d2d.manualAt?.[sk]||null} doneElapsed={d2d.doneElapsed?.[sk]??null}
        large={large} lang={lang} parentKey={"d1|"+dish.name}
        alarmMuted={prepAlarmMuted} muteAlarm={prepMuteAlarm} clearMuteAlarm={prepClearMuteAlarm} overdueCollector={prepOverdueRef}
      /></div>;
    });
  }
  // Prep Day's "mark done" block for one dish — pulled out of its two
  // near-identical inline call sites (the "large" phone-sheet variant and
  // the "compact" admin-grid variant) so SIMPLE_TRACKING only has to be
  // written once. ssDone: whether the section's own "collect from store"
  // list is finished (computed by each call site via ssReadD1, which this
  // function has no closure access to — it lives inside the tab==="d1" IIFE
  // further down, this one doesn't).
  //
  // Folding both sites through this one function also fixes a pre-existing
  // inconsistency between them: the compact variant previously showed "Mark
  // prep done" with NO per-step gate at all, unlike the large variant's
  // allSD check — now both consistently require it (or, under
  // SIMPLE_TRACKING, just ssDone) regardless of which variant is on screen.
  function renderPrepMarkDoneBlock(dish, steps, ssDone, large){
    const d2s = ds(dish.fEvId,dish.fIdx,dish.name,dish.fns);
    const pad = large ? "16px" : "10px";
    const fs = large ? 18 : 12;
    const minH = large ? 56 : 40;
    if (d2s.mesaDone) return (<div style={{padding:"12px 0",textAlign:"center"}}><div style={{fontSize:large?14:12,color:C.green,fontWeight:700}}>✅ {T2("Prep complete")}{d2s.dishCompletedAt?" — "+fmtStamp(d2s.dishCompletedAt):""}</div></div>);
    if (SIMPLE_TRACKING && !d2s.dishStartedAt) {
      return (<button onClick={e=>{e.stopPropagation();setDs(dish.fEvId,dish.fIdx,{dishStartedAt:Date.now()},dish);}}
        style={{width:"100%",padding:pad,borderRadius:large?12:8,background:C.amber,color:"#fff",border:"none",fontSize:fs,fontWeight:700,cursor:"pointer",minHeight:minH}}>
        ▶ {T2("Start Prep")}
      </button>);
    }
    const allSD = SIMPLE_TRACKING ? ssDone : (ssDone && steps.every((step,si)=>{
      const sk="step_"+si; const hs=Array.isArray(step.subs)&&step.subs.length>0;
      if (hs) return step.subs.every((_,sbi)=>!!(d2s.manual&&d2s.manual[sk+"_sub_"+sbi]));
      return !!(d2s.manual&&d2s.manual[sk]);
    }));
    // Under SIMPLE_TRACKING allSD is just ssDone — there are no interactive
    // steps left to "complete" (StepsReadOnly is inert), so the old message
    // was telling the chef to do something that no longer exists on screen.
    // The real, only blocker in this mode is the section's own collect-from-
    // store list.
    if (!allSD) return (<div style={{padding:"12px 0",textAlign:"center"}}><div style={{padding:"14px",borderRadius:12,background:C.faint+"30",border:"1.5px dashed "+C.border,color:C.muted,fontSize:14}}>👉 {SIMPLE_TRACKING ? T2("Finish the collect-from-store list for this section to mark prep done") : T2("Complete all steps to mark prep done")}</div></div>);
    const elapsed = d2s.dishStartedAt?Math.floor((Date.now()-d2s.dishStartedAt)/60000):0;
    return (<div>{elapsed>0&&<div style={{fontSize:large?13:10,color:C.muted,textAlign:"center",marginBottom:large?6:4}}>⏱ {T2("Total time")}: {elapsed} min</div>}
      {/* Mark prep done is a direct action, no Yield/Weight + ingredient-usage
          modal — that capture belongs to Event Day's actual final-cooked
          output (onBeforeDishDone, below), not D-1 prep, which is rarely the
          dish's real final quantity (e.g. soaked/ground dal, not the served
          plate). User-reported this modal firing on Prep Day too was "dumb". */}
      <button onClick={e=>{e.stopPropagation();setDs(dish.fEvId,dish.fIdx,{mesaDone:true,dishCompletedAt:Date.now()},dish);}}
        style={{width:"100%",padding:pad,borderRadius:large?12:8,background:C.green,color:"#fff",border:"none",fontSize:fs,fontWeight:700,cursor:"pointer",minHeight:minH}}>
        ✅ {T2("Mark prep done")} — {dish.totalPax} pax
      </button>
    </div>);
  }
  function setDs(evId,idx,upd,dishInfo){
    const _TOM=_freshTomorrow();
    setKitchenTracking(p=>{
      const o=p&&typeof p==="object"?{...p}:{};
      // mergeDishState, not a spread: see its comment in utils/helpers.js —
      // a shallow merge lets a stale step map erase a just-recorded Done.
      if(d1FnFilter==="combined" && dishInfo?.name){
        const cKey=ck(dishInfo.name);
        var _ck="__combined_"+_TOM;o[_ck]={...(o[_ck]||{}),[cKey]:mergeDishState(o[_ck]?.[cKey],upd)};
        var propUpd=Object.assign({},upd); delete propUpd.mesaDone;
        if(Object.keys(propUpd).length>0){
          (dishInfo.fns||[]).forEach(fn=>{
            const k2=dk(fn.evId,dishInfo.name);
            o[fn.evId]={...(o[fn.evId]||{}),[k2]:mergeDishState(o[fn.evId]?.[k2],propUpd)};
          });
        }
      } else {
        const k2=dishInfo?.name?dk(evId,dishInfo.name):dkLegacy(evId,idx);
        o[evId]={...(o[evId]||{}),[k2]:mergeDishState(o[evId]?.[k2],upd)};
        // Mirror step progress into the shared combined bucket too — the
        // reverse of the branch above. Without this, a chef tracking a dish
        // while a SPECIFIC function's tab was selected (not Combined) wrote
        // only to that function's own key; switching the filter to Combined
        // afterward (or another tablet opening straight into Combined) read
        // from the combined bucket alone, found nothing there, and showed
        // the dish as untouched even though every step was ticked off —
        // tracking wasn't lost, it just wasn't visible from that view.
        // mesaDone is excluded for the same reason the other branch excludes
        // it: this one function being done doesn't mean every other function
        // sharing this dish is also done.
        if(dishInfo?.name){
          const cKey=ck(dishInfo.name);
          var propUpdRev=Object.assign({},upd); delete propUpdRev.mesaDone;
          if(Object.keys(propUpdRev).length>0){
            var _ckRev="__combined_"+_TOM;
            o[_ckRev]={...(o[_ckRev]||{}),[cKey]:mergeDishState(o[_ckRev]?.[cKey],propUpdRev)};
          }
        }
      }
      return o;
    });
  }
  function setEvMeta(evId,key,val){
    setKitchenTracking(p=>{const o=p&&typeof p==="object"?{...p}:{};o[evId]={...(o[evId]||{}),[key]:val};return o;});
  }
  function markReady(evId,idx,dishName){setReadyModal({evId,idx,dishName});setReadyPhoto(null);setTimeout(startReadyCam,100);}

  const tomorrowLabel = new Date(TOMORROW+"T00:00").toLocaleDateString(lang==="hi"?"hi-IN":"en-IN",{day:"numeric",month:"short"});
  const todayLabel2   = new Date(TODAY+"T00:00").toLocaleDateString(lang==="hi"?"hi-IN":"en-IN",{day:"numeric",month:"short"});
  const dayAfterLabel = new Date(DAY_AFTER+"T00:00").toLocaleDateString(lang==="hi"?"hi-IN":"en-IN",{day:"numeric",month:"short"});
  const hasTodayEvs   = todayEvs.length > 0;
  const hasTomorrowEvs = tomorrowEvs.length > 0;
  const hasDayAfterEvs = evList.filter(e=>e.date===DAY_AFTER).length > 0;

  const tomorrowEv0 = tomorrowEvs[0];
  const dayAfterEv0 = evList.find(e=>e.date===DAY_AFTER);

  const contPax  = hasTodayEvs ? todayEvs.reduce((s,e)=>s+(+e.pax||0),0) : tomorrowEvs.reduce((s,e)=>s+(+e.pax||0),0);
  const newD1Pax = evList.filter(e=>e.date===DAY_AFTER).reduce((s,e)=>s+(+e.pax||0),0);

  // -- Auto-scaling: compute effective scale per event --
  // BASE_PAX = 400 (all SOP recipes calibrated for this)
  // Percent-based scaling (BASE_PAX / getEffectiveScale / effectiveScales) — REMOVED in Phase 4.
  // Replaced by getScaledIngredients + events.yield_multiplier + evPlanRows (Path B).

  // Prep day context: which events are being prepped for
  const prepEvLabel = tomorrowEvs.map(e=>`${e.guest||"Function"} (${e.pax} pax)`).join(", ");
  const prepContextParts = [];
  if(prepEvLabel) prepContextParts.push(`${tomorrowLabel}: ${prepEvLabel}`);

  // -- Path B: yield-based ingredient scaling helper --
  // Returns {ing, effKg, warn, planned}
  //   ing: [{n,h,q,u}] scaled ingredient list (or null)
  //   effKg: target finished yield in kg (null if legacy fallback)
  //   warn: 'no_base_yield' | null — recipe missing base_yield.kg (needs SOP fix)
  //   planned: true if chef set an explicit plan; false if auto-defaulted from base_yield — pax
  const evById = useMemo(()=>Object.fromEntries((evList||[]).map(e=>[e.id,e])),[evList]);
  function getScaledIngredients(dishName, evOrId, opts){
    opts = opts || {};
    // 9C — bg pseudo-dishes bypass pax scaling; totalKg is authoritative.
    // A summed 0 (every contributing function pinned this dish to 0) is a
    // real target, not "no override" — only null/undefined means that.
    if (opts.overrideKg != null) {
      const ing = getIngrForYield(dishName, opts.overrideKg);
      if (ing && ing.length) return { ing, effKg: opts.overrideKg, warn: null, planned: true };
      // Fallback if bg recipe missing base_yield: still return the pax-scaled version
      // as a last-ditch; will be less accurate but non-empty.
      const fbIng = getIngrForDish(dishName, 300);
      return { ing: fbIng, effKg: null, warn: 'bg_no_yield', planned: false };
    }
    const ev = typeof evOrId === "string" ? evById[evOrId] : evOrId;
    const rec = findRecipeForDish(dishName);
    const baseKg = rec?.ingredients?.base_yield?.kg || null;
    const basePax = rec?.ingredients?.base_pax || 300;
    const mult = Number(ev?.yield_multiplier) || 1.0;
    const evPax = Number(ev?.pax) || 0;
    // Yield-based path (preferred): base_yield.kg is set on the recipe
    if(baseKg){
      const planRow = evPlanRows?.[ev?.id]?.[dishName] || null;
      // A pinned 0 means "skip this dish" and must stay 0, not fall back to
      // the auto default — Number(x)||null would otherwise collapse it to null.
      const rawPlanned = planRow?.target_yield_kg;
      const planned = (rawPlanned===null || rawPlanned===undefined) ? null : Number(rawPlanned);
      const sectionYieldsPlan = planRow?.section_yields || null;
      // Default when chef hasn't planned: base_yield — pax ratio (preserves prior auto-pax behavior)
      const defaultYield = evPax > 0 ? (baseKg * evPax / basePax) : baseKg;
      // Pin (planned) is authoritative — slider only scales auto-computed defaults
      const effKg = planned!=null ? planned : (defaultYield!=null ? defaultYield * mult : null);
      // Build per-section factors when both SOP and plan define section yields
      let sectionFactors = null;
      if(sectionYieldsPlan){
        const recSections = (rec.ingredients.items||[]).filter(i=>i.isSection && i.yield?.kg>0);
        const acc = {};
        recSections.forEach(sec=>{
          const planKg = Number(sectionYieldsPlan[sec.name]);
          if(planKg>0 && sec.yield.kg>0) acc[sec.name] = (planKg * mult) / sec.yield.kg;
        });
        if(Object.keys(acc).length>0) sectionFactors = acc;
      }
      const ing = getIngrForYield(dishName, effKg, sectionFactors);
      if(ing && ing.length) return {ing, effKg, warn:null, planned:planned!=null};
    }
    // Fallback: no base_yield configured — legacy pax-based scaling, multiplier applied as pax bump.
    // opts.overridePax carries the multi-function-summed pax when the caller has one (same idea as
    // overrideKg above, just for recipes that were never given a base_yield.kg).
    const adjPax = opts.overridePax!=null ? opts.overridePax : Math.round(evPax * mult);
    const ing = getIngrForDish(dishName, adjPax || evPax);
    if(ing && ing.length) return {ing, effKg:null, warn: baseKg ? null : 'no_base_yield', planned:false};
    return {ing:null, effKg:null, warn:null, planned:false};
  }

  // Day Sheet: per-function finished-quantity estimate (kg and/or pieces) for
  // one dish — reuses getScaledIngredients' own effKg (same chef
  // overrides/yield-multiplier precedence the Planning tab's Yield row
  // already shows), so the Day Sheet can never print a different number for
  // the same dish/function than Planning does. `pcs` is derived from `kg` via
  // the recipe's own fixed pcs-per-kg ratio at base_pax (same conversion the
  // Planning tab's own pcsPerKg/suggestedPcs already use), not computed
  // independently. Returns null when the recipe has no base_yield.kg at all —
  // a dish with no configured yield has nothing reliable to print, never a
  // guessed number.
  function daySheetYieldFor(dishName, ev) {
    const rec = findRecipeForDish(dishName);
    const baseKg = rec?.ingredients?.base_yield?.kg || null;
    if (!baseKg) return null;
    const { effKg } = getScaledIngredients(dishName, ev);
    if (effKg == null) return null;
    const basePcs = rec?.ingredients?.base_yield?.pcs || null;
    const pcsPerKg = basePcs ? basePcs / baseKg : null;
    return {
      kg: Math.round(effKg * 10) / 10,
      pcs: pcsPerKg != null ? Math.round(effKg * pcsPerKg) : null,
    };
  }

  // A regular (non-bg) dish shared by multiple functions on the same day only
  // ever gets ONE fEvId — the byDish/byDishD1 build loop pins it to whichever
  // function's menu added the dish first, and never updates it when a second
  // function shares it. getScaledIngredients(dishName, dish.fEvId) therefore
  // silently computed kg off that one function only, dropping every other
  // function's share — the same bug already fixed for base-gravy pseudo-dishes
  // (which carry their pre-summed demand via totalKg/overrideKg instead), just
  // never applied to ordinary dishes. Sum each contributing function's own
  // effKg here so callers can feed it through that same overrideKg path.
  function sumEffKgAcrossFns(dishName, fns){
    const rec = findRecipeForDish(dishName);
    const baseKg = rec?.ingredients?.base_yield?.kg || null;
    if(!baseKg || !fns || !fns.length) return null;
    const basePax = rec.ingredients.base_pax || 300;
    let total = 0;
    fns.forEach(fn=>{
      const ev = evById[fn.evId];
      const mult = Number(ev?.yield_multiplier) || 1.0;
      const evPax = Number(ev?.pax ?? fn.p) || 0;
      const rawPlanned = evPlanRows?.[fn.evId]?.[dishName]?.target_yield_kg;
      const planned = (rawPlanned===null || rawPlanned===undefined) ? null : Number(rawPlanned);
      const defaultYield = evPax > 0 ? (baseKg * evPax / basePax) : baseKg;
      total += (planned!=null ? planned : defaultYield) * mult;
    });
    return total;
  }

  // Same idea as sumEffKgAcrossFns, for recipes that have no base_yield.kg —
  // getScaledIngredients falls back to plain pax-based scaling for those, which
  // had the identical single-fEvId bug. Sums each function's own pax*multiplier.
  function sumAdjPaxAcrossFns(fns){
    if(!fns || !fns.length) return null;
    let total = 0;
    fns.forEach(fn=>{
      const ev = evById[fn.evId];
      const mult = Number(ev?.yield_multiplier) || 1.0;
      const evPax = Number(ev?.pax ?? fn.p) || 0;
      total += Math.round(evPax * mult);
    });
    return total>0 ? total : null;
  }

  // `icon` names map to the inline-SVG set in KitchenUI.jsx — see PATHS there.
  const TABS=[
    // "Event Day" (capital D) is the key that exists in the Hindi dict —
    // the old "Event day" fell through untranslated.
    {v:"today",   l:T2("Event Day"),  icon:"calendar"},
    {v:"d1",      l:T2("Prep Day"),   icon:"clipboard"},
    // {v:"scaling", ...} — REMOVED in Phase 3: merged into Planning tab (multiplier slider now lives there)
    {v:"sops",    l:T2("SOPs"),       icon:"book"},
    {v:"planning",l:T2("Planning"),   icon:"layers"},
    {v:"analytics",l:T2("Analytics"), icon:"chart"},
  ];
  // Planning/Analytics aren't part of a section tablet's core floor-work set
  // (today/d1/sops always on), but can be granted per-tablet via
  // Access Manager's Kitchen Hub sub-tab toggles (kitchen.planning_view /
  // kitchen.analytics_view) — see SCREEN_PERMISSIONS_DEFAULT.kitchen.subTabs.
  // Closing used to be in this always-on set too — it's now its own
  // standalone screen/permission (production_closing), moved out in favour of
  // being independently grantable; see ClosingView.jsx.
  // Access Manager's granular sub-tab override (role.sub_access or
  // staff.sub_access — see permissions.js's getScreenAccess) always wins for
  // a screen when one is actually set, REGARDLESS of a section tablet's
  // legacy flat `permissions` array below. It resolves to 'partial' only
  // when a real override exists; a plain full-access role or the legacy
  // flat-array grant (most section tablets today) resolves to 'full', which
  // carries no per-tab distinction — so 'full' here must NOT be read as
  // "edit every tab", it just means "no override, fall through to the
  // existing logic below unchanged". Today no section role or staff has a
  // sub_access entry, so this is purely additive: zero behaviour change
  // until an admin actually sets one via the new Access Manager UI.
  const kitchenScreenAccess = getScreenAccess(currentUser, 'kitchen');
  function kitchenTabOverride(tabKey) {
    return kitchenScreenAccess.level === 'partial' ? (kitchenScreenAccess.tabs[tabKey] || 'none') : undefined;
  }
  const TABS_FILTERED = isSectionUser
    ? TABS.filter(t => ['today','d1','sops'].includes(t.v)
        || (t.v==='planning' && (hasPermission(currentUser,'kitchen.planning_view') || kitchenTabOverride('planning')==='view' || kitchenTabOverride('planning')==='edit'))
        || (t.v==='analytics' && (hasPermission(currentUser,'kitchen.analytics_view') || kitchenTabOverride('analytics')==='view')))
    : TABS.filter(t => { const ov = kitchenTabOverride(t.v); return ov===undefined || ov!=='none'; });
  // Before this override system, TABS_FILTERED for a non-section user was
  // always the full, unfiltered TABS list, so `tab` could never point at a
  // hidden tab. Now that a live sub_access edit (this app has no reload —
  // see CLAUDE.md rule 4) can hide the very tab a user currently has open,
  // bounce them to a tab that's still visible rather than leaving a hidden
  // tab's content rendering with no way to navigate off it. Depending on
  // the precise "is the current tab still visible" boolean (not just
  // kitchenScreenAccess.level) means this re-fires correctly even when a
  // same-level edit (still 'partial' before and after) swaps which specific
  // tabs are included.
  const isCurrentKitchenTabVisible = TABS_FILTERED.some(function(t){ return t.v===tab; });
  useEffect(function() {
    if (!isCurrentKitchenTabVisible && TABS_FILTERED[0]) setTab(TABS_FILTERED[0].v);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCurrentKitchenTabVisible]);

  // Admin-only "Reset current" button. Built once here and placed in the JSX
  // below (tab strip on wider screens, header row on a phone).
  const resetBtn = (
        currentUser&&currentUser.role==='admin'&&(
          // Quiet by default. It is a rarely used destructive admin action, so
          // it sits as a small neutral chip and only turns red on hover — the
          // red outline made it compete with the tab strip it sits beside.
          <KButton variant="ghost" size="sm" icon="undo" title={T2("Reset current")}
            className="kh-btn-quietdanger"
            style={{borderRadius:K.rPill,color:K.textMuted,padding:"6px 13px"}}
            onClick={function(){
            // Recompute TODAY/TOMORROW FRESH at click time.
            // The module-load constants become stale if this tab has been open across midnight —
            // that is how July 15/16 kitchen_tracking data got nuked in one accidental Reset click.
            const _nowD = new Date();
            const TODAY_NOW = localDateStr(_nowD);
            const _tomD = new Date(_nowD); _tomD.setDate(_tomD.getDate()+1);
            const TOMORROW_NOW = localDateStr(_tomD);

            // Hard block: if module-load TODAY differs from real today, the whole session is
            // stale. Force reload rather than delete data belonging to yesterday.
            if(TODAY_NOW !== TODAY){
              setResetModal({
                tone:"warn", icon:"alert",
                title:T2("This tab is out of date"),
                body:`${T2("Opened on")} ${TODAY}, ${T2("but today is")} ${TODAY_NOW}.\n\n`+
                  T2("The date drifted across midnight. Reload before resetting, so data from the wrong day is never deleted."),
                confirmLabel:T2("Reload now"),
                onConfirm:()=>window.location.reload(),
              });
              return;
            }

            // "Reset current" resets the day you are actually looking at: Prep Day
            // works on tomorrow, every other tab on today. It used to wipe BOTH
            // days at once, which is why functions from another date showed up.
            const _all = safeArr(events);
            const isPrepTab = tab === "d1";
            const scopeDay  = isPrepTab ? TOMORROW_NOW : TODAY_NOW;
            const dayLabel  = isPrepTab ? T2("Tomorrow") : T2("Today");
            const scopeEvs  = _all.filter(e=>e.date===scopeDay);
            const evIds     = scopeEvs.map(e=>e.id);
            const targetIds = [...evIds, "__combined_"+scopeDay];
            if(evIds.length === 0){
              setResetModal({
                tone:"idle", icon:"calendar",
                title:T2("Nothing to reset"),
                body:`${T2("No functions on")} ${scopeDay}.`,
              });
              return;
            }
            const totalDishes = evIds.reduce((n, id)=>{
              const evObj = _all.find(e=>e.id===id);
              return n + (evObj ? menuArr(evObj).length : 0);
            }, 0);

            // More than one function that day: let the admin pick which, rather
            // than wiping all of them in one click.
            const pickEvs = scopeEvs.map(e=>({...e, _day:scopeDay, _label:dayLabel}));
            if(pickEvs.length > 1){
              setResetSel(pickEvs.map(e=>e.id));   // default: everything selected
              setResetPick({ evs:pickEvs, day:scopeDay });
              return;
            }

            // Single function — no point asking which one.
            setResetModal({
              tone:"danger", icon:"alert",
              title:T2("Delete kitchen tracking for this function?"),
              body:
                `${pickEvs[0]?.guest||T2("Function")} — ${pickEvs[0]?._day}\n`+
                `~${totalDishes} ${T2("dishes")}\n\n`+
                T2("This permanently deletes step timers, selfies and completion status. Other dates are not touched. This cannot be undone."),
              confirmLabel:T2("Delete"),
              onConfirm:()=>runReset(
                targetIds,
                `${T2("Cleared")} ${targetIds.length} ev_id ${T2("row(s) for")} ${TODAY_NOW} + ${TOMORROW_NOW}.`
              ),
            });
          }}>
            {T2("Reset current")}
          </KButton>
        )
  ) || null;

  // -- Inline dish card (shows live progress) --

  return(
    // .kh-scope activates the Kitchen Hub design system (hover states, focus
    // ring, responsive grids) defined in utils/theme.js. Scoped so no other
    // screen is affected.
    //
    // The hub fills the shell's content box and scrolls INSIDE itself: banners
    // and the tab strip sit in the fixed top block, only the panel below moves.
    // height:100% resolves because the shell's content box is a flex item with
    // a definite height; where it is not (DeptView's ODC embed) it falls back
    // to auto and the page simply scrolls as one, which is the old behaviour.
    <div className="kh-scope" style={{position:"relative",display:"flex",flexDirection:"column",height:"100%",minHeight:0}}>

      {/* askConfirm / askAlert dialog. Above the ordering sheet's popovers (10030). */}
      <KModal open={!!khDlg} zIndex={10040}
        toneName={khDlg?.tone || (khDlg?.alertOnly ? "brand" : "danger")}
        icon={khDlg?.icon || "alert"}
        title={khDlg?.title || ""}
        body={khDlg?.message || ""}
        confirmLabel={khDlg?.confirmLabel || T2("OK")}
        confirmIcon={khDlg?.confirmIcon}
        cancelLabel={khDlg?.alertOnly ? T2("Close") : T2("Cancel")}
        onConfirm={khDlg?.alertOnly ? undefined : ()=>answerKhDlg(true)}
        onClose={()=>answerKhDlg(false)} />

      {/* Which functions to reset. Body is built at render time, not stored in
          state, so the checkboxes reflect the current selection. */}
      <KModal
        open={!!resetPick}
        toneName="danger"
        iconTone="brand"
        icon="layers"
        title={T2("Which functions do you want to reset?")}
        confirmLabel={`${T2("Delete")} (${resetSel.length})`}
        confirmIcon="trash"
        cancelLabel={T2("Cancel")}
        subhead={resetPick && (
          // The day is the same for every row (the picker is scoped to the
          // active tab's date), so it is stated once here rather than repeated
          // on each line.
          <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
            <span style={{...type.label,color:K.sbLabel}}>
              {resetSel.length} {resetSel.length!==1?T2("functions"):T2("function")} {T2("selected")}
            </span>
            <span style={{marginLeft:"auto",display:"inline-flex",alignItems:"center",gap:6,
              padding:"5px 12px",borderRadius:K.rPill,background:K.brandBg,
              border:`1px solid ${K.brandBorder}`,color:K.brandText,fontSize:12.5,fontWeight:600}}>
              <Icon name="calendar" size={13} strokeWidth={2}/>{resetPick.evs[0]?._label} · {resetPick.day}
            </span>
          </div>
        )}
        onClose={()=>setResetPick(null)}
        confirmDisabled={resetSel.length===0}
        onConfirm={()=>{
          const evs = resetPick.evs;
          const ids = evs.filter(e=>resetSel.includes(e.id)).map(e=>e.id);
          // __combined_<date> holds the combined-view tracking for the whole day,
          // so only clear it when every function that day is selected — otherwise
          // resetting one function would wipe the others' combined data too.
          const allSelected = evs.every(e=>resetSel.includes(e.id));
          const targets = allSelected ? [...ids, "__combined_"+resetPick.day] : ids;
          // Partial reset: the combined bucket survives but can no longer be
          // trusted for the reset functions' dishes (see runReset's own
          // comment on `partial`) — give it the ids it needs to correct itself.
          const partial = allSelected ? undefined : {
            combinedId: "__combined_"+resetPick.day,
            resetEvIds: ids,
            survivingEvIds: evs.filter(e=>!resetSel.includes(e.id)).map(e=>e.id),
          };
          runReset(targets, `${T2("Cleared")} ${ids.length} ${ids.length!==1?T2("functions"):T2("function")} — ${resetPick.day}.`, partial);
        }}
        body={resetPick && (
          <div>
            {/* Caps the modal height on a day with many functions — the buttons
                must stay reachable without scrolling the whole dialog. */}
            <div style={{display:"flex",flexDirection:"column",gap:9,marginBottom:16,
              maxHeight:260,overflowY:"auto",paddingRight:2}}>
              {resetPick.evs.map(ev=>{
                const on = resetSel.includes(ev.id);
                return (
                  <button key={ev.id} type="button" className={"kh-pickrow kh-rip"+(on?" is-on":"")}
                    onPointerDown={ripple}
                    onClick={()=>setResetSel(p=>on?p.filter(x=>x!==ev.id):[...p,ev.id])}
                    style={{display:"flex",alignItems:"center",gap:14,padding:"13px 15px",borderRadius:K.rLg,cursor:"pointer",textAlign:"left",
                      transition:"background .16s ease, border-color .16s ease",
                      background:on?K.brandBg:K.surface,border:`1px solid ${on?K.brandBorder:K.modalLine}`}}>
                    <span style={{width:26,height:26,borderRadius:8,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",
                      transition:"background .16s ease, border-color .16s ease",
                      border:`1.5px solid ${on?K.brand:K.lineStrong}`,background:on?K.brand:K.surface,color:"#fff"}}>
                      {on && <Icon name="check" size={15} strokeWidth={2.6}/>}
                    </span>
                    <span style={{minWidth:0,flex:1}}>
                      <span style={{display:"block",fontSize:15,fontWeight:700,color:K.hdrTitle,letterSpacing:"-.1px"}}>{ev.guest||T2("Function")}</span>
                      <span style={{display:"block",fontSize:13,color:K.hdrMeta,marginTop:2}}>
                        {ev.pax} pax{ev.time?` · ${ev.time}`:""}
                      </span>
                    </span>
                    {/* Service time, repeated as a glyph — reads as "this is a
                        timed function" at a glance without another text column. */}
                    <span style={{width:34,height:34,borderRadius:K.rPill,flexShrink:0,
                      display:"flex",alignItems:"center",justifyContent:"center",
                      background:on?K.surface:K.brandSoft,border:`1px solid ${on?K.brandBorder:K.modalLine}`,color:K.brand}}>
                      <Icon name="clock" size={17} strokeWidth={1.9}/>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Only the consequence is red — the picker itself stays on-theme. */}
            <div style={{display:"flex",alignItems:"center",gap:13,padding:"14px 16px",borderRadius:K.rLg,
              background:K.dangerBg,border:`1px solid ${K.dangerBorder}`}}>
              <span style={{width:40,height:40,borderRadius:K.rPill,flexShrink:0,
                display:"flex",alignItems:"center",justifyContent:"center",
                background:"rgba(217,70,63,.13)",color:K.danger}}>
                <Icon name="alert" size={20} strokeWidth={1.9}/>
              </span>
              <span style={{fontSize:13.5,color:"#B0322C",lineHeight:1.5}}>
                {T2("This permanently deletes step timers, selfies and completion status for the selected functions. This cannot be undone.")}
              </span>
            </div>
          </div>
        )}
      />

      {/* One state, two presentations. A notice — no onConfirm, so its only
          button was "Done" — is a RESULT, and a result does not deserve a modal
          that blocks the screen until you dismiss it. Those become toasts.
          Anything that asks a question keeps the dialog. Splitting on
          `onConfirm` means every existing call site is routed correctly without
          being touched. */}
      <KToast
        open={!!resetModal && !resetModal.onConfirm}
        toneName={resetModal?.tone}
        icon={resetModal?.icon}
        title={resetModal?.title}
        subhead={resetModal?.subhead}
        body={resetModal?.body}
        onClose={()=>setResetModal(null)}
      />

      <KModal
        open={!!resetModal && !!resetModal.onConfirm}
        toneName={resetModal?.tone}
        icon={resetModal?.icon}
        title={resetModal?.title}
        subhead={resetModal?.subhead}
        body={resetModal?.body}
        confirmLabel={resetModal?.confirmLabel}
        cancelLabel={T2("Cancel")}
        onConfirm={resetModal?.onConfirm}
        onClose={()=>setResetModal(null)}
      />

      {/* -- Duplicate recipe: name prompt. Steps, ingredients and yield all
          copy over silently; the only thing asked here is what to call the
          new one. -- */}
      <KModal
        open={!!dupModal}
        toneName="brand"
        icon="copy"
        title={T2("Duplicate recipe")}
        subhead={dupModal&&(
          <div style={{fontSize:13,color:K.hdrMeta}}>{T2("Copying")} <b style={{color:K.hdrTitle}}>{dupModal.recipe.n}</b> — {T2("steps, ingredients and yield all carry over")}.</div>
        )}
        body={dupModal&&(()=>{
          const clash=recipeNameTaken(dupModal.name);
          return(<>
          <input autoFocus value={dupModal.name} onChange={e=>setDupModal(p=>({...p,name:e.target.value}))}
            placeholder={T2("New recipe name")}
            style={{width:"100%",padding:"10px 12px",borderRadius:K.rSm,border:`1px solid ${clash?K.dangerBorder:K.cardWarmLine}`,fontSize:14,
              color:K.text,background:K.surface,boxSizing:"border-box",fontFamily:K.fontBody}}/>
          {clash&&<div style={{marginTop:7,fontSize:12,color:K.danger,fontWeight:600}}>⚠ {T2("A recipe is already named this — pick a different name.")}</div>}
          </>);
        })()}
        confirmLabel={T2("Duplicate")}
        cancelLabel={T2("Cancel")}
        confirmDisabled={!dupModal||!dupModal.name.trim()||recipeNameTaken(dupModal&&dupModal.name)}
        onConfirm={()=>duplicateRecipe(dupModal.recipe,dupModal.catId,dupModal.name)}
        onClose={()=>setDupModal(null)}
      />


      {/* -- Chef Photo Modal -- */}
      {readyModal&&(
        <div style={{position:"fixed",inset:0,zIndex:9999,background:"rgba(12,20,16,.62)",display:"flex",alignItems:"center",justifyContent:"center",padding:12,overflowY:"auto"}}>
          <div style={{background:C.surface,borderRadius:20,padding:"22px 20px",maxWidth:420,width:"100%",border:`2px solid ${C.greenBorder}`,boxShadow:"0 32px 80px rgba(0,0,0,.7)"}}>
            <div style={{textAlign:"center",marginBottom:14}}>
              <div style={{fontSize:28,marginBottom:6}}>🎉</div>
              <div style={{fontSize:18,fontWeight:700,color:C.text,fontFamily:"var(--font-display)",letterSpacing:.5}}>{T2("Dish Ready!")}</div>
              <div style={{fontSize:13,color:C.gold,marginTop:3,fontWeight:600}}>{dishLabel(readyModal.dishName, lang)}</div>
            </div>
            {/* Selfie section */}
            <div style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:6,textTransform:"uppercase",letterSpacing:.8}}>📷 {T2("Dish Photo")} <span style={{color:C.red}}>*</span></div>
            <div style={{borderRadius:12,overflow:"hidden",background:"#000",marginBottom:10,minHeight:160,position:"relative"}}>
              {!readyPhoto?<video ref={readyVidRef} autoPlay playsInline muted style={{width:"100%",height:160,objectFit:"cover",display:"block"}}/>
                          :<img src={readyPhoto} alt="dish" style={{width:"100%",height:160,objectFit:"cover",display:"block"}}/>}
              {!readyCamOn&&!readyPhoto&&<div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",color:C.muted,fontSize:13}}>📷 {T2("Starting camera…")}</div>}
            </div>
            <div style={{display:"flex",gap:8,marginBottom:14}}>
              {!readyPhoto
                ?<button onClick={()=>{const s=snapReady();if(s){setReadyPhoto(s);stopReadyCam();}}} style={{flex:1,padding:"10px",borderRadius:10,background:`linear-gradient(135deg,${C.gold},${C.wine})`,color:"#fff",border:"none",fontSize:12,fontWeight:700,cursor:"pointer",minHeight:42}}>📸 {T2("Capture Photo")}</button>
                :<button onClick={()=>{setReadyPhoto(null);sigClear();startReadyCam();}} style={{flex:1,padding:"10px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:12,cursor:"pointer",minHeight:42}}>🔄 {T2("Retake")}</button>
              }
            </div>
            {/* Signature section */}
            <div style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:6,textTransform:"uppercase",letterSpacing:.8}}>✍️ {T2("Chef Signature")} <span style={{color:C.muted,fontWeight:400}}>(optional)</span></div>
            <div style={{border:`2px solid ${readySig?C.goldBorder:C.border}`,borderRadius:10,overflow:"hidden",background:"#fff",marginBottom:6,touchAction:"none"}}>
              <canvas ref={sigCanvasRef} width={380} height={120}
                style={{display:"block",width:"100%",height:120,cursor:"crosshair",touchAction:"none"}}
                onMouseDown={sigStart} onMouseMove={sigMove} onMouseUp={sigEnd} onMouseLeave={sigEnd}
                onTouchStart={sigStart} onTouchMove={sigMove} onTouchEnd={sigEnd}
              />
            </div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
              <span style={{fontSize:11,color:C.muted}}>{readySig?"✅ Signed":"Draw signature above"}</span>
              <button onClick={sigClear} style={{padding:"4px 12px",borderRadius:8,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:11,cursor:"pointer"}}>Clear</button>
            </div>
            {/* Submit */}
            <div style={{display:"flex",gap:10}}>
              <button disabled={!readyPhoto} onClick={()=>{
                const {evId,idx}=readyModal;
                const now=fmtStamp();
                setDs(evId,idx,{ready:true,readyAt:now,readyPhoto:readyPhoto||null,selfie:readyPhoto||null,signature:readySig||null,completedBy:currentUser?.name||"Chef",completedAt:now},readyModal);
                logActivity('kitchen', 'Dish ready: '+readyModal.dishName, 'dish_complete', {evId:evId, dish:readyModal.dishName, chef:currentUser?.name||'Chef'}, currentUser?.id);
                stopReadyCam();setReadyModal(null);setReadyPhoto(null);setReadySig(null);sigClear();
              }} style={{flex:1,padding:"14px",borderRadius:12,background:readyPhoto?`linear-gradient(135deg,${C.green},#147A54)`:`${C.border}`,color:readyPhoto?"#fff":C.faint,border:"none",fontSize:14,fontWeight:700,cursor:readyPhoto?"pointer":"not-allowed",minHeight:50,fontFamily:"var(--font-display)",letterSpacing:.5}}>
                ✅ {T2("Confirm Ready")}
              </button>
              <button onClick={()=>{stopReadyCam();setReadyModal(null);setReadyPhoto(null);setReadySig(null);sigClear();}} style={{padding:"14px 16px",borderRadius:12,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:14,cursor:"pointer",minHeight:50}}>✕</button>
            </div>
          </div>
        </div>
      )}


      {/* -- SOP Add/Edit Modal -- */}
      {sopModal&&!editingSteps&&(
        // kh-sopm*: on a phone (theme.js, max-width 640px) this becomes a
        // bottom sheet - one scroll area, Cancel/Save pinned at the bottom.
        <div className="kh-sopm" onClick={()=>setSopModal(null)} style={{position:"fixed",inset:0,zIndex:9999,background:K.modalScrim,
          display:"flex",alignItems:"flex-start",justifyContent:"center",padding:"28px 20px",overflowY:"auto"}}>
          <div className="kh-sopm-panel" onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true"
            style={{position:"relative",background:K.modalBg,border:`1px solid ${K.modalLine}`,borderRadius:K.modalRadius,
              boxShadow:K.shadowLift,maxWidth:760,width:"100%",overflow:"hidden"}}>
            <ModalWatermark/>

            <div className="kh-sopm-head" style={{position:"relative",zIndex:1,padding:"24px 26px 0",display:"flex",alignItems:"center",gap:18}}>
              <span className="kh-sopm-ico" style={{width:60,height:60,borderRadius:18,flexShrink:0,background:K.brandBg,color:K.brand,
                border:`1px solid ${K.brandBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="chefHat" size={28} strokeWidth={1.7}/>
              </span>
              <span style={{minWidth:0,flex:1}}>
                <span className="kh-sopm-t" style={{display:"block",...type.sectionHead,fontSize:26,color:K.hdrTitle}}>
                  {sopModal.mode==="edit"?T2("Edit Recipe SOP"):T2("Add Recipe SOP")}
                </span>
                <span className="kh-sopm-s" style={{display:"block",fontSize:14,color:K.hdrMeta,marginTop:2}}>
                  {T2("Create a new recipe with step-by-step instructions")}
                </span>
              </span>
              <button onClick={()=>setSopModal(null)} aria-label={T2("Cancel")} className="kh-modal-x kh-rip" onPointerDown={ripple}
                style={{width:38,height:38,borderRadius:K.rPill,flexShrink:0,background:K.surface,
                  border:`1px solid ${K.modalLine}`,color:K.textMuted,cursor:"pointer",padding:0,
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="close" size={17} strokeWidth={2.1}/>
              </button>
            </div>

            <div className="kh-sopm-body" style={{position:"relative",zIndex:1,padding:"22px 26px"}}>
              {(()=>{
                const lbl={display:"block",fontSize:14,fontWeight:700,color:K.hdrTitle,marginBottom:8};
                // Icon inside the field, so the label above it can be a plain
                // word instead of carrying a glyph.
                const field={display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:14,
                  border:`1px solid ${K.line}`,overflow:"hidden"};
                const pre={display:"flex",alignItems:"center",padding:"0 12px",color:K.textFaint,
                  borderRight:`1px solid ${K.lineSoft}`,alignSelf:"stretch"};
                const inp={flex:1,minWidth:0,padding:"14px 14px",border:"none",outline:"none",background:"transparent",
                  fontSize:15,color:K.text,fontFamily:K.fontBody};
                const catSel=safeArr(RECIPE_DB.cats).find(c=>c.id===sopForm.catId);
                return(<>
                  {/* Plain wrapper on laptop; on a phone it is the white
                      "Recipe details" card. */}
                  <div className="kh-sopm-card">
                  {isPhone&&<div className="kh-sopm-eyebrow"><Icon name="clipboard" size={14} strokeWidth={2}/>{T2("Recipe details")}</div>}
                  <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(260px,1fr))",gap:16,marginBottom:16}}>
                    <div>
                      <label style={lbl}>{T2("Recipe Name")} <span style={{color:K.danger}}>*</span></label>
                      <div style={field}>
                        <span style={pre}><Icon name="chefHat" size={17} strokeWidth={1.8}/></span>
                        <input value={sopForm.name} onChange={e=>setSopForm(p=>({...p,name:e.target.value}))}
                          placeholder={T2("e.g. Paneer Tikka")} style={inp}/>
                      </div>
                    </div>
                    <div>
                      <label style={lbl}>{T2("Sub-label")}</label>
                      <div style={field}>
                        <span style={pre}><Icon name="tag" size={17} strokeWidth={1.8}/></span>
                        <input value={sopForm.sub} onChange={e=>setSopForm(p=>({...p,sub:e.target.value}))}
                          placeholder={T2("Hot / Cold / Dry")} style={inp}/>
                      </div>
                    </div>
                  </div>

                  <div style={{marginBottom:16}}>
                    <label style={lbl}>{T2("Category")} <span style={{color:K.danger}}>*</span></label>
                    <div style={field}>
                      <span style={{...pre,fontSize:19,lineHeight:1}}>{catSel?.icon||"\u{1F37D}"}</span>
                      <select className="kh-select" value={sopForm.catId} onChange={e=>setSopForm(p=>({...p,catId:e.target.value}))}
                        style={{...inp,fontWeight:600,cursor:"pointer"}}>
                        {safeArr(RECIPE_DB.cats).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                  </div>

                  {/* The whole panel is the label, so the description is part of
                      the hit area rather than text you have to read and then go
                      hunting for the box. */}
                  <label className={"kh-sopm-bg"+(sopForm.bg?" is-on":"")} style={{display:"flex",alignItems:"center",gap:16,padding:"16px 18px",borderRadius:16,
                    background:sopForm.bg?K.warnBg:K.surfaceAlt,
                    border:`1px solid ${sopForm.bg?K.warnBorder:K.line}`,cursor:"pointer",marginBottom:20}}>
                    <input type="checkbox" checked={!!sopForm.bg} onChange={e=>setSopForm(p=>({...p,bg:e.target.checked}))}
                      style={{width:19,height:19,accentColor:K.brand,cursor:"pointer",flexShrink:0,margin:0}}/>
                    <span className="kh-sopm-bgico" style={{width:56,height:56,borderRadius:"50%",flexShrink:0,background:K.warnBg,
                      border:`1px solid ${K.warnBorder}`,display:"flex",alignItems:"center",justifyContent:"center",
                      fontSize:26,lineHeight:1}}>{"\u{1F958}"}</span>
                    <span style={{minWidth:0}}>
                      <span style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                        <span style={{fontSize:16.5,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle}}>{T2("Base Gravy")}</span>
                        <span style={{fontSize:11.5,fontWeight:700,padding:"3px 10px",borderRadius:K.rPill,
                          background:K.brandBg,border:`1px solid ${K.brandBorder}`,color:K.brandText}}>{T2("Recommended")}</span>
                      </span>
                      <span className="kh-sopm-bgd" style={{display:"block",fontSize:13.5,color:K.hdrMeta,marginTop:4,lineHeight:1.5}}>
                        {T2("Tick to show it at the top of each section on Event Day and Prep Day.")}
                      </span>
                    </span>
                  </label>
                  </div>

                  {/* Only for a brand-new dish: once it exists, its profile is
                      edited from the dedicated card + modal on its own SOP
                      page instead (openCpModal/saveCpModal below) — showing
                      it here too in edit mode would be a second place to
                      change the same data. */}
                  {sopModal.mode==='add'&&(
                  <div style={{marginBottom:20}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:12}}>
                      <Icon name="chart" size={16} strokeWidth={1.8}/>
                      <span style={{fontSize:14,fontWeight:700,color:K.hdrTitle}}>{T2("Consumption Profile")}</span>
                      <span style={{fontSize:11,color:K.textFaint}}>{T2("optional — feeds the per-dish yield model")}</span>
                    </div>
                    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(260px,1fr))",gap:16,marginBottom:14}}>
                      <div>
                        <label style={lbl}>{T2("Role")}</label>
                        <div style={field}>
                          <span style={pre}><Icon name="layers" size={17} strokeWidth={1.8}/></span>
                          <select className="kh-select" value={sopForm.cpRole} onChange={e=>{
                            const role=e.target.value;
                            setSopForm(p=>{
                              const next={...p,cpRole:role};
                              if(ROLE_DEFAULT_OFFSET[role]!=null&&(p.cpOffset===""||p.cpOffset==="1")) next.cpOffset=String(ROLE_DEFAULT_OFFSET[role]);
                              return next;
                            });
                          }} style={{...inp,cursor:"pointer"}}>
                            <option value="">{T2("— None —")}</option>
                            {DISH_ROLES.map(r=><option key={r.value} value={r.value}>{T2(r.label)}</option>)}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label style={lbl}>{T2("% consumption (guests who take it)")}</label>
                        <div style={field}>
                          <span style={pre}><Icon name="chart" size={17} strokeWidth={1.8}/></span>
                          <input type="number" min="0" max="100" value={sopForm.cpPct}
                            onChange={e=>{const v=e.target.value;setSopForm(p=>({...p,cpPct:v}));}}
                            placeholder={T2("e.g. 65")} style={inp}/>
                        </div>
                      </div>
                    </div>
                    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(260px,1fr))",gap:16,marginBottom:8}}>
                      <div>
                        <label style={lbl}>{T2("Non-veg menu offset (β)")}</label>
                        <div style={field}>
                          <span style={pre}><Icon name="sliders" size={17} strokeWidth={1.8}/></span>
                          <input type="number" min="0" step="0.05" value={sopForm.cpOffset}
                            onChange={e=>{const v=e.target.value;setSopForm(p=>({...p,cpOffset:v}));}}
                            placeholder="1.0" style={inp}/>
                        </div>
                      </div>
                      <div style={{display:"grid",gridTemplateColumns:"2fr 1fr",gap:10}}>
                        <div>
                          <label style={lbl}>{T2("Base rate (per guest)")}</label>
                          <div style={field}>
                            <span style={pre}><Icon name="utensils" size={17} strokeWidth={1.8}/></span>
                            <input type="number" min="0" step="0.1" value={sopForm.cpBaseRate}
                              onChange={e=>{const v=e.target.value;setSopForm(p=>({...p,cpBaseRate:v}));}}
                              placeholder={T2("not yet calibrated")} style={inp}/>
                          </div>
                        </div>
                        <div>
                          <label style={lbl}>{T2("Unit")}</label>
                          <div style={field}>
                            <select className="kh-select" value={sopForm.cpBaseRateUnit}
                              onChange={e=>{const v=e.target.value;setSopForm(p=>({...p,cpBaseRateUnit:v}));}}
                              style={{...inp,cursor:"pointer"}}>
                              <option value="g">{T2("grams")}</option>
                              <option value="pieces">{T2("pieces")}</option>
                              <option value="ml">{T2("ml")}</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div style={{fontSize:11,color:K.textFaint}}>{T2("Applied to non-veg guests' consumption of this dish when the function also serves non-veg. 1.0 = no reduction (e.g. a staple); lower = more displaced by non-veg alternatives.")}</div>
                  </div>
                  )}

                  <div className="kh-sopm-div" style={{height:1,background:K.modalLine,margin:"0 0 18px"}}/>

                  <div className="kh-sopm-sh" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,marginBottom:14,flexWrap:"wrap"}}>
                    <span className="kh-sopm-sht" style={{...type.sectionHead,fontSize:21,color:K.hdrTitle}}>
                      {T2("Steps")} <span style={{fontSize:15,color:K.textFaint,fontWeight:500}}>({sopForm.steps.length})</span>
                    </span>
                    <KButton className="kh-sopm-add" variant="brand" icon="plus" onClick={sopAddStep}
                      style={{padding:"12px 20px",borderRadius:K.rPill,fontSize:14}}>{T2("Add step")}</KButton>
                  </div>

                  <div style={{maxHeight:"46vh",overflowY:"auto"}} className="kh-thinscroll kh-sopm-list">
                    {sopForm.steps.map((step,si)=>(
                      <div key={si} data-dragrow onDragOver={e=>e.preventDefault()} onDrop={()=>sopReorderStepTo(si)}
                        className="kh-sopm-step" style={{display:"flex",gap:14,alignItems:"flex-start",marginBottom:12,padding:"14px",
                          borderRadius:16,background:"#FFFFFF",opacity:stepDragIdx===si?.4:1,transition:"opacity .12s ease",
                          border:`1px solid ${step.ccp?K.dangerBorder:K.line}`}}>
                        <div className="kh-sopm-rail" style={{display:"flex",flexDirection:"column",alignItems:"center",gap:8,flexShrink:0}}>
                          <span className="kh-sopm-num" style={{display:"flex",alignItems:"center",justifyContent:"center",width:34,height:34,
                            borderRadius:"50%",background:step.ccp?K.danger:K.brand,color:"#FFFFFF",
                            fontSize:14,fontWeight:700,fontVariantNumeric:"tabular-nums"}}>{si+1}</span>
                          {isPhone&&<span className="kh-sopm-stepl">{T2("Step")} {si+1}{step.d1?<em>{T2("D-1 prep")}</em>:null}</span>}
                          <span className="kh-sopm-line" style={{width:1,flex:1,minHeight:10,background:K.lineSoft}}/>
                          <span className="kh-sopm-grip" draggable onDragStart={e=>armRowDrag(e,setStepDragIdx,si)} onDragEnd={()=>setStepDragIdx(null)}
                            title={T2("Drag to reorder")}
                            style={{cursor:"grab",display:"inline-flex",alignItems:"center",gap:2,color:K.textFaint,userSelect:"none"}}>
                            <Icon name="more" size={14} style={{transform:"rotate(90deg)",marginRight:-5}}/><Icon name="more" size={14} style={{transform:"rotate(90deg)"}}/>
                          </span>
                        </div>

                        <div className="kh-sopm-main" style={{flex:1,minWidth:0}}>
                          <div className="kh-sopm-trow" style={{display:"flex",gap:9,alignItems:"center",marginBottom:9,flexWrap:"wrap"}}>
                            {/* Phone only: a small caption over each field (kh-sopm-flbl). */}
                            {isPhone&&<span className="kh-sopm-flbl">{T2("Step name")}</span>}
                            <span style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:12,
                              border:`1px solid ${K.line}`,overflow:"hidden",flex:"1 1 240px",minWidth:0}}>
                              <span style={{display:"flex",alignItems:"center",padding:"0 11px",color:K.textFaint,
                                borderRight:`1px solid ${K.lineSoft}`,alignSelf:"stretch"}}>
                                <Icon name="listCheck" size={16} strokeWidth={1.9}/>
                              </span>
                              <input value={step.t} onChange={e=>sopFormStep(si,"t",e.target.value)}
                                placeholder={isPhone?T2("e.g. Marinate the paneer"):T2("Step title (e.g. Marinate the paneer)")}
                                style={{flex:1,minWidth:0,padding:"11px 12px",border:"none",outline:"none",background:"transparent",
                                  fontSize:14,fontWeight:600,color:K.hdrTitle,fontFamily:K.fontBody}}/>
                            </span>
                            <button onClick={()=>sopDuplicateStep(si)} className="kh-rip kh-sopm-dup" onPointerDown={ripple}
                              title={T2("Duplicate this step")}
                              style={{width:36,height:36,borderRadius:11,flexShrink:0,background:K.surfaceAlt,
                                border:`1px solid ${K.line}`,color:K.textMuted,cursor:"pointer",padding:0,
                                display:"flex",alignItems:"center",justifyContent:"center"}}>
                              <Icon name="note" size={16}/>
                            </button>
                            <button onClick={()=>sopRemoveStep(si)} className="kh-rip kh-sopm-del" onPointerDown={ripple}
                              title={T2("Remove step")}
                              style={{width:36,height:36,borderRadius:11,flexShrink:0,background:K.dangerBg,
                                border:`1px solid ${K.dangerBorder}`,color:K.danger,cursor:"pointer",padding:0,
                                display:"flex",alignItems:"center",justifyContent:"center"}}>
                              <Icon name="trash" size={16}/>
                            </button>
                          </div>

                          {isPhone&&<span className="kh-sopm-flbl">{T2("How to do it (in Hindi)")}</span>}
                          <div style={{display:"flex",background:"#FFFFFF",borderRadius:12,border:`1px solid ${K.line}`,
                            overflow:"hidden",marginBottom:9}}>
                            <span style={{display:"flex",alignItems:"flex-start",padding:"12px 11px",color:K.textFaint,
                              borderRight:`1px solid ${K.lineSoft}`}}>
                              <Icon name="note" size={16} strokeWidth={1.9}/>
                            </span>
                            <textarea value={step.i} onChange={e=>sopFormStep(si,"i",e.target.value)} rows={2}
                              placeholder={`${isPhone?"":T2("Instructions (Hindi)")+"\n"}${T2("e.g.")} पनीर को दही, नमक और मसालों के साथ 30 मिनट तक मेरिनेट करें।`}
                              style={{flex:1,minWidth:0,padding:"11px 12px",border:"none",outline:"none",background:"transparent",
                                fontSize:14,color:K.text,fontFamily:K.fontBody,resize:"vertical",minHeight:62,lineHeight:1.5}}/>
                          </div>

                          <div className="kh-sopm-meta" style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
                            {!(step.subs&&step.subs.length>0)&&(
                              <span className="kh-sopm-time" style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:12,
                                border:`1px solid ${K.line}`,overflow:"hidden",width:150}}>
                                <span style={{padding:"0 0 0 12px",color:K.textFaint,display:"flex"}}><Icon name="clock" size={16} strokeWidth={1.9}/>{isPhone&&<span className="kh-sopm-tlbl">{T2("Time")}</span>}</span>
                                <input type="number" step="0.5" min="0" value={step.tm?Math.round(step.tm/60*10)/10:""}
                                  onChange={e=>sopFormStep(si,"tm",Math.round(Math.max(0,parseFloat(e.target.value)||0)*60))}
                                  placeholder="0"
                                  style={{flex:1,minWidth:0,padding:"11px 0 11px 10px",border:"none",outline:"none",
                                    background:"transparent",fontSize:15,fontWeight:700,color:K.text,
                                    fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums"}}/>
                                <span style={{padding:"0 12px 0 4px",fontSize:13,fontWeight:600,color:K.textFaint}}>min</span>
                              </span>
                            )}
                            {isPhone&&<span className="kh-sopm-flbl kh-sopm-ccpl">{T2("Food safety check (CCP)")} <i>· {T2("optional")}</i></span>}
                            <span className="kh-sopm-ccp" style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:12,
                              border:`1px solid ${step.ccp?K.dangerBorder:K.line}`,overflow:"hidden",flex:"1 1 220px",minWidth:0}}>
                              <span style={{display:"flex",alignItems:"center",gap:7,padding:"0 11px",
                                color:step.ccp?K.danger:K.textFaint,borderRight:`1px solid ${K.lineSoft}`,alignSelf:"stretch"}}>
                                <Icon name="alert" size={15} strokeWidth={2}/>
                                <span style={{fontSize:12,fontWeight:700,letterSpacing:".4px"}}>CCP</span>
                              </span>
                              <input value={step.ccp} onChange={e=>sopFormStep(si,"ccp",e.target.value)}
                                list="ccp-opts-modal" placeholder={isPhone?T2("e.g. Cook till 75°C inside"):T2("Critical control")}
                                style={{flex:1,minWidth:0,padding:"11px 12px",border:"none",outline:"none",background:"transparent",
                                  fontSize:14,color:K.text,fontFamily:K.fontBody}}/>
                            </span>
                            <label className="kh-sopm-d1" style={{display:"inline-flex",alignItems:"center",gap:9,cursor:"pointer",flexShrink:0,
                              padding:"10px 15px",borderRadius:12,fontSize:13.5,fontWeight:700,
                              background:step.d1?K.brandBg:"#FFFFFF",
                              border:`1px solid ${step.d1?K.brandBorder:K.line}`,
                              color:step.d1?K.brandText:K.textMuted}}>
                              <input type="checkbox" checked={step.d1} onChange={e=>sopFormStep(si,"d1",e.target.checked)}
                                style={{width:15,height:15,accentColor:K.brand,cursor:"pointer",margin:0}}/>
                              {isPhone
                                ? <span className="kh-sopm-d1t">{T2("D-1 prep")}<small>{T2("make a day before")}</small></span>
                                : T2("D-1 prep")}
                            </label>
                          </div>

                          <button onClick={()=>sopAddSub(si)} className="kh-rip kh-sopadd kh-sopm-addsub" onPointerDown={ripple}
                            style={{display:"inline-flex",alignItems:"center",gap:8,marginTop:11,padding:"10px 16px",
                              borderRadius:12,background:K.brandSoft,border:`1.5px dashed ${K.brandBorder}`,
                              color:K.brandText,fontSize:13.5,fontWeight:700,cursor:"pointer",fontFamily:K.fontBody,
                              transition:"background .16s, border-color .16s"}}>
                            <Icon name="plus" size={15} strokeWidth={2.1}/>{T2("Add sub-step")}
                          </button>

                          {(step.subs&&step.subs.length>0)&&(
                            <div className="kh-sopm-subs" style={{marginTop:12,paddingLeft:14,borderLeft:`2px solid ${K.brandBorder}`}}>
                              {isPhone&&<div className="kh-sopm-subsh">{T2("Sub-steps")} <span>{step.subs.length}</span></div>}
                              {step.subs.map((sb,sbi)=>(
                                <div key={sbi} className="kh-sopm-sub" style={{display:"flex",gap:10,alignItems:"flex-start",marginBottom:8,
                                  padding:"11px",borderRadius:12,background:K.surfaceAlt,
                                  border:`1px solid ${sb.ccp?K.dangerBorder:K.line}`}}>
                                  <span className="kh-sopm-subn" style={{display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,
                                    width:34,height:34,borderRadius:10,background:K.brandBg,border:`1px solid ${K.brandBorder}`,
                                    fontSize:12.5,fontWeight:700,color:K.brandText}}>{si+1}{String.fromCharCode(97+sbi)}</span>
                                  {isPhone&&<span className="kh-sopm-subl">{T2("Sub-step")}</span>}
                                  <div className="kh-sopm-subm" style={{flex:1,minWidth:0}}>
                                    {isPhone&&<span className="kh-sopm-flbl">{T2("Sub-step name")}</span>}
                                    <input value={sb.t} onChange={e=>sopEditSub(si,sbi,"t",e.target.value)}
                                      placeholder={isPhone?T2("e.g. Grind the masala"):T2("Sub-step title")}
                                      style={{width:"100%",padding:"9px 11px",borderRadius:10,border:`1px solid ${K.line}`,
                                        fontSize:13.5,fontWeight:700,color:K.hdrTitle,background:"#FFFFFF",boxSizing:"border-box",
                                        marginBottom:7,fontFamily:K.fontBody,outline:"none"}}/>
                                    {isPhone&&<span className="kh-sopm-flbl">{T2("How to do it (in Hindi)")}</span>}
                                    <textarea value={sb.i} onChange={e=>sopEditSub(si,sbi,"i",e.target.value)} rows={2}
                                      placeholder={isPhone?T2("e.g.")+" मसाला बारीक पीस लें।":T2("Instructions (Hindi)")}
                                      style={{width:"100%",padding:"9px 11px",borderRadius:10,border:`1px solid ${K.line}`,
                                        fontSize:13.5,color:K.text,background:"#FFFFFF",boxSizing:"border-box",resize:"vertical",
                                        minHeight:52,marginBottom:7,fontFamily:K.fontBody,outline:"none",lineHeight:1.5}}/>
                                    <div className="kh-sopm-submeta" style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
                                      <span className="kh-sopm-subtime" style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:10,
                                        border:`1px solid ${K.line}`,overflow:"hidden",width:132}}>
                                        <span style={{padding:"0 0 0 10px",color:K.warn,display:"flex"}}><Icon name="clock" size={13} strokeWidth={2}/>{isPhone&&<span className="kh-sopm-tlbl">{T2("Time")}</span>}</span>
                                        <input type="number" step="0.5" min="0" value={sb.tm?Math.round(sb.tm/60*10)/10:""}
                                          onChange={e=>sopEditSub(si,sbi,"tm",String(Math.round(Math.max(0,parseFloat(e.target.value)||0)*60)))}
                                          placeholder="0"
                                          style={{flex:1,minWidth:0,padding:"8px 0 8px 8px",border:"none",outline:"none",
                                            background:"transparent",fontSize:13.5,fontWeight:700,color:K.text,
                                            fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums"}}/>
                                        <span style={{padding:"0 10px 0 4px",fontSize:12,fontWeight:600,color:K.textFaint}}>min</span>
                                      </span>
                                      {isPhone&&<span className="kh-sopm-flbl">{T2("Food safety check (CCP)")} <i>· {T2("optional")}</i></span>}
                                      <span className="kh-sopm-subccp" style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:10,
                                        border:`1px solid ${sb.ccp?K.dangerBorder:K.line}`,overflow:"hidden",flex:"1 1 180px",minWidth:0}}>
                                        <span style={{display:"flex",alignItems:"center",gap:5,padding:"0 10px",
                                          fontSize:11,fontWeight:700,letterSpacing:".4px",color:sb.ccp?K.danger:K.textFaint}}>
                                          <span style={{width:7,height:7,borderRadius:"50%",background:sb.ccp?K.danger:K.lineStrong}}/>CCP
                                        </span>
                                        <input value={sb.ccp||""} onChange={e=>sopEditSub(si,sbi,"ccp",e.target.value)}
                                          list="ccp-opts-modal" placeholder={isPhone?T2("e.g. Cook till 75°C inside"):T2("Critical control")}
                                          style={{flex:1,minWidth:0,padding:"8px 10px 8px 8px",border:"none",outline:"none",
                                            background:"transparent",fontSize:13,color:K.text,fontFamily:K.fontBody}}/>
                                      </span>
                                    </div>
                                  </div>
                                  <button onClick={()=>sopRemoveSub(si,sbi)} className="kh-rip kh-sopm-subdel" onPointerDown={ripple}
                                    title={T2("Remove sub-step")}
                                    style={{width:32,height:32,borderRadius:10,flexShrink:0,border:`1px solid ${K.dangerBorder}`,
                                      background:K.dangerBg,color:K.danger,cursor:"pointer",padding:0,
                                      display:"flex",alignItems:"center",justifyContent:"center"}}>
                                    <Icon name="trash" size={14}/>
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                    {/* Offers the CCP wordings already used in this recipe and
                        still accepts a new one. */}
                    <datalist id="ccp-opts-modal">
                      {[...new Set(safeArr(sopForm.steps).flatMap(s=>[s.ccp,...safeArr(s.subs).map(x=>x.ccp)]).filter(Boolean))]
                        .map(v=><option key={v} value={v}/>)}
                    </datalist>
                  </div>
                </>);
              })()}
            </div>

            <div className="kh-sopm-foot" style={{position:"relative",zIndex:1,padding:"18px 26px 24px",borderTop:`1px solid ${K.modalLine}`,
              display:"flex",justifyContent:"flex-end",gap:12,flexWrap:"wrap"}}>
              <KButton onClick={()=>setSopModal(null)}
                style={{padding:"14px 26px",borderRadius:K.rPill,fontSize:14.5,background:K.surface,borderColor:K.modalLine}}>{T2("Cancel")}</KButton>
              <KButton variant="brand" icon={sopModal.mode==="edit"?"check":"plus"} onClick={saveSop}
                disabled={!sopForm.name.trim()}
                style={{padding:"14px 28px",borderRadius:K.rPill,fontSize:14.5}}>
                {sopModal.mode==="edit"?T2("Update recipe"):T2("Save recipe")}
              </KButton>
            </div>
          </div>
        </div>
      )}

      {/* -- CSV IMPORT MODAL -- */}
      {csvImport&&(
        // Not KModal: that one takes a title, a body and one confirm. This has
        // two alternative actions, a file picker and a parse result, so it keeps
        // its own shell - built from the same tokens so it reads as the same
        // family of dialog.
        <div onClick={()=>setCsvImport(null)} style={{position:"fixed",inset:0,zIndex:9999,background:K.modalScrim,
          display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
          <div onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true"
            style={{position:"relative",background:K.modalBg,border:`1px solid ${K.modalLine}`,borderRadius:K.modalRadius,
              boxShadow:K.shadowLift,maxWidth:620,width:"100%",maxHeight:"90vh",display:"flex",flexDirection:"column",overflow:"hidden"}}>
            <ModalWatermark/>

            <div style={{position:"relative",zIndex:1,padding:"22px 24px",borderBottom:`1px solid ${K.brandBorder}`,
              background:K.brandSoft,display:"flex",alignItems:"center",gap:16}}>
              <span style={{width:52,height:52,borderRadius:16,flexShrink:0,background:K.brand,color:"#FFFFFF",
                border:"1px solid transparent",boxShadow:"0 4px 14px rgba(28,61,43,.26)",display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="note" size={24} strokeWidth={1.8}/>
              </span>
              <span style={{minWidth:0,flex:1,paddingRight:34}}>
                <span style={{display:"block",...type.sectionHead,fontSize:23,color:K.hdrTitle}}>{T2("Import Ingredients CSV")}</span>
                <span style={{display:"block",fontSize:13.5,color:K.hdrMeta,marginTop:2}}>{T2("Update ingredients for this recipe")}</span>
              </span>
              <button onClick={()=>setCsvImport(null)} aria-label={T2("Cancel")} className="kh-modal-x kh-rip" onPointerDown={ripple}
                style={{position:"absolute",top:18,right:18,width:34,height:34,borderRadius:K.rPill,background:K.surface,
                  border:`1px solid ${K.modalLine}`,color:K.textMuted,cursor:"pointer",padding:0,
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="close" size={16} strokeWidth={2.1}/>
              </button>
            </div>

            <div style={{position:"relative",zIndex:1,padding:"20px 24px",overflowY:"auto",flex:1,minHeight:0}}>
              <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8,flexWrap:"wrap"}}>
                <span style={{fontSize:17,fontWeight:700,color:K.hdrTitle,letterSpacing:"-0.2px"}}>{csvImport.recipeName}</span>
                <span style={{display:"inline-flex",alignItems:"center",gap:6,padding:"4px 11px",borderRadius:K.rPill,
                  background:K.brandBg,border:`1px solid ${K.brandBorder}`,fontSize:12.5,fontWeight:700,color:K.brandText}}>
                  <Icon name="listCheck" size={13} strokeWidth={2}/>{csvImport.currentCount} {T2("items")}
                </span>
              </div>
              <div style={{fontSize:14.5,color:K.textBody,lineHeight:1.55}}>
                {T2("Download the current ingredients, edit in Excel or Sheets, then upload to replace all ingredients for this recipe.")}
              </div>
              <div style={{display:"inline-flex",alignItems:"center",gap:7,marginTop:10,padding:"5px 12px",borderRadius:K.rPill,
                background:K.warnBg,border:`1px solid ${K.warnBorder}`,fontSize:12.5,fontWeight:600,color:K.warn}}>
                <Icon name="users" size={13} strokeWidth={2}/>{T2("Quantities are at")} {csvImport.basePax} {T2("pax anchor")}
              </div>

              {/* Step one, and the whole row is the button — a single small link
                  inside a panel invites a miss. */}
              <button onClick={()=>csvDownloadFromRecipe(csvImport.recipe)} className="kh-btn kh-rip kh-pressrow is-sage" onPointerDown={ripple}
                style={{display:"flex",alignItems:"center",gap:16,width:"100%",textAlign:"left",marginTop:18,
                  padding:"16px 18px",borderRadius:16,background:K.sageBg,border:`1px solid ${K.sageBorder}`,
                  cursor:"pointer",fontFamily:K.fontBody,color:K.sage}}>
                <span style={{width:48,height:48,borderRadius:14,flexShrink:0,background:"#FFFFFF",color:K.sage,
                  border:`1px solid ${K.sageBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="note" size={22} strokeWidth={1.8}/>
                </span>
                <span style={{flex:1,minWidth:0}}>
                  <span style={{display:"block",fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.sageText}}>{T2("Download current CSV")}</span>
                  <span style={{display:"block",fontSize:13.5,color:K.sage,marginTop:2}}>{T2("Get the latest ingredients for this recipe")}</span>
                </span>
                {/* No trailing glyph here. The icon set has no download mark,
                    and a chevron in that position reads as a dropdown - it
                    suggested the row opens a menu rather than saving a file. */}
              </button>

              <div style={{display:"flex",alignItems:"center",gap:14,margin:"18px 0"}}>
                <span style={{flex:1,height:1,background:K.sageBorder}}/>
                <span style={{...type.label,fontSize:10.5,color:K.sageText,padding:"4px 12px",borderRadius:K.rPill,
                  background:K.sageBg,border:`1px solid ${K.sageBorder}`}}>{T2("or")}</span>
                <span style={{flex:1,height:1,background:K.sageBorder}}/>
              </div>

              {/* Dashed, because nothing has been picked yet. The native file
                  input is hidden behind its own label so the control can be
                  styled - the browser's default button cannot be. */}
              <div style={{display:"flex",alignItems:"center",gap:16,padding:"16px 18px",borderRadius:16,
                background:K.warnBg,border:`1.5px dashed ${K.warnBorder}`,flexWrap:"wrap"}}>
                <span style={{width:56,height:56,borderRadius:"50%",flexShrink:0,background:"#FFFFFF",color:K.warn,
                  border:`1px solid ${K.warnBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="box" size={24} strokeWidth={1.8}/>
                </span>
                <span style={{flex:"1 1 200px",minWidth:0}}>
                  <span style={{display:"block",fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.warn}}>{T2("Upload edited CSV")}</span>
                  <span style={{display:"block",fontSize:13.5,color:K.hdrMeta,marginTop:2}}>{T2("Choose a CSV file from your device to replace all ingredients.")}</span>
                  <span style={{display:"block",fontSize:12.5,color:K.warn,opacity:.85,marginTop:3}}>{T2("Only .csv files are supported.")}</span>
                </span>
                <span style={{display:"flex",flexDirection:"column",alignItems:"center",gap:5,flexShrink:0}}>
                  <label className="kh-btn kh-rip kh-pressrow is-warn" onPointerDown={ripple}
                    style={{display:"inline-flex",alignItems:"center",gap:9,padding:"13px 20px",borderRadius:K.rPill,
                      background:"#FFFFFF",border:`1px solid ${K.warnBorder}`,boxShadow:K.shadowCard,
                      color:K.warn,fontSize:14,fontWeight:700,cursor:"pointer",fontFamily:K.fontBody}}>
                    <Icon name="store" size={16} strokeWidth={1.9}/>{T2("Choose file")}
                    <input type="file" accept=".csv,text/csv" style={{display:"none"}} onChange={e=>{
                      const f=e.target.files?.[0]; if(!f) return;
                      const rd=new FileReader();
                      rd.onload=()=>{ const {items,warnings}=csvImportParse(rd.result); setCsvImport(p=>({...p,fileName:f.name,parsedItems:items,warnings})); };
                      rd.readAsText(f,'utf-8');
                    }}/>
                  </label>
                  <span style={{fontSize:12.5,color:csvImport.fileName?K.hdrMeta:K.textFaint,maxWidth:180,
                    overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                    {csvImport.fileName||T2("No file chosen")}
                  </span>
                </span>
              </div>

              {csvImport.parsedItems&&(
                <div style={{marginTop:16,padding:"14px 16px",borderRadius:14,background:"#FFFFFF",
                  border:`1px solid ${K.line}`}}>
                  <div style={{display:"flex",alignItems:"center",gap:8,fontSize:14,fontWeight:700,color:K.hdrTitle}}>
                    <Icon name="check" size={15} strokeWidth={2.2} style={{color:K.ok}}/>
                    {T2("Found")} {csvImport.parsedItems.length} {T2("rows")}
                    <span style={{fontWeight:500,color:K.hdrMeta}}>
                      · {csvImport.parsedItems.filter(i=>!i.isSection).length} {T2("ingredients")}
                      {" + "}{csvImport.parsedItems.filter(i=>i.isSection).length} {T2("sections")}
                    </span>
                  </div>
                  {csvImport.warnings?.length>0&&(
                    <div style={{marginTop:11,padding:"11px 13px",borderRadius:11,background:K.warnBg,
                      border:`1px solid ${K.warnBorder}`,fontSize:13,color:K.warn,lineHeight:1.5}}>
                      <div style={{display:"flex",alignItems:"center",gap:7,fontWeight:700,marginBottom:5}}>
                        <Icon name="alert" size={14} strokeWidth={2.1}/>{T2("Warnings")} ({csvImport.warnings.length})
                      </div>
                      {csvImport.warnings.map((w,i)=>(<div key={i}>· {w}</div>))}
                    </div>
                  )}
                  {/* Said plainly, because the import is destructive: the rows in
                      the file become the whole list. */}
                  <div style={{marginTop:11,fontSize:13,color:K.hdrMeta,lineHeight:1.5}}>
                    {T2("Replacing")} <b style={{color:K.hdrTitle}}>{csvImport.currentCount}</b> {T2("items with these")}
                    {" "}<b style={{color:K.hdrTitle}}>{csvImport.parsedItems.length}</b>. {T2("The current list is overwritten.")}
                  </div>
                </div>
              )}
            </div>

            <div style={{position:"relative",zIndex:1,padding:"18px 24px",borderTop:`1px solid ${K.modalLine}`,
              display:"flex",justifyContent:"flex-end",gap:12,flexWrap:"wrap"}}>
              <KButton icon="close" onClick={()=>setCsvImport(null)}
                style={{padding:"13px 24px",borderRadius:K.rPill,fontSize:14,background:K.surface,borderColor:K.modalLine}}>{T2("Cancel")}</KButton>
              <KButton variant="brand" icon="check" onClick={csvImportSave}
                disabled={!csvImport.parsedItems||csvImport.parsedItems.length===0}
                style={{padding:"13px 26px",borderRadius:K.rPill,fontSize:14}}>
                {csvImport.parsedItems&&csvImport.parsedItems.length>0
                  ? `${T2("Replace with")} ${csvImport.parsedItems.length} ${T2("items")}`
                  : T2("Upload & replace")}
              </KButton>
            </div>
          </div>
        </div>
      )}

      {/* -- MENU NOT BUILT WARNING (empty menu OR custom package unconfirmed) -- */}
      {(()=>{
        const menuIssues = [...todayEvs,...tomorrowEvs].filter(ev=>{
          if(ev.custom_menu_confirmed) return false;
          // A third-party caterer on-site means this kitchen was never going
          // to cook anything for it — "nothing to prep" is correct, not a
          // warning sign, so it shouldn't nag admin to go build a menu here.
          if(ev.external_caterer) return false;
          const pkg = (ev.menuPackage||ev.menu_package||"");
          const menuLen = Array.isArray(ev.menu) ? ev.menu.length : 0;
          return menuLen === 0 || /custom/i.test(pkg);
        });
        if(menuIssues.length===0) return null;
        return menuIssues.map(ev=>{
          const isToday = ev.date===TODAY;
          const menuLen = Array.isArray(ev.menu) ? ev.menu.length : 0;
          const pkg = (ev.menuPackage||ev.menu_package||"");
          const isCustom = /custom/i.test(pkg);
          const heading = menuLen===0 ? T2("No menu set — chef has nothing to prep") : T2("Custom menu — verify it's complete");
          const body = menuLen===0
            ? T2("Admin must build the menu in Menu Editor before any prep or cooking can start.")
            : T2("LMS marked this as a Custom menu with")+" "+menuLen+" "+T2("dish(es) — verify with admin that all dishes are correctly listed before cooking.");
          const pkgNote = (isCustom||!pkg) ? "" : " — "+T2("Package")+": "+pkg;
          return (
            <KBanner
              key={"menu-warn-"+ev.id}
              toneName="danger"
              icon="alert"
              style={{marginBottom:8,gap:9,padding:"9px 13px 9px 15px"}}
              title={
                <span style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",fontSize:13}}>
                  <span>{heading}</span>
                  <span style={{padding:"1px 8px",borderRadius:999,background:K.danger,color:"#FFFFFF",fontSize:10,fontWeight:700,whiteSpace:"nowrap"}}>
                    {isToday?T2("Today"):T2("Tomorrow")}
                  </span>
                </span>
              }
              sub={
                <>
                  <span style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap",marginTop:4}}>
                    {[{i:"plate",t:ev.guest||T2("Function"),b:true},
                      {i:"building",t:ev.venue||""},
                      {i:"calendar",t:ev.date?new Date(ev.date+"T00:00").toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"}):""},
                      {i:"clock",t:ev.time?time12(ev.time):"TBD"},
                      {i:"users",t:`${ev.pax} ${T2("pax")}`},
                      ...(pkgNote?[{i:"box",t:pkg}]:[])
                    ].filter(c=>c.t).map((c,ci)=>(
                      <span key={ci} style={{display:"inline-flex",alignItems:"center",gap:5,padding:"2px 8px",borderRadius:999,
                        background:"#FFFFFF",border:`1px solid ${K.dangerBorder}`,fontSize:11,
                        fontWeight:c.b?700:500,color:K.hdrTitle,whiteSpace:"nowrap"}}>
                        <Icon name={c.i} size={11} strokeWidth={1.9}/>{c.t}
                      </span>
                    ))}
                  </span>
                  <span style={{display:"block",marginTop:5,fontSize:11.5,color:K.textBody}}>{body}</span>
                </>
              }
              right={
              currentUser&&currentUser.role==='admin'&&(
                <KButton variant="danger" size="sm" icon="check" onClick={function(){
                  // In-app dialog rather than window.confirm — and the result is
                  // reported too, which the browser confirm never did: a failed
                  // Supabase write used to be a silent alert behind the banner.
                  setResetModal({
                    tone:"warn", icon:"alert",
                    title:`${T2("Mark menu as built for")} "${ev.guest||T2("function")}"?`,
                    body:T2("This clears the warning banner. Only do this after confirming all dishes are correctly set in Menu Editor."),
                    confirmLabel:T2("Mark as built"),
                    onConfirm:function(){
                      setResetModal(null);
                      import('../lib/supabase.js').then(function(mod){
                        if(!mod.supabase){
                          setResetModal({tone:"danger",icon:"alert",title:T2("Not connected"),
                            body:T2("No database connection — try again once you are back online."),
                            confirmLabel:T2("Close")});
                          return;
                        }
                        mod.supabase.from('events').update({custom_menu_confirmed:true}).eq('id',ev.id).then(function(r){
                          if(r.error){
                            console.error(r.error);
                            setResetModal({tone:"danger",icon:"alert",title:T2("Could not save"),
                              body:String(r.error.message||r.error),confirmLabel:T2("Close")});
                          }else{
                            setResetModal({tone:"ok",icon:"check",title:T2("Menu marked as built"),
                              body:`${ev.guest||T2("Function")} — ${T2("the warning banner will clear on the next sync.")}`,
                              confirmLabel:T2("Done")});
                          }
                        });
                      });
                    },
                  });
                }}>{T2("Menu built")}</KButton>
              )}
            />
          );
        });
      })()}
      {/* Reset current - one element, placed by screen size: beside the tabs
          on a tablet/desktop, on the header row (portalled) on a phone. */}
      {isPhone&&hdrSlot&&createPortal((<>
        {!(tab==="sops"&&(sopCat||sopRecipe))&&(
          <div className="kh-mbar-title" style={{flex:"1 1 auto",minWidth:0,display:"flex",alignItems:"center",gap:10}}>
            <span className="ash-mbar-badge" aria-hidden="true" style={{ width: 38, height: 38, borderRadius: 12, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: K.hdrBadge, color: K.hdrBadgeIcon, boxShadow: "0 4px 12px rgba(28,61,43,.26), inset 0 1px 0 rgba(255,255,255,.12)" }}>
              <Icon name="chefHat" size={19} strokeWidth={1.7}/>
            </span>
            <div style={{minWidth:0}}>
              <div style={{...type.pageTitle,fontSize:21,lineHeight:1.1,color:K.hdrTitle,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{T2("Kitchen Hub")}</div>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 5, maxWidth: "100%", boxSizing: "border-box", marginTop: 4, padding: "2px 9px 2px 7px", borderRadius: 999, background: K.brandBg, border: "1px solid " + K.brandBorder, color: K.brandText, fontFamily: K.fontBody, fontSize: 11, fontWeight: 600, lineHeight: "16px" }}>
                <span style={{display:"flex",flexShrink:0}}><Icon name="calendar" size={12} strokeWidth={2}/></span>
                <span style={{minWidth:0,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{new Date(localDateStr(new Date())+"T00:00").toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"})}</span>
              </div>
            </div>
          </div>
        )}
        {resetBtn&&<span className="kh-mbar-reset" style={{marginLeft:"auto",flexShrink:0,display:"flex",order:9}}>{resetBtn}</span>}
      </>), hdrSlot)}
      <KTabs
        className="kh-hubtabs"
        items={TABS_FILTERED}
        value={tab}
        onChange={v=>setTab(s=>{if(s!==v&&(v==="d1"||s==="d1")){setD1View("all");setD1FnFilter("combined");}return v;})}
        right={isPhone?null:resetBtn}
      />

      {/* Everything below the tab strip is the only thing that scrolls.
          No mask/filter on this box: either would make it the containing block
          for the position:fixed modals nested inside it and trap them.
          The radius matters — cards scrolling out at the top edge are clipped by
          this box, and a square clip reads as a hard white bar across the page.
          Radius alone is safe; unlike mask/filter it traps nothing. */}
      <div className="kh-hubscroll" style={{flex:1,minHeight:0,overflow:"auto",scrollBehavior:"smooth",borderRadius:K.rXl}}>

      {/* --- EVENT DAY — only cooking/dispatch for today's functions --- */}
      {tab==="today"&&(
        hasTodayEvs?(
          <EventDayTab
            events={events}
            kitchenTracking={kitchenTracking}
            setKitchenTracking={setKitchenTracking}
            lang={lang}
            currentUser={currentUser}
            sectionFilter={sectionFilter}
            allowedCatIds={allowedCatIds}
            transportQueue={transportQueue}
            setTransportQueue={setTransportQueue}
            dishSignoff={dishSignoff}
            setDishSignoff={setDishSignoff}
            openCam={openCam}
            capturePhoto={capturePhoto}
            stopCam={stopCam}
            camOn={camOn}
            camRef={camRef}
            capRef={capRef}
            camStreamRef={camStreamRef}
            evPlanRows={evPlanRows}
            tick={tick}
            setTab={setTab}
            onBeforeDishDone={openUsageModal}
          />
        ):(
          <div style={{background:K.surface,border:`1px solid ${K.line}`,borderRadius:K.rLg,boxShadow:K.shadowCard,textAlign:"center",padding:"56px 20px"}}>
            <div style={{width:56,height:56,borderRadius:K.rLg,background:K.accentSoft,color:K.accent,display:"flex",alignItems:"center",justifyContent:"center",margin:"0 auto 16px"}}>
              <span style={{fontSize:26}}>🍽️</span>
            </div>
            <div style={{fontSize:17,fontWeight:700,color:K.text,marginBottom:8}}>{T2("No event today")}</div>
            <div style={{fontSize:13,color:K.textMuted,marginBottom:20,lineHeight:1.6}}>{T2("Event day cooking tasks will appear here when there's a function scheduled for today.")}</div>
            {tomorrowEvs.length>0&&(
              <div style={{display:"inline-flex",alignItems:"center",gap:8,padding:"10px 16px",borderRadius:K.rMd,background:K.infoBg,border:`1px solid ${K.infoBorder}`,fontSize:12.5,color:K.info,fontWeight:600}}>
                <span>📅</span>
                <span>{T2("Next up")}: {tomorrowLabel} — {tomorrowEvs.map(e=>`${e.guest||"Function"} (${e.pax} pax)`).join(", ")}</span>
              </div>
            )}
            <div style={{marginTop:18,display:"flex",justifyContent:"center"}}>
              <KButton variant="accent" icon="clipboard" onClick={()=>setTab("d1")}>{T2("Go to Prep day")}</KButton>
            </div>
          </div>
        )
      )}
      {tab==="d1"&&(()=>{
        // D-1 logic: prep only for TOMORROW's events
        const d1Evs = tomorrowEvs;
        const d1Label = tomorrowLabel;
        const isCombined = d1FnFilter==="combined";
        const filteredEvs = isCombined ? d1Evs : d1Evs.filter(e=>e.id===d1FnFilter);
        const activeEv = !isCombined ? d1Evs.find(e=>e.id===d1FnFilter) : null;

        // ── Section-level "Collect from store" (D-1, scope: combined vs per-function) ──
        function ssReadD1(catId) {
          const _TOM = _freshTomorrow();
          const sK = "__sec_" + catId;
          if (isCombined) return kt["__combined_"+_TOM]?.[sK] || {};
          return activeEv ? (kt[activeEv.id]?.[sK] || {}) : {};
        }
        function ssWriteD1(catId, upd) {
          const _TOM = _freshTomorrow();
          const sK = "__sec_" + catId;
          setKitchenTracking(p => {
            const o = p && typeof p === "object" ? { ...p } : {};
            const scope = isCombined ? ("__combined_"+_TOM) : (activeEv ? activeEv.id : null);
            if (!scope) return o;
            // Same fix as EventDayTab's ssWrite: merge items_done against the
            // LATEST state rather than replacing it with a render-time snapshot,
            // or a second tick moments later undoes the first.
            o[scope] = { ...(o[scope] || {}), [sK]: mergeDishState(o[scope]?.[sK], upd) };
            return o;
          });
        }
        function aggSecIngredientsD1(dishes) {
          const bucket = {}; let totalKg = 0;
          // Unit families for merging kg↔gm and L↔ml on the same ingredient,
          // via the shared unitFamily/unitToBase (case/synonym-normalizing —
          // hand-entered recipes mix "ml"/"ML"/"gm"/"GMS"/"gms" for the same
          // unit, which an exact-case lookup here used to treat as different
          // ingredients entirely, e.g. "Milk" splitting into two rows).
          dishes.forEach(dish => {
            if (dish.eventDayOnly) return;
            // Base-gravy pseudo-dishes already carry the correctly-summed
            // demand (across every function sharing them) as totalKg —
            // re-deriving from a single fEvId here would undo that and go
            // back to one function's worth. See getScaledIngredients's
            // overrideKg path.
            const {ing, effKg} = dish.isBaseGravy
              ? getScaledIngredients(dish.name, dish.fEvId, { overrideKg: dish.totalKg })
              : getScaledIngredients(dish.name, dish.fEvId, { overrideKg: sumEffKgAcrossFns(dish.name, dish.fns), overridePax: sumAdjPaxAcrossFns(dish.fns) });
            if (effKg) totalKg += effKg;
            if (!ing) return;
            ing.filter(i => i.q > 0).forEach(i => {
              const fam = unitFamily(i.u);
              // Bucket key is name|family so kg + gm collapse to one row, ml + L collapse, pcs stays separate
              const k = (i.n || "").toLowerCase().trim() + "|" + fam;
              if (!bucket[k]) bucket[k] = { n: i.n, h: i.h || "", fam: fam, _base: 0, u: i.u, q: 0 };
              else if (!bucket[k].h && i.h) bucket[k].h = i.h;
              bucket[k]._base += unitToBase(i.q, i.u);
            });
          });
          // Emit each bucket in the smartest unit for its magnitude
          Object.values(bucket).forEach(b => {
            if (b.fam === 'w') {
              if (b._base >= 1000) { b.q = b._base / 1000; b.u = 'kg'; }
              else                 { b.q = b._base;        b.u = 'gm'; }
            } else if (b.fam === 'v') {
              if (b._base >= 1000) { b.q = b._base / 1000; b.u = 'L'; }
              else                 { b.q = b._base;        b.u = 'ml'; }
            } else {
              b.q = b._base; // pcs and other non-convertible units — no change
            }
          });
          return { items: Object.values(bucket).sort((a,b) => (a.n || "").localeCompare(b.n || "")), totalKg };
        }
        function renderSecStoreCardD1(catId, itemsList, secName, large) {
          const secStore = ssReadD1(catId);
          const ssStarted = !!secStore.start, ssDone = !!secStore.end;
          const ssEl = ssStarted && !ssDone ? Math.floor((Date.now() - secStore.start) / 1000) : 0;
          const ssOverdue = ssStarted && !ssDone && ssEl >= 1800;
          const agg = aggSecIngredientsD1(itemsList);
          const yieldLbl = agg.totalKg > 0 ? `${T2("target")} ${agg.totalKg.toFixed(1).replace(/\.0$/,"")} kg` : `${itemsList.length} ${T2("dishes")}`;
          return (
            // Phone look (kh-ssc* in theme.js): a plain card like Event Day's
            // collect card, app icons instead of emoji, action full width.
            <div className={"kh-ssc"+(ssDone?" is-done":ssStarted?" is-run":"")} style={{ padding: large?14:10, marginBottom: 10, borderRadius: 10, border: `2px solid ${ssDone?C.greenBorder:ssStarted?C.amberBorder:C.gold+"60"}`, background: ssDone?C.greenBg:ssStarted?C.amberBg:C.bg }}>
              <div className="kh-ssc-head" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <div className="kh-ssc-ico" style={{ width: large?36:30, height: large?36:30, borderRadius: 8, background: ssDone?C.green:ssStarted?C.amber:C.gold, display: "flex", alignItems: "center", justifyContent: "center", fontSize: large?16:14, fontWeight: 700, color: "#fff", flexShrink: 0 }}>{isPhone ? <Icon name={ssDone?"check":ssStarted?"clock":"store"} size={18} strokeWidth={1.9}/> : (ssDone?"✓":"🏪")}</div>
                <div className="kh-ssc-txt" style={{ flex: 1, minWidth: 0 }}>
                  <div className="kh-ssc-t" style={{ fontSize: large?16:13, fontWeight: 700, color: ssDone?C.green:ssStarted?C.amber:C.text }}>{T2("Collect from store")} — {T2(secName)}</div>
                  <div className="kh-ssc-m" style={{ fontSize: large?13:11, color: C.muted }}>{T2("One lot for all")} {itemsList.length} {T2("dishes")} · 30m</div>
                </div>
                {!ssStarted && !ssDone && <button className="kh-ssc-go" onClick={()=>ssWriteD1(catId, { start: Date.now() })} style={{padding:large?"12px 18px":"10px 14px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:large?14:12,fontWeight:700,cursor:"pointer",minHeight:large?46:40,flexShrink:0}}>{isPhone ? <>{T2("Go Collect")}<Icon name="chevronR" size={15} strokeWidth={2.4}/></> : <>▶️ {T2("Go Collect")}</>}</button>}
                {/* Same rule as Event Day: Done closes the run and ticks every
                    row, so the list never reads 0% after it is finished. */}
                {ssStarted && !ssDone && <button className="kh-ssc-done" onClick={()=>ssWriteD1(catId, { end: Date.now(), items_done: markAllCollected(agg.items) })} style={{padding:large?"12px 18px":"10px 14px",borderRadius:10,background:C.green,color:"#fff",border:"none",fontSize:large?14:12,fontWeight:700,cursor:"pointer",minHeight:large?46:40,flexShrink:0}}>{isPhone ? <><Icon name="tick" size={15} strokeWidth={2.6}/>{T2("Done")}</> : <>✓ {T2("Done")}</>}</button>}
              </div>
              {ssStarted && !ssDone && (
                <div className="kh-ssc-timer" style={{ marginTop: 8 }}>
                  <div style={{ height: 6, background: C.border, borderRadius: 3, overflow: "hidden" }}><div style={{ height: "100%", width: Math.min(100, Math.round(ssEl/1800*100)) + "%", background: ssOverdue?C.red:C.amber, borderRadius: 3, transition: "width 1s" }}/></div>
                  <div style={{ fontSize: 11, color: ssOverdue?C.red:C.amber, fontWeight: 700, marginTop: 3 }}>⏱ {Math.floor(ssEl/60)}m {ssEl%60}s / 30m{ssOverdue?` — ${T2("Overdue")}`:""}</div>
                </div>
              )}
              {agg.items.length > 0 && (() => {
                const itemsDone = secStore.items_done || {};
                // Key by (name, family) so kg↔gm flips don't lose collected
                // state. Shared with Event Day and with markAllCollected.
                const itemKey = storeItemKey;
                const collected = agg.items.filter(i => itemsDone[itemKey(i)]).length;
                const total = agg.items.length;
                const pct = total > 0 ? Math.round(collected / total * 100) : 0;
                // Send only the key that changed — rebuilding the whole map from
                // a render-time snapshot is what let one tick overwrite another.
                const toggle = (i) => {
                  const k = itemKey(i);
                  const cur = ssReadD1(catId).items_done || {};
                  ssWriteD1(catId, { items_done: { [k]: !cur[k] } });
                };
                // V74 — collapsible + searchable + categorized
                const listOpen = !!d1SecIngrOpen[catId];
                const searchQ  = (d1SecSearch[catId] || '').toLowerCase().trim();
                const sortMode = d1SecSort[catId] || 'qty';
                const filtered = searchQ ? agg.items.filter(i => (i.n || '').toLowerCase().includes(searchQ) || (i.h || '').toLowerCase().includes(searchQ)) : agg.items;
                const byCat = {};
                filtered.forEach(i => { const c = categorizeIngredient(i.n); (byCat[c] = byCat[c] || []).push(i); });
                Object.keys(byCat).forEach(c => {
                  byCat[c].sort((a, b) => sortMode === 'qty' ? (b._base || 0) - (a._base || 0) : (a.n || '').localeCompare(b.n || ''));
                });
                const orderedCats = INGR_CATEGORY_ORDER.filter(c => byCat[c] && byCat[c].length > 0);
                return (
                  <div className="kh-ssc-list" style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.borderLight}` }}>
                    {/* Collapse toggle strip */}
                    <div className="kh-ssc-strip" onClick={() => setD1SecIngrOpen(p => ({ ...p, [catId]: !listOpen }))}
                         style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8, cursor: "pointer" }}>
                      <span className="kh-ssc-sico" style={{ fontSize: 14 }}>{isPhone ? <Icon name="listCheck" size={16} strokeWidth={2}/> : (ssDone?"📊":"🧺")}</span>
                      <div style={{ fontSize: large?13:12, fontWeight: 700, color: ssDone?C.green:C.gold, whiteSpace: "nowrap" }}>
                        {collected} / {total} {T2("collected")}
                      </div>
                      <div style={{ flex: 1, height: 5, background: C.border, borderRadius: 3, overflow: "hidden" }}>
                        <div style={{ height: "100%", width: pct + "%", background: pct === 100 ? C.green : C.gold, borderRadius: 3, transition: "width .3s" }}/>
                      </div>
                      <div style={{ fontSize: 10, color: C.muted, textTransform: "uppercase", letterSpacing: .5, whiteSpace: "nowrap" }}>{yieldLbl}</div>
                      <span style={{ fontSize: 12, color: C.muted, transition: "transform .15s", transform: listOpen && !isPhone ? "rotate(180deg)" : "rotate(0deg)", display: "inline-block" }}>{isPhone ? <Icon name="chevronR" size={15}/> : "▾"}</span>
                    </div>
                    {/* Phone: the list opens in a bottom sheet (KSheet); elsewhere
                        KSheet returns it inline, as before. Closing runs the same
                        toggle as the strip above. */}
                    {listOpen && (
                      <KSheet phone={isPhone} onClose={() => setD1SecIngrOpen(p => ({ ...p, [catId]: !listOpen }))} closeLabel={T2("Close")}
                        media={<Icon name={ssDone?"check":"store"} size={20} strokeWidth={1.9}/>}
                        title={`${T2("Collect from store")} — ${T2(secName)}`}
                        sub={`${collected} / ${total} ${T2("collected")} · ${yieldLbl}`}>
                      <div className="kh-sslist" style={isPhone ? { padding: "14px 16px 20px" } : { marginTop: 10 }}>
                        {isPhone ? (
                          // Phone sheet layout: same search, same two sort modes,
                          // same toggle per ingredient - laid out as category cards
                          // with a real checkbox, like Event Day's collect list.
                          <>
                            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                              <div style={{ flex: 1, minWidth: 0 }}><KProgress pct={pct} toneName={pct === 100 ? "ok" : pct > 0 ? "warn" : "idle"} h={6}/></div>
                              <span style={{ fontSize: 12.5, fontWeight: 700, color: pct === 100 ? K.ok : K.hdrMeta, fontVariantNumeric: "tabular-nums", minWidth: 34, textAlign: "right" }}>{pct}%</span>
                            </div>
                            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14 }}>
                              <label className="kh-ssearch" style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, padding: "0 12px", height: 42,
                                borderRadius: 12, background: K.surface, border: `1px solid ${K.line}`, boxSizing: "border-box", cursor: "text" }}>
                                <Icon name="search" size={15} color={K.textFaint}/>
                                <input placeholder={T2("Search ingredient…")} value={d1SecSearch[catId] || ''}
                                       onChange={e => setD1SecSearch(p => ({ ...p, [catId]: e.target.value }))}
                                       style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", fontSize: 16, color: K.text, padding: 0, boxShadow: "none" }} />
                              </label>
                              <div role="group" aria-label={T2("Sort")} style={{ display: "flex", flexShrink: 0, padding: 3, gap: 2, borderRadius: 12, background: K.segChipBg, border: `1px solid ${K.line}` }}>
                                {[["qty", T2("Qty") + " ↓", T2("Qty (high → low)")], ["name", "A–Z", T2("Name (A → Z)")]].map(([v, l, full]) => (
                                  <button key={v} type="button" aria-pressed={sortMode === v} title={full} aria-label={full}
                                    onClick={() => setD1SecSort(p => ({ ...p, [catId]: v }))}
                                    style={{ height: 34, padding: "0 12px", borderRadius: 9, border: "none", cursor: "pointer", whiteSpace: "nowrap",
                                      background: sortMode === v ? K.surface : "transparent", boxShadow: sortMode === v ? K.shadowCard : "none",
                                      color: sortMode === v ? K.hdrTitle : K.textMuted, fontSize: 13, fontWeight: sortMode === v ? 700 : 500 }}>{l}</button>
                                ))}
                              </div>
                            </div>
                            {orderedCats.length === 0 ? (
                              <div style={{ textAlign: "center", padding: "28px 16px", color: K.textMuted, fontSize: 13.5 }}>{T2("No matches")}</div>
                            ) : orderedCats.map(cat => {
                              const cm = catMeta(cat);
                              const ct = tone(cm.toneName);
                              const catItems = byCat[cat];
                              const catDone = catItems.filter(it => itemsDone[itemKey(it)]).length;
                              const catAll = catDone === catItems.length;
                              return (
                                <div key={cat} style={{ marginBottom: 12, border: `1px solid ${catAll ? K.okBorder : K.line}`, borderRadius: 14, overflow: "hidden", background: K.surface, boxShadow: K.shadowCard }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", background: catAll ? K.okBg : ct.bg, borderBottom: `1px solid ${K.lineSoft}` }}>
                                    <span aria-hidden="true" style={{ fontSize: 15, lineHeight: 1 }}>{cm.emoji}</span>
                                    <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, color: catAll ? K.ok : ct.fg }}>{T2(cat)}</span>
                                    <span style={{ fontSize: 12, fontWeight: 700, color: catAll ? K.ok : K.hdrMeta, fontVariantNumeric: "tabular-nums" }}>{catDone}/{catItems.length}</span>
                                  </div>
                                  {catItems.map((i, ii) => {
                                    const done = !!itemsDone[itemKey(i)];
                                    return (
                                      <button key={ii} type="button" className="kh-ssrow2" onClick={() => toggle(i)}
                                        role="checkbox" aria-checked={done} aria-label={`${i.n} — ${fmtQty(i)}`}
                                        style={{ display: "grid", gridTemplateColumns: "28px minmax(0,1fr) auto 22px", alignItems: "center", gap: 10,
                                          width: "100%", boxSizing: "border-box", padding: "11px 14px", margin: 0, border: "none",
                                          borderTop: ii ? `1px solid ${K.lineSoft}` : "none", background: done ? K.okBg : K.surface,
                                          textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}>
                                        <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1, textAlign: "center" }}>{ingredientEmoji(i.n, cat)}</span>
                                        <span style={{ minWidth: 0 }}>
                                          <span style={{ display: "block", fontSize: 14, fontWeight: 500, lineHeight: 1.3, color: done ? K.ok : K.text, textDecoration: done ? "line-through" : "none" }}>{i.n}</span>
                                          {i.h && <span style={{ display: "block", fontSize: 12, lineHeight: 1.35, color: K.textMuted, marginTop: 1 }}>{i.h}</span>}
                                        </span>
                                        <span style={{ fontSize: 14, fontWeight: 700, color: done ? K.ok : K.text, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{fmtQty(i)}</span>
                                        <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: 7, boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center",
                                          border: `1.5px solid ${done ? K.ok : K.lineStrong}`, background: done ? K.ok : K.surface, color: "#fff" }}>
                                          {done && <Icon name="tick" size={14} strokeWidth={3}/>}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              );
                            })}
                          </>
                        ) : (<>
                        {/* Search + sort */}
                        <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8 }}>
                          <div style={{ flex: 1, position: "relative" }}>
                            <input placeholder={T2("Search ingredient…")} value={d1SecSearch[catId] || ''}
                                   onChange={e => setD1SecSearch(p => ({ ...p, [catId]: e.target.value }))}
                                   style={{ width: "100%", padding: "6px 10px 6px 28px", borderRadius: 6, border: `1px solid ${C.border}`, background: C.surface, fontSize: 12, color: C.text, boxSizing: "border-box" }} />
                            <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: C.muted }}>🔍</span>
                          </div>
                          <select value={sortMode} onChange={e => setD1SecSort(p => ({ ...p, [catId]: e.target.value }))}
                                  style={{ padding: "6px 8px", borderRadius: 6, border: `1px solid ${C.border}`, background: C.surface, fontSize: 12, color: C.text, cursor: "pointer" }}>
                            <option value="qty">{T2("Qty (high → low)")}</option>
                            <option value="name">{T2("Name (A → Z)")}</option>
                          </select>
                        </div>
                        {/* Grouped list */}
                        {orderedCats.length === 0 ? (
                          <div style={{ textAlign: "center", padding: 16, color: C.muted, fontSize: 12, fontStyle: "italic" }}>{T2("No matches")}</div>
                        ) : orderedCats.map(cat => (
                          <div key={cat} style={{ marginBottom: 8 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 2px 4px", borderBottom: `1px solid ${C.border}`, marginBottom: 4 }}>
                              <span style={{ fontSize: 10, fontWeight: 700, color: C.muted, textTransform: "uppercase", letterSpacing: .5 }}>{T2(cat)}</span>
                              <span style={{ fontSize: 10, color: C.faint, fontWeight: 500 }}>{byCat[cat].length}</span>
                            </div>
                            <div className="kh-ssgrid" style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${large?200:160}px, 1fr))`, gap: 2 }}>
                              {byCat[cat].map((i, ii) => {
                                const done = !!itemsDone[itemKey(i)];
                                return (
                                  <div key={ii} className="kh-ssrow" onClick={() => toggle(i)} style={{
                                    display: "flex", justifyContent: "space-between", alignItems: "center",
                                    padding: "6px 10px", borderRadius: 6, cursor: "pointer",
                                    background: done ? C.greenBg : "transparent",
                                    transition: "background .15s"
                                  }}>
                                    <div style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                                      <div style={{ fontSize: large?13:12, color: done ? C.green : C.text, textDecoration: done ? "line-through" : "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.n}</div>
                                      {i.h && <div style={{ fontSize: large?11:10, color: done ? C.faint : C.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.h}</div>}
                                    </div>
                                    <div style={{ fontSize: large?13:12, fontWeight: 700, color: done ? C.green : C.text, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 4, marginLeft: 6 }}>
                                      {done && <span style={{ color: C.green }}>✓</span>}
                                      {fmtQty(i)}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                        </>)}
                      </div>
                      </KSheet>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        }

        // Build dishes — filtered by selected function or combined
        const byDishD1={};
        filteredEvs.forEach(ev=>{
          const sp=ev.special||"";
          const isSpecial=/no onion|no garlic|jain|no egg|no root|nut.free|halal|kosher|lactose|gluten/i.test(sp);
          menuArr(ev).forEach((name,idx)=>{
            if(isExcludedFromKitchenTracking(name, ev)) return;
            if(allowedCatIds && !allowedCatIds.includes(getCatIdForDish(name))) return;
            if(!byDishD1[name])byDishD1[name]={sec:getSectionForDish(name),catId:getCatIdForDish(name),totalPax:0,fns:[],fEvId:ev.id,fIdx:idx,specials:[]};
            byDishD1[name].totalPax+=ev.pax||0;
            byDishD1[name].fns.push({evId:ev.id,g:ev.guest,v:ev.venue,p:ev.pax,idx,special:sp,isSpecial});
            if(isSpecial)byDishD1[name].specials.push({guest:ev.guest,pax:ev.pax,instruction:sp});
          });
        });
        // TEMP: d1-based filtering disabled — all dishes flow through, all SOP steps shown regardless of day tagging.
        // Always group by SOP category
        const bySecD1={};
        Object.entries(byDishD1).forEach(([n,info])=>{
          const groupKey = info.catId || 'maincourse';
          if(!bySecD1[groupKey])bySecD1[groupKey]=[];
          bySecD1[groupKey].push({name:n,...info});
        });
        // 9C — Demand-driven bg injection: scan dishes for type='bg' rows,
        // sum kg per bg recipe, inject each summed bg as ONE pseudo-dish with totalKg.
        // fIdx is shared across every catId's pass below, not reset per category —
        // see the matching fix/comment in EventDayTab.jsx for why a per-category
        // reset let two unrelated base gravies in different sections collide on
        // the same (fEvId, fIdx) tracking key and bleed each other's progress.
        let fIdxD1 = 9000;
        Object.keys(bySecD1).forEach(catId=>{
          const secDishes = bySecD1[catId];
          if (!secDishes || secDishes.length === 0) return;
          // {bgName: {totalKg, unit, refFns:Set<{evId,fn}>}}
          const bgDemand = {};
          secDishes.forEach(d=>{
            const rec = findRecipeForDish(d.name);
            if (!rec?.ingredients?.items?.length) return;
            const baseKg = rec.ingredients.base_yield?.kg || null;
            // V92 — when 2+ functions share this dish on the same prep day,
            // d.fEvId only ever points at the FIRST one encountered while
            // building byDishD1 above; computing demand off that single event
            // silently dropped every other function's contribution (Combined
            // could show LESS gravy than one of its own component functions).
            // d.fns already lists every contributing function — sum each
            // one's own demand instead of reading just the anchor event's.
            const contributingFns = (d.fns && d.fns.length > 0) ? d.fns : [{ evId: d.fEvId }];
            contributingFns.forEach(fn=>{
              const ev = evById[fn.evId];
              const mult = Number(ev?.yield_multiplier) || 1.0;
              const evPax = Number(ev?.pax ?? fn.p) || 0;
              let bgs = [];
              if (baseKg) {
                const planRow = evPlanRows?.[fn.evId]?.[d.name] || null;
                const rawPlanned = planRow?.target_yield_kg;
                const planned = (rawPlanned===null || rawPlanned===undefined) ? null : Number(rawPlanned);
                const defaultYield = evPax > 0 ? (baseKg * evPax / (rec.ingredients.base_pax||300)) : baseKg;
                const effKg = (planned!=null ? planned : defaultYield) * mult;
                const sectionYieldsPlan = planRow?.section_yields || null;
                let sectionFactors = null;
                if (sectionYieldsPlan) {
                  const recSections = (rec.ingredients.items||[]).filter(i=>i.isSection && i.yield?.kg>0);
                  const acc = {};
                  recSections.forEach(sec=>{
                    const planKg = Number(sectionYieldsPlan[sec.name]);
                    if(planKg>0 && sec.yield.kg>0) acc[sec.name] = (planKg * mult) / sec.yield.kg;
                  });
                  if (Object.keys(acc).length>0) sectionFactors = acc;
                }
                bgs = getBgDemandForYield(d.name, effKg, sectionFactors);
              } else {
                const adjPax = Math.round(evPax * mult);
                bgs = getBgDemandForDish(d.name, adjPax || evPax);
              }
              bgs.forEach(b=>{
                if (!b.bgName || b.qty <= 0) return;
                const key = b.bgName;
                if (!bgDemand[key]) bgDemand[key] = { totalKg: 0, unit: b.unit || 'kg', fns: [] };
                // V72: unit-aware conversion. kg/L → 1:1 (density assumption for chef
                // signal); gm → /1000; ml → /1000. Non-mass/volume units (pcs, slice,
                // tsp, tbsp, Bot, tin, bunch, dozen) are skipped from totalKg with
                // a one-time console warning per key.
                const bu = String(b.unit || 'kg').toLowerCase();
                const bq = Number(b.qty) || 0;
                let deltaKg = 0;
                if (bu === 'kg' || bu === 'l')       deltaKg = bq;
                else if (bu === 'gm' || bu === 'ml') deltaKg = bq / 1000;
                else {
                  if (!bgDemand[key]._warned) {
                    console.warn(`[bg-demand] BG '${key}' uses non-mass/volume unit '${b.unit}' — skipped from totalKg`);
                    bgDemand[key]._warned = true;
                  }
                }
                bgDemand[key].totalKg += deltaKg;
                if (!bgDemand[key].fns.some(x=>x.evId===fn.evId)) bgDemand[key].fns.push(fn);
              });
            });
          });
          const bgEntries = [];
          const anchor = secDishes[0];
          Object.keys(bgDemand).forEach(bgName=>{
            const dem = bgDemand[bgName];
            if (dem.totalKg <= 0) return;
            const bgRec = findRecipeForDish(bgName);
            if (!bgRec || !bgRec.bg) { console.warn('[bg-inject] not a bg recipe:', bgName); return; }
            bgEntries.push({
              name: bgName,
              sec: anchor.sec,
              catId,
              totalPax: 0,
              totalKg: dem.totalKg,
              fns: dem.fns.length > 0 ? dem.fns : (anchor.fns || []),
              fEvId: anchor.fEvId,
              fIdx: fIdxD1++,
              specials: [],
              isBaseGravy: true,
            });
          });
          if (bgEntries.length > 0) {
            bySecD1[catId] = [...bgEntries, ...secDishes];
          }
        });
        const allSecs = Object.keys(bySecD1).sort();

        const totalD1Done = Object.values(byDishD1).filter(d=>ds(d.fEvId,d.fIdx,d.name,d.fns).mesaDone).length;
        const totalD1 = Object.keys(byDishD1).length;
        const totalD1Pax = filteredEvs.reduce((s,e)=>s+(+e.pax||0),0);
        const combinedPax = d1Evs.reduce((s,e)=>s+(+e.pax||0),0);
        // Same element in both spots - only where it is placed differs:
        // phone puts the summary strip first, wider screens keep it below
        // the function selector.
        const prepStats = (()=>{
              const pct=totalD1>0?Math.round(totalD1Done/totalD1*100):0;
              return(
                <div className="kh-stats kh-stats-strip" style={{marginBottom:14}}>
                  <KStat large={isSectionUser} icon="check"    toneName="ok"   value={totalD1Done}            label={T2("Prepped")} />
                  <KStat large={isSectionUser} icon="clock"    toneName="warn" value={Math.max(0,totalD1-totalD1Done)} label={T2("Pending")} />
                  <KStat large={isSectionUser} icon="utensils" toneName="idle" value={totalD1}                label={T2("Dishes")} />
                  <KStat large={isSectionUser} icon="users"    toneName="teal" value={(totalD1Pax||0).toLocaleString()} label={T2("Pax")} />
                  <KStat large={isSectionUser} icon="chart"    toneName={pct===100?"ok":pct>0?"warn":"idle"} value={pct+"%"} label={T2("Progress")} />
                </div>
              );
            })();

        // Same "Overall Progress" gauge Event Day puts in its "Kitchen
        // Stations" panel header — one combined number for the whole list,
        // not just each row's own %.
        const d1OverallPct = totalD1>0?Math.round(totalD1Done/totalD1*100):0;
        const prepOverallProgress = (
          <div className="kh-ovprog" style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 250 }}>
            <span style={{ ...type.label, fontSize: 11, color: K.hdrMeta, whiteSpace: "nowrap" }}>{T2("Overall Progress")}</span>
            <div className="kh-ovprog-bar" style={{ width: 150 }}>
              <KProgress pct={d1OverallPct} toneName={d1OverallPct === 100 ? "ok" : d1OverallPct > 0 ? "warn" : "idle"} h={9} />
            </div>
            <span style={{ fontSize: 18, fontWeight: 700, color: d1OverallPct === 100 ? K.ok : K.hdrTitle, minWidth: 46,
              textAlign: "right", fontVariantNumeric: "tabular-nums", letterSpacing: -.3 }}>{d1OverallPct}%</span>
          </div>
        );

        return(
          <div>
            {isPhone&&prepStats}
            {/* Function selector — the same segmented strip Event Day uses: an
                ivory tray, a deep-green underline on the selected segment, and
                the fill-up animation on click. */}
            {d1Evs.length>1&&(()=>{
              const fillUp = (e) => {
                const el = e.currentTarget;
                const s = document.createElement("span");
                s.className = "kh-fillup";
                el.appendChild(s);
                s.addEventListener("animationend", () => s.remove());
              };
              // Same fix as RecipeCard above: called as a plain function, not
              // <Seg/> as a JSX element type — this whole component re-renders
              // every second (the global tick), and an inline-defined
              // component used as a JSX element gets a fresh type each render,
              // forcing React to unmount/remount it every tick.
              function Seg({ segKey, sel, icon, title, meta, first, warn, externalCaterer }){ return (
                <button key={segKey} className={"kh-btn kh-seg"+(sel?" is-active":"")}
                  onClick={(e)=>{ fillUp(e); setD1FnFilter(segKey); }}
                  style={{
                    flex:"1 1 230px", minWidth:0, display:"flex", alignItems:"center", gap:14,
                    padding:"16px 20px", border:"none", borderLeft:first?"none":`1px solid ${K.lineSoft}`,
                    cursor:"pointer", textAlign:"left",
                    background:sel?K.segSelBg:"transparent",
                    boxShadow:sel?`inset 0 -3px 0 ${K.segSelBar}`:"none",
                  }}>
                  <span className="kh-seg-chip" style={{position:"relative",zIndex:1,width:44,height:44,borderRadius:"50%",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",
                    background:sel?K.segChipSelBg:K.segChipBg, color:sel?K.segSelBar:K.hdrMeta}}>
                    <Icon name={icon} size={20} strokeWidth={1.8}/>
                  </span>
                  <span style={{position:"relative",zIndex:1,minWidth:0}}>
                    <span className="kh-seg-t" style={{display:"flex",alignItems:"center",gap:6,fontSize:16,fontWeight:700,color:K.hdrTitle,minWidth:0}}>
                      <span style={{whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{title}</span>
                      {warn&&<span style={{color:K.warn,display:"flex",flexShrink:0}} title={T2("Menu not confirmed")}><Icon name="alert" size={14} strokeWidth={2.2}/></span>}
                      {externalCaterer&&<span style={{flexShrink:0,fontSize:12}} title={T2("Third-party caterer on-site — be present to observe, not cook")}>👀</span>}
                    </span>
                    <span className="kh-seg-m" style={{display:"block",fontSize:13,color:K.hdrMeta,marginTop:2,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{meta}</span>
                  </span>
                </button>
              );}
              return (
                <div className="kh-segwrap" style={{display:"flex",flexWrap:"wrap",borderRadius:14,overflow:"hidden",border:`1px solid ${K.line}`,marginBottom:14,background:K.surface,boxShadow:K.shadowCard}}>
                  {Seg({segKey:"combined", sel:isCombined, first:true, icon:"layers",
                    title:T2("Combined"),
                    meta:`${combinedPax} pax · ${d1Evs.length} ${T2("functions")}`})}
                  {d1Evs.map(ev=>Seg({segKey:ev.id, sel:d1FnFilter===ev.id, icon:"users",
                      warn:ev.venue==="Outdoor Catering (ODC)"&&!ev.odc_menu_confirmed,
                      externalCaterer:!!ev.external_caterer,
                      title:ev.guest?niceGuest(ev.guest):T2("Function"),
                      meta:isPhone
                        ? (<><span className="kh-seg-ml">{`${ev.pax} pax · ${ev.time?time12(ev.time):"TBD"}`}</span><span className="kh-seg-ml">{`${ev.odc_location||ev.venue||""} · ${describeEventMenu(ev)}`}</span></>)
                        : `${ev.pax} pax · ${ev.odc_location||ev.venue||""} · ${ev.time?time12(ev.time):"TBD"} · ${describeEventMenu(ev)}`}))}
                </div>
              );
            })()}

            {/* Overtime alarm indicator — same fix/shape as Event Day's: names
                which dish is actually overdue and jumps straight to its card
                (opening its section too, if collapsed) instead of leaving the
                siren with no way to tell which of possibly several it is. */}
            {overdueD1Dishes.length>0 && (
              <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",padding:"10px 14px",marginBottom:14,
                borderRadius:K.rLg,background:K.dangerBg,border:`1px solid ${K.dangerBorder}`}}>
                <span style={{width:28,height:28,borderRadius:"50%",flexShrink:0,background:C.red,color:"#fff",
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="alert" size={15} strokeWidth={2.2}/>
                </span>
                <span style={{fontSize:12.5,fontWeight:700,color:C.red}}>{T2("Overtime")}:</span>
                {overdueD1Dishes.map(od=>(
                  <button key={od.dKey} onClick={()=>jumpToOverdueD1Dish(od.name,od.stepKey)}
                    style={{padding:"5px 12px",borderRadius:K.rPill,border:`1px solid ${C.redBorder}`,background:"#fff",
                      color:C.red,fontSize:12.5,fontWeight:700,cursor:"pointer"}}>
                    {dishLabel(od.name,lang)}
                  </button>
                ))}
              </div>
            )}

            {/* Stats — the same tiles Event Day leads with, so the two tabs read
                as one screen rather than two different products. On a phone
                the strip sits above the function list instead (see top). */}
            {!isPhone&&prepStats}

            {/* Context line — who this prep is for. Redundant once there's more
                than one function that day: the tab strip above already shows
                each function's guest/pax/venue/time/menu, and "Combined" here
                would just repeat the same list a second time. */}
            {d1Evs.length<=1 && (()=>{
              const pct=totalD1>0?Math.round(totalD1Done/totalD1*100):0;
              const headerLabel = isCombined
                ? `${d1Label} ${T2("prep")} — ${T2("Combined")}`
                : `${d1Label} — ${activeEv?.guest||"Function"}`;
              return(
                // Progress and pax now live in the stat tiles above, so this is
                // just the context line: which functions this prep covers.
                <div className="kh-cardart" style={{backgroundColor:K.surface,border:`1px solid ${K.hdrLine}`,borderLeft:`4px solid ${K.brand}`,
                  borderRadius:K.rLg,padding:"14px 18px",marginBottom:14,boxShadow:K.shadowCard,
                  display:"flex",alignItems:"center",gap:13,flexWrap:"wrap"}}>
                  <span style={{width:38,height:38,borderRadius:12,flexShrink:0,background:K.hdrBadge,color:K.hdrBadgeIcon,
                    display:"flex",alignItems:"center",justifyContent:"center"}}>
                    <Icon name={isCombined?"layers":"users"} size={19} strokeWidth={1.85}/>
                  </span>
                  <div style={{minWidth:0,flex:1}}>
                    <div style={{...type.label,fontSize:10,color:K.sbLabel}}>{headerLabel}</div>
                    <div style={{fontSize:13,color:K.hdrMeta,marginTop:2,overflowWrap:"anywhere"}}>
                      {isCombined
                        ? d1Evs.map(e=>`${e.guest||T2("Function")} (${e.pax} pax · ${e.time||"TBD"} · ${describeEventMenu(e)})`).join("  ·  ")
                        : `${activeEv?.guest||""} · ${activeEv?.venue||""} · ${activeEv?.pax} pax · ${activeEv?.time||"TBD"} · ${activeEv?describeEventMenu(activeEv):""}`}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* -- Section-wise view -- */}
            {isSectionUser ? (
            /* --- TABLET VIEW — large, chef-friendly ---
               Same unified-panel anatomy as Event Day's "Kitchen Stations":
               one KPanel, column headers once, an Overall Progress gauge in
               the header, rows divided by hairlines only instead of each
               station being its own floating card. */
            allSecs.length===0
              ? <div style={{padding:"40px 20px",textAlign:"center",borderRadius:14,border:`1.5px solid ${C.border}`,background:C.surface}}><div style={{fontSize:18,color:C.muted}}>🍳 {T2("No dishes to prep")}</div></div>
              : <KPanel icon="layers" title={T2("Prep Stations")} bodyPad={0} right={prepOverallProgress}>
                <div className="kh-strow" style={{padding:"10px 18px 10px 21px",background:K.surfaceAlt,borderBottom:`1px solid ${K.lineSoft}`}}>
                  <KColHead>#</KColHead>
                  <KColHead>{T2("Prep Station")}</KColHead>
                  <KColHead align="center" className="kh-col-dishes">{T2("Dishes")}</KColHead>
                  <KColHead align="center" className="kh-col-ready">{T2("Prepped")}</KColHead>
                  <KColHead className="kh-col-progress">{T2("Progress")}</KColHead>
                  <KColHead>{T2("Status")}</KColHead>
                  <KColHead />
                </div>
                {allSecs.map((sec,secIdx)=>{
                const secItems = bySecD1[sec]||[];
                const catObj2 = RECIPE_DB.cats.find(c=>c.id===sec);
                const m2 = {color:catObj2?.color||C.muted,icon:catObj2?.icon||"🍽"};
                const secOpen = isSecOpen("d1sec_"+sec);
                if(secItems.length===0) return null;
                const prepItems = secItems.filter(d=>!d.eventDayOnly);
                const eventOnlyCount = secItems.length - prepItems.length;
                const doneCount = prepItems.filter(d=>ds(d.fEvId,d.fIdx,d.name,d.fns).mesaDone).length;
                const totalCount = secItems.length;
                const prepTotal = prepItems.length;
                const secPct = prepTotal>0?Math.round(doneCount/prepTotal*100):100;
                const isLastSec = secIdx===allSecs.length-1;
                return(
                  <div key={sec} style={{borderBottom:(isLastSec&&!secOpen)?"none":`1px solid ${K.lineSoft}`}}>
                    {renderPrepSecHeader(secIdx,sec,catObj2?.name||sec,m2.icon,m2.color,totalCount,doneCount,prepTotal,secOpen,true,eventOnlyCount)}
                    {secOpen&&<div style={{padding:"10px 14px 14px",background:K.surfaceAlt,borderTop:`1px solid ${K.lineSoft}`}}>
                      {renderSecStoreCardD1(sec, secItems, catObj2?.name || sec, true)}
                      {[...secItems].sort((a,b)=>{const ab=findRecipeForDish(a.name)?.bg?1:0;const bb=findRecipeForDish(b.name)?.bg?1:0;return bb-ab;}).map((dish,di)=>{
                        const isDone = !!ds(dish.fEvId,dish.fIdx,dish.name,dish.fns).mesaDone;
                        // Section-store completion, read by renderPrepMarkDoneBlock's
                        // own gate further down (it has no closure access to ssReadD1).
                        const ssDone = !!ssReadD1(sec).end;
                        const cKey = `d1dish_${dish.name.replace(/\s/g,"_")}`;
                        const isExp = expandedDishes.has(cKey);
                        const sp = dish.specials&&dish.specials.length>0 ? dish.specials.map(s=>s.instruction).join(", ") : "";
                        const evOnly = !!dish.eventDayOnly;
                        return(
                          <div key={dish.name} style={{marginBottom:10,borderRadius:12,border:`1.5px solid ${evOnly?C.amberBorder:isDone?C.greenBorder:isExp?m2.color:C.border}`,background:C.surface,opacity:evOnly?0.85:1}}>
                            <div onClick={()=>toggleDish(cKey)} style={{padding:"16px 20px",cursor:"pointer",display:"flex",alignItems:"center",gap:16,minHeight:64,background:evOnly?C.amberBg+"40":isDone?C.greenBg+"60":"transparent"}}>
                              <div style={{width:36,height:36,borderRadius:10,background:evOnly?C.amberBg:isDone?C.green:C.border,border:evOnly?`1px solid ${C.amberBorder}`:"none",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,fontSize:16,fontWeight:700,color:evOnly?C.amber:isDone?"#fff":C.muted}}>{evOnly?"⏭":isDone?"✓":di+1}</div>
                              <div style={{flex:1,minWidth:0}}>
                                <div style={{fontSize:18,fontWeight:600,color:isDone?C.green:C.text,textDecoration:isDone?"line-through":"none"}}>{dishLabel(dish.name, lang)}{dish.isBaseGravy&&<span style={{marginLeft:8,padding:"2px 8px",borderRadius:6,background:C.goldBg,border:`1px solid ${C.goldBorder}`,fontSize:12,color:C.gold,fontWeight:700}}>🥘 Base Gravy</span>}</div>
                                <div style={{fontSize:14,color:C.muted,marginTop:2}}>{dish.fns.length} {T2("event")}{dish.fns.length>1?"s":""}{evOnly&&<span style={{marginLeft:8,padding:"2px 8px",borderRadius:6,background:C.amberBg,border:`1px solid ${C.amberBorder}`,fontSize:12,color:C.amber,fontWeight:600}}>⏭ {T2("Event day only")}</span>}{sp?<span style={{marginLeft:8,padding:"2px 8px",borderRadius:6,background:C.redBg,border:`1px solid ${C.redBorder}`,fontSize:12,color:C.red}}>⚠ {sp}</span>:null}</div>
                              </div>
                              <div style={{textAlign:"right",flexShrink:0}}><div style={{fontSize:20,fontWeight:700,color:isDone?C.green:m2.color}}>{dish.totalPax}</div><div style={{fontSize:12,color:C.muted}}>pax</div></div>
                              <span style={{fontSize:18,color:C.faint,flexShrink:0}}>{isExp?"▼":"▶"}</span>
                            </div>
                            {isExp&&evOnly&&(
                              <KSheet phone={isPhone} onClose={()=>toggleDish(cKey)} closeLabel={T2("Close")} media={m2.icon}
                                title={dishLabel(dish.name, lang)} sub={`${dish.totalPax} ${T2("pax")}`}>
                              <div style={{padding:"20px 24px",borderTop:isPhone?"none":`1.5px solid ${C.border}`,background:C.bg,textAlign:"center"}}>
                                <div style={{fontSize:14,color:C.muted,padding:"12px 0"}}>⏭ {T2("This dish has no D-1 prep steps.")}</div>
                                <div style={{fontSize:12,color:C.faint}}>{T2("All preparation happens on event day — see Event Day tab.")}</div>
                              </div>
                              </KSheet>
                            )}
                            {isExp&&!evOnly&&(()=>{
                              const allStepsFn = getStepsForDish(dish.name);
                              const d1Only = allStepsFn; // TEMP: showing all steps regardless of d1 tag
                              const steps = d1Only.length>0?d1Only:[{t:"Mesa",i:"Wash, cut, measure all ingredients",tm:600,d1:true},{t:"Primary prep",i:"Prepare base masala / paste",tm:480,d1:true}];
                              return(
                                <KSheet phone={isPhone} onClose={()=>toggleDish(cKey)} closeLabel={T2("Close")} media={m2.icon}
                                  title={dishLabel(dish.name, lang)} sub={`${dish.totalPax} ${T2("pax")} · ${steps.length} ${T2("steps")}`}>
                                <div style={{padding:isPhone?"12px 16px 20px":"12px 20px 20px",borderTop:isPhone?"none":`1.5px solid ${C.border}`}}>
                                  {(()=>{const pax=dish.totalPax||0;const {ing,effKg,warn,planned}=dish.isBaseGravy?getScaledIngredients(dish.name,dish.fEvId,{overrideKg:dish.totalKg}):getScaledIngredients(dish.name,dish.fEvId,{overrideKg:sumEffKgAcrossFns(dish.name,dish.fns),overridePax:sumAdjPaxAcrossFns(dish.fns)});if(!ing||ing.length===0)return null;const yieldLbl=effKg?`${T2("target")} ${effKg.toFixed(1).replace(/\.0$/,"")} kg`:`${pax} pax`;return(
                                    <div className="kh-ingbox" style={{background:C.bg,borderRadius:10,padding:"12px 16px",marginBottom:14,border:`1px solid ${warn?C.redBorder:C.borderLight}`,opacity:0.85}}>
                                      {warn==='no_base_yield'&&<div style={{fontSize:11,fontWeight:700,color:C.red,marginBottom:8,padding:"6px 10px",background:C.redBg,borderRadius:8,border:`1px solid ${C.redBorder}`}}>⚠ {T2("Recipe missing base_yield — using legacy pax scaling. Chef must set base_yield in SOP.")}</div>}
                                      <div className="kh-ingh" style={{fontSize:14,fontWeight:700,color:C.muted,marginBottom:8}}>📋 {T2("Ingredients for this dish")} — {yieldLbl}{planned?` — ${T2("planned")}`:effKg?` — ${T2("auto")}`:""}</div>
                                      <div className="kh-inglist" style={{display:"flex",flexWrap:"wrap",gap:"6px 16px"}}>{ing.filter(i=>i.q>0).map((i,ii)=>(<span key={ii} style={{fontSize:14,color:C.text}}>{i.n}: <b style={{color:C.gold+"cc"}}>{fmtQty(i)}</b></span>))}</div>
                                    </div>);})()}
                                  <div style={{fontSize:13,fontWeight:700,color:C.muted,marginBottom:8,textTransform:"uppercase",letterSpacing:.6}}>{T2("Steps")} — {steps.length}</div>
                                  {SIMPLE_TRACKING && <StepsReadOnly steps={steps} large={true} />}
                                  {!SIMPLE_TRACKING && renderPrepSteps(dish,steps,true)}
                                  {renderPrepMarkDoneBlock(dish,steps,ssDone,true)}
                                </div>
                                </KSheet>);})()}
                            
                          </div>);
                      })}
                    </div>}
                  </div>);})}
              </KPanel>
            ) : (
            /* --- ADMIN VIEW — compact — same unified panel, smaller sizing --- */
            allSecs.length===0
              ? null
              : <KPanel icon="layers" title={T2("Prep Stations")} bodyPad={0} right={prepOverallProgress}>
                <div className="kh-strow" style={{padding:"8px 14px 8px 17px",background:K.surfaceAlt,borderBottom:`1px solid ${K.lineSoft}`}}>
                  <KColHead>#</KColHead>
                  <KColHead>{T2("Prep Station")}</KColHead>
                  <KColHead align="center" className="kh-col-dishes">{T2("Dishes")}</KColHead>
                  <KColHead align="center" className="kh-col-ready">{T2("Prepped")}</KColHead>
                  <KColHead className="kh-col-progress">{T2("Progress")}</KColHead>
                  <KColHead>{T2("Status")}</KColHead>
                  <KColHead />
                </div>
                {allSecs.map((sec,secIdx)=>{
              const secItems = bySecD1[sec]||[];
              const catObj = RECIPE_DB.cats.find(c=>c.id===sec);
              const secDisplayName = catObj ? catObj.name : sec;
              const m2 = {color:catObj?.color||C.muted,icon:catObj?.icon||"🍽"};
              const displayIcon = catObj?.icon || "🍽";
              const secOpen = isSecOpen("d1sec_"+sec);
              if(secItems.length===0) return null;
              const prepItemsA = secItems.filter(d=>!d.eventDayOnly);
              const doneCount = prepItemsA.filter(d=>ds(d.fEvId,d.fIdx,d.name,d.fns).mesaDone).length;
              const totalCount = secItems.length;
              const prepTotal = prepItemsA.length;
              const secPct = prepTotal>0?Math.round(doneCount/prepTotal*100):100;
              const isLastSec = secIdx===allSecs.length-1;
              return(
                <div key={sec} style={{borderBottom:(isLastSec&&!secOpen)?"none":`1px solid ${K.lineSoft}`}}>
                  {renderPrepSecHeader(secIdx,sec,secDisplayName,displayIcon,m2.color,totalCount,doneCount,prepTotal,secOpen,false,0)}
                  {secOpen&&<div style={{padding:"8px 12px",background:K.surfaceAlt,borderTop:`1px solid ${K.lineSoft}`}}>
                    {renderSecStoreCardD1(sec, secItems, catObj?.name || sec, false)}
                    {/* Phone: dishes as a 3-up grid of small tiles (.kh-pdgrid in
                        theme.js); elsewhere this wrapper is a plain block. */}
                    <div className="kh-pdgrid">
                    {[...secItems].sort((a,b)=>{const ab=findRecipeForDish(a.name)?.bg?1:0;const bb=findRecipeForDish(b.name)?.bg?1:0;return bb-ab;}).map(dish=>{
                      const dishName = dish.name;
                      const cKey = `d1dish_${dishName.replace(/\s/g,"_")}`;
                      const isExp = expandedDishes.has(cKey);
                      const allStepsFn = getStepsForDish(dishName);
                      const d1Only = allStepsFn; // TEMP: showing all steps regardless of d1 tag
                      const steps = d1Only.length>0?d1Only:[{t:"Mesa",i:"Wash, cut, measure all ingredients",tm:600,d1:true},{t:"Primary prep",i:"Prepare base masala / paste",tm:480,d1:true}];
                      // Same card anatomy Event Day's dish cards use (photo/emoji
                      // tile, name + "pax · steps" subtitle, status pill, animated
                      // chevron) — this used to be a much smaller hand-rolled row
                      // (an 18px checkbox-style badge, "pax — date" subtitle, a
                      // static ▶/▼ glyph) that had drifted out of sync with Event
                      // Day's own redesign, so the two tabs read as two different
                      // products for what is the same underlying dish.
                      const d2dRow = ds(dish.fEvId,dish.fIdx,dish.name,dish.fns);
                      const isDone = !!d2dRow.mesaDone;
                      // Section-store completion, read by renderPrepMarkDoneBlock's
                      // own gate further down (it has no closure access to ssReadD1).
                      const ssDoneRow = !!ssReadD1(sec).end;
                      // Under SIMPLE_TRACKING no per-step manual/starts data is ever
                      // written, so stepDoneCount/anyRunningRow would otherwise read
                      // permanently stuck at 0/not-running — derive both from the
                      // dish-level dishStartedAt stamp instead.
                      const stepDoneCount = SIMPLE_TRACKING ? 0 : steps.filter((s,si)=>{
                        const sk="step_"+si;
                        if(s.subs&&s.subs.length>0) return s.subs.every((_,sbi)=>!!(d2dRow.manual&&d2dRow.manual[sk+"_sub_"+sbi]));
                        return !!(d2dRow.manual&&d2dRow.manual[sk]);
                      }).length;
                      const anyRunningRow = !isDone && (SIMPLE_TRACKING ? !!d2dRow.dishStartedAt : (stepDoneCount>0 || steps.some((s,si)=>{
                        const sk="step_"+si;
                        if(s.subs&&s.subs.length>0) return s.subs.some((_,sbi)=>!!(d2dRow.starts&&d2dRow.starts[sk+"_sub_"+sbi]));
                        return !!(d2dRow.starts&&d2dRow.starts[sk]);
                      })));
                      // "0/N steps" would otherwise be stuck at 0 forever under
                      // SIMPLE_TRACKING, since no per-step manual writes happen —
                      // same Started/Not started swap EventDayTab's card uses.
                      const stepsLabelRow = SIMPLE_TRACKING
                        ? (d2dRow.dishStartedAt ? T2("Started") : T2("Not started"))
                        : `${stepDoneCount}/${steps.length} ${T2("steps")}`;
                      const dishImgRow = getDishImageUrl(dishName, true);
                      const dishEmojiRow = (RECIPE_DB.cats.find(c=>c.id===dish.catId)?.icon) || "🍽";
                      // Status pill - shown on the card and, on a phone, in the
                      // header of the sheet the opened dish moves into.
                      const statusPillRow = isDone
                                ? <span style={{display:"inline-flex",alignItems:"center",gap:5,padding:"5px 12px",borderRadius:K.rPill,background:K.brand,color:"#fff",fontSize:11.5,fontWeight:700,whiteSpace:"nowrap"}}><Icon name="check" size={12} strokeWidth={2.6}/>{T2("Prep done")}</span>
                                : <KPill toneName={anyRunningRow?"warn":"idle"} size="sm">{anyRunningRow?T2("In progress"):T2("Not started")}</KPill>;
                      return(
                        <div key={dishName} className="kh-pdcard" style={{marginBottom:8,position:"relative",
                          backgroundColor:K.surface,borderRadius:K.rLg,
                          border:`1px solid ${isDone?K.brandBorder:K.line}`,
                          boxShadow:isDone?"0 1px 3px rgba(28,61,43,.10), 0 8px 22px rgba(28,61,43,.10)":K.shadowCard,
                          overflow:"hidden"}}>
                          {isDone&&<span style={{position:"absolute",left:0,top:0,bottom:0,width:4,background:K.brand,zIndex:2}}/>}
                          <div className="kh-pdhead" onClick={()=>toggleDish(cKey)} style={{cursor:"pointer",padding:"13px 15px 13px 18px",
                            display:"flex",gap:12,alignItems:"center",
                            background:isDone?`linear-gradient(100deg, ${K.brandBg} 0%, rgba(231,241,234,.45) 46%, ${K.surface} 82%)`:"transparent"}}>
                            <div className="kh-pdimg" style={{width:56,height:56,borderRadius:13,flexShrink:0,overflow:"hidden",background:K.segChipBg,border:`1px solid ${K.line}`,
                              display:"flex",alignItems:"center",justifyContent:"center",fontSize:24}}>
                              {dishImgRow
                                ? <img src={dishImgRow} alt="" aria-hidden="true" loading="lazy" onError={e=>{e.currentTarget.style.display="none";}} style={{width:"100%",height:"100%",objectFit:"cover",display:"block"}}/>
                                : dishEmojiRow}
                            </div>
                            <div className="kh-pdtxt" style={{flex:1,minWidth:0}}>
                              <div className="kh-pdname" style={{fontSize:15.5,fontWeight:700,lineHeight:1.25,color:isDone?K.brand:K.hdrTitle,overflowWrap:"anywhere"}}>
                                {dishLabel(dishName, lang)}
                                {dish.isBaseGravy&&<span style={{marginLeft:6,padding:"1px 6px",borderRadius:5,background:C.goldBg,border:`1px solid ${C.goldBorder}`,fontSize:9,color:C.gold,fontWeight:700}}>🥘 Base</span>}
                              </div>
                              <div className="kh-pdsub" style={{fontSize:12.5,color:K.textMuted,marginTop:3}}>
                                {dish.totalPax} {T2("pax")} · {stepsLabelRow}
                              </div>
                            </div>
                            <span className="kh-pdst" style={{marginLeft:"auto",flexShrink:0,display:"flex",alignItems:"center"}}>
                              {statusPillRow}
                            </span>
                            <span className="kh-pdchev" style={{color:K.textFaint,display:"flex",flexShrink:0,transition:"transform .2s",transform:isExp&&!isPhone?"rotate(90deg)":"none"}}><Icon name="chevronR" size={15}/></span>
                          </div>

                          {/* Phone: the opened dish shows in a bottom sheet (KSheet);
                              elsewhere KSheet returns this body as-is, inline. */}
                          {isExp&&(()=>{
                            return(
                              <KSheet phone={isPhone} onClose={()=>toggleDish(cKey)} closeLabel={T2("Close")}
                                media={dishImgRow?<img src={dishImgRow} alt="" aria-hidden="true" onError={e=>{e.currentTarget.style.display="none";}} style={{width:"100%",height:"100%",objectFit:"cover",display:"block"}}/>:dishEmojiRow}
                                title={dishLabel(dishName, lang)}
                                sub={`${dish.totalPax} ${T2("pax")} · ${stepsLabelRow}`}
                                right={statusPillRow}>
                              <div style={isPhone?{padding:"12px 16px 20px"}:{padding:"0 15px 15px",borderTop:`1px solid ${C.border}`,marginTop:2,paddingTop:10}}>
                                {(()=>{const pax=dish.totalPax||0;const {ing,effKg,warn,planned}=dish.isBaseGravy?getScaledIngredients(dishName,dish.fEvId,{overrideKg:dish.totalKg}):getScaledIngredients(dishName,dish.fEvId,{overrideKg:sumEffKgAcrossFns(dishName,dish.fns),overridePax:sumAdjPaxAcrossFns(dish.fns)});if(!ing||ing.length===0)return null;const yieldLbl=effKg?`${T2("target")} ${effKg.toFixed(1).replace(/\.0$/,"")} kg`:`${pax} pax`;return(
                                  <div className="kh-ingbox" style={{background:C.bg,borderRadius:8,padding:"8px 12px",marginBottom:8,border:`1px solid ${warn?C.redBorder:C.borderLight}`,opacity:0.85}}>
                                    {warn==='no_base_yield'&&<div style={{fontSize:9,fontWeight:700,color:C.red,marginBottom:5,padding:"3px 6px",background:C.redBg,borderRadius:5,border:`1px solid ${C.redBorder}`}}>⚠ {T2("Missing base_yield in SOP")}</div>}
                                    <div className="kh-ingh" style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:5}}>📋 {T2("Ingredients for this dish")} — {yieldLbl}{planned?` — ${T2("planned")}`:effKg?` — ${T2("auto")}`:""}</div>
                                    <div className="kh-inglist" style={{display:"flex",flexWrap:"wrap",gap:"3px 10px"}}>{ing.filter(i=>i.q>0).map((i,ii)=>(<span key={ii} style={{fontSize:11,color:C.text}}>{i.n}: <b style={{color:C.gold+"cc"}}>{fmtQty(i)}</b></span>))}</div>
                                  </div>);})()}
                                <div style={{fontSize:11,fontWeight:700,color:C.muted,marginBottom:6,textTransform:"uppercase",letterSpacing:.6}}>📋 {T2("Steps")} — {steps.length}</div>
                                {SIMPLE_TRACKING && <StepsReadOnly steps={steps} large={false} />}
                                {!SIMPLE_TRACKING && renderPrepSteps(dish,steps,false)}
                                {renderPrepMarkDoneBlock(dish,steps,ssDoneRow,false)}
                              </div>
                              </KSheet>);})()}
                        </div>
                      
                      );
                    })}
                    </div>
                  </div>}
                </div>
              );
            })}
              </KPanel>
            )}
            {allSecs.length===0&&!isSectionUser&&<div style={{padding:"24px",textAlign:"center",borderRadius:10,border:`1px solid ${C.border}`,background:C.surface}}><div style={{fontSize:12,color:C.muted}}>{T2("No dishes to prep")}</div></div>}
          </div>
        );
      })()}

      {tab==="sops"&&(()=>{
        // Head Chef gets the same recipe-editing controls as Admin here —
        // category/recipe/ingredient/step edits are their job day-to-day;
        // every other admin-only action in Kitchen Hub (menu-built flag,
        // destructive reset) stays admin-only, so this is scoped to just
        // the SOPs tab rather than widened everywhere currentUser.role is checked.
        // An explicit granular override (see kitchenTabOverride above) wins
        // over this default when an admin has actually set one.
        const sopsOverride = kitchenTabOverride('sops');
        const canEditSops = sopsOverride!==undefined ? sopsOverride==='edit' : (currentUser?.role==='admin' || currentUser?.role==='head_chef');
        // Map section filter to relevant SOP category IDs
        const allowedCats = allowedCatIds;
        const filteredCats = allowedCats ? safeArr(RECIPE_DB.cats).filter(c=>allowedCats.includes(c.id)) : safeArr(RECIPE_DB.cats);

        // One Sort control, two places: beside the search on the category
        // overview, and in the toolbar once a category is open. Its three orders
        // mean different things in each, so the labels follow the view.
        // A plain function, not a component — a component declared inside render
        // is a new type every pass and would remount on every keystroke.
        const SORT_OPTS = sopCat
          ? [["name",T2("Name (A → Z)")],["most",T2("Most steps")],["least",T2("Fewest steps")]]
          : [["name",T2("Name (A → Z)")],["most",T2("Most recipes")],["least",T2("Fewest recipes")]];
        const sortMenu = () => (
          <div style={{position:"relative",flexShrink:0}}>
            <button className="kh-btn kh-rip" onPointerDown={ripple} onClick={()=>setSopSortOpen(o=>!o)}
              style={{display:"inline-flex",alignItems:"center",gap:9,padding:"12px 18px",borderRadius:K.rPill,
                background:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,
                color:K.textBody,fontSize:14,fontWeight:600,cursor:"pointer",fontFamily:K.fontBody,whiteSpace:"nowrap"}}>
              <Icon name="sliders" size={17} strokeWidth={1.9}/>{T2("Sort")}
              <Icon name="chevronD" size={15} strokeWidth={2} style={{transform:sopSortOpen?"rotate(180deg)":"none",transition:"transform .18s"}}/>
            </button>
            {sopSortOpen&&(<>
              {/* Full-screen catcher so a click anywhere closes the menu without
                  wiring a document listener for one small menu. */}
              <div onClick={()=>setSopSortOpen(false)} style={{position:"fixed",inset:0,zIndex:20}}/>
              <div style={{position:"absolute",top:"calc(100% + 6px)",right:0,zIndex:21,minWidth:210,
                background:K.surface,border:`1px solid ${K.line}`,borderRadius:14,boxShadow:K.shadowLift,padding:5}}>
                {SORT_OPTS.map(([v,l])=>(
                  <button key={v} className="ash-menu-item kh-rip" onPointerDown={ripple}
                    onClick={()=>{setSopCatSort(v);setSopSortOpen(false);}}
                    style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"10px 12px",borderRadius:9,
                      border:"none",background:sopCatSort===v?K.brandBg:"transparent",
                      color:sopCatSort===v?K.brandText:K.textBody,fontSize:13,fontWeight:sopCatSort===v?700:500,
                      cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                    <span style={{width:15,display:"flex",flexShrink:0,color:K.brand}}>
                      {sopCatSort===v&&<Icon name="check" size={15} strokeWidth={2.2}/>}
                    </span>
                    {l}
                  </button>
                ))}
              </div>
            </>)}
          </div>
        );

        return(
        <div>
          {/* The header band belongs to the category overview only. Inside a
              category the page already announces itself - the toolbar carries
              Back, the controls and the recipe count - and a second title bar
              above it just pushed the list down. */}
          {!sopCat&&(<>
          {/* Controls only — no badge, title or meta line. The tab strip above
              already says which screen this is, and the counts it carried are
              visible in the grid itself. */}
          <div style={{display:"flex",alignItems:"center",gap:18,flexWrap:"wrap",marginBottom:18}}>

            {/* Left-aligned now that nothing sits to its left — pushed right it
                would hang off the edge of an empty row. */}
            <div style={{display:"flex",alignItems:"center",gap:12,flex:"1 1 380px",minWidth:0,justifyContent:"flex-start"}}>
              <div style={{position:"relative",flex:"0 1 340px",minWidth:0}}>
                <span style={{position:"absolute",left:16,top:"50%",transform:"translateY(-50%)",color:K.textFaint,display:"flex",pointerEvents:"none"}}>
                  <Icon name="search" size={16} strokeWidth={1.9}/>
                </span>
                <input value={sopSearch} onChange={e=>setSopSearch(e.target.value)}
                  placeholder={T2("Search recipes, categories…")}
                  // White, not the warm ivory the pills use. This field sits
                  // directly on the page artwork with no card behind it, and in
                  // ivory-on-ivory it read as background rather than as an input.
                  style={{width:"100%",padding:"11px 16px 11px 42px",borderRadius:K.rPill,border:`1px solid ${K.cardWarmLine}`,
                    fontSize:13.5,color:K.text,background:"#FFFFFF",boxSizing:"border-box",minWidth:190,
                    boxShadow:K.shadowCard,fontFamily:K.fontBody,outline:"none"}}/>
              </div>

              {sortMenu()}

            </div>
          </div>
          </>)}
          {!sopRecipe?(
            !sopCat?(
              (()=>{
                // Count once, then sort on it. The card shows the filtered count
                // while a search is running, so "most recipes" has to order by
                // what is actually on screen or the order contradicts the labels.
                // The box searches categories as well as recipes, as its
                // placeholder says. A category kept only because its NAME
                // matched still shows its full count, and opening it clears the
                // query — the detail view filters by recipe name, so the query
                // that found the category would otherwise land you on an empty
                // list of its own recipes.
                const q = sopSearch.trim().toLowerCase();
                const cards = filteredCats.map(cat=>{
                  const recipes = safeArr(RECIPE_DB.recipes[cat.id]);
                  const hits = q ? recipes.filter(r=>(r.n||"").toLowerCase().includes(q)) : recipes;
                  const nameHit = !!q && (cat.name||"").toLowerCase().includes(q);
                  const nameOnly = nameHit && hits.length===0;
                  return { cat, total: recipes.length, count: nameOnly?recipes.length:hits.length, nameOnly, keep: !q||nameHit||hits.length>0 };
                }).filter(c=>c.keep);
                cards.sort((a,b)=>
                  sopCatSort==="most"  ? b.count-a.count || (a.cat.name||"").localeCompare(b.cat.name||"") :
                  sopCatSort==="least" ? a.count-b.count || (a.cat.name||"").localeCompare(b.cat.name||"") :
                  (a.cat.name||"").localeCompare(b.cat.name||""));
                // Tints rotate by position so neighbouring circles differ.
                // Categories carry no colour of their own in RECIPE_DB. Pitched
                // a shade deeper than they would be on white — the card face is
                // warm ivory, and paler tints than this disappear into it.
                const TINTS = SOP_TINTS;
                return (
                <div className="kh-sopgrid">
                  {cards.map(({cat,total,count,nameOnly},ci)=>{
                    const isRenaming = renamingCatId===cat.id;
                    if (isRenaming) return (
                      <div key={cat.id} style={{backgroundColor:K.cardWarm,border:`1.5px solid ${K.brand}`,borderRadius:18,
                        padding:16,boxShadow:K.shadowCard,boxSizing:"border-box",display:"flex",flexDirection:"column",gap:9}}>
                        <input value={renameCatIconBuf} onChange={e=>setRenameCatIconBuf(e.target.value)}
                          onKeyDown={e=>{if(e.key==='Enter'){saveCategoryEdit(cat.id,renameCatBuf,renameCatIconBuf);setRenamingCatId(null);}else if(e.key==='Escape'){setRenamingCatId(null);}}}
                          title={T2("Icon (emoji)")}
                          style={{width:56,height:56,borderRadius:"50%",border:`1px solid ${K.line}`,fontSize:26,color:K.text,
                            background:K.surfaceAlt,textAlign:"center",boxSizing:"border-box",outline:"none"}}/>
                        <input value={renameCatBuf} onChange={e=>setRenameCatBuf(e.target.value)}
                          onKeyDown={e=>{if(e.key==='Enter'){saveCategoryEdit(cat.id,renameCatBuf,renameCatIconBuf);setRenamingCatId(null);}else if(e.key==='Escape'){setRenamingCatId(null);}}}
                          autoFocus
                          style={{width:"100%",padding:"9px 11px",borderRadius:K.rSm,border:`1px solid ${K.line}`,fontSize:14,
                            fontWeight:700,color:K.text,background:K.surfaceAlt,boxSizing:"border-box",outline:"none",fontFamily:K.fontBody}}/>
                        <div style={{display:"flex",gap:8,marginTop:"auto"}}>
                          <KButton variant="brand" size="sm" icon="check" style={{flex:1,justifyContent:"center"}}
                            onClick={()=>{saveCategoryEdit(cat.id,renameCatBuf,renameCatIconBuf);setRenamingCatId(null);}}>{T2("Save")}</KButton>
                          <KButton variant="ghost" size="sm" onClick={()=>setRenamingCatId(null)}>{T2("Cancel")}</KButton>
                        </div>
                      </div>
                    );
                    const menuOpen = catMenuId===cat.id;
                    // cardart-SM, not the full motif: the full pair drops a
                    // 150px chef hat and a 165px leaf onto a card barely wider
                    // than that, and they collide with the title.
                    return (
                    <div key={cat.id} className="kh-sopcard kh-cardart-sm" style={{position:"relative",backgroundColor:K.cardWarm,
                      border:`1px solid ${K.cardWarmLine}`,borderRadius:18,boxShadow:K.shadowCard,boxSizing:"border-box"}}>
                      {/* The whole card is the button. The "..." menu sits above
                          it rather than inside, so its clicks never open the
                          category as well. */}
                      <button onClick={()=>{if(nameOnly)setSopSearch("");setSopCat(cat.id);}} className="kh-rip" onPointerDown={ripple}
                        style={{display:"flex",flexDirection:"column",alignItems:"flex-start",gap:0,width:"100%",height:"100%",
                          padding:"18px 16px 15px",background:"transparent",border:"none",borderRadius:18,
                          cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                        <span style={{width:86,height:86,borderRadius:"50%",flexShrink:0,marginBottom:14,
                          background:TINTS[ci%TINTS.length],boxShadow:"inset 0 0 0 1px rgba(255,255,255,.65)",
                          display:"flex",alignItems:"center",justifyContent:"center",fontSize:40,lineHeight:1}}>{cat.icon}</span>
                        <span style={{fontFamily:K.fontBody,fontSize:15.5,fontWeight:700,letterSpacing:"-0.25px",
                          lineHeight:1.28,color:K.hdrTitle,overflowWrap:"anywhere"}}>{T2(cat.name)}</span>
                        {/* Hairline separates the name from the count, which is
                            what keeps the card from reading as one grey blur. */}
                        <span style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,width:"100%",
                          marginTop:"auto",paddingTop:13,borderTop:`1px solid ${K.cardWarmLine}`}}>
                          <span style={{fontSize:11,fontWeight:700,letterSpacing:"0.6px",textTransform:"uppercase",color:K.hdrMeta}}>
                            {count} {T2("recipes")}
                          </span>
                          <span className="kh-sopgo" style={{width:32,height:32,borderRadius:"50%",flexShrink:0,
                            background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.brand,
                            display:"flex",alignItems:"center",justifyContent:"center",transition:"background .16s, color .16s"}}>
                            <Icon name="chevronR" size={15} strokeWidth={2.3}/>
                          </span>
                        </span>
                      </button>

                      {canEditSops&&(
                        <div style={{position:"absolute",top:10,right:10,zIndex:menuOpen?22:2}}>
                          <button className={"kh-sopmenu"+(menuOpen?" is-open":"")} title={T2("Options")}
                            onClick={e=>{e.stopPropagation();setCatMenuId(menuOpen?null:cat.id);}}
                            style={{width:28,height:28,borderRadius:"50%",background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,
                              color:K.textMuted,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>
                            <Icon name="more" size={15}/>
                          </button>
                          {menuOpen&&(<>
                            <div onClick={e=>{e.stopPropagation();setCatMenuId(null);}} style={{position:"fixed",inset:0,zIndex:-1}}/>
                            <div style={{position:"absolute",top:34,right:0,minWidth:184,background:K.surface,
                              border:`1px solid ${K.line}`,borderRadius:13,boxShadow:K.shadowLift,padding:5}}>
                              <button className="ash-menu-item kh-rip" onPointerDown={ripple}
                                onClick={e=>{e.stopPropagation();setCatMenuId(null);setRenamingCatId(cat.id);setRenameCatBuf(cat.name);setRenameCatIconBuf(cat.icon);}}
                                style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                  border:"none",background:"transparent",color:K.textBody,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                <Icon name="note" size={15}/>{T2("Rename")}
                              </button>
                              {/* Deleting a category with recipes in it would
                                  orphan every one of them, so it is only offered
                                  once the category is empty — and says why. */}
                              <button disabled={total>0} className={total>0?undefined:"ash-menu-item is-danger kh-rip"}
                                onPointerDown={total>0?undefined:ripple}
                                onClick={e=>{e.stopPropagation();if(total>0)return;setCatMenuId(null);deleteCategory(cat.id);}}
                                title={total>0?T2("Move or delete its recipes first"):undefined}
                                style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                  border:"none",background:"transparent",color:total>0?K.textFaint:K.textBody,fontSize:13,
                                  cursor:total>0?"not-allowed":"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                <Icon name="trash" size={15}/>{T2("Delete")}
                              </button>
                            </div>
                          </>)}
                        </div>
                      )}
                    </div>);
                  })}

                  {canEditSops&&(addingCategory?(
                    <div style={{backgroundColor:K.cardWarm,border:`1.5px solid ${K.brand}`,borderRadius:18,padding:16,
                      boxShadow:K.shadowCard,boxSizing:"border-box",display:"flex",flexDirection:"column",gap:10}}>
                      <span style={{width:56,height:56,borderRadius:"50%",background:K.brandBg,color:K.brand,
                        display:"flex",alignItems:"center",justifyContent:"center"}}>
                        <Icon name="clipboard" size={25} strokeWidth={1.8}/>
                      </span>
                      <input value={newCatBuf} onChange={e=>setNewCatBuf(e.target.value)}
                        onKeyDown={e=>{if(e.key==='Enter')addCategory(newCatBuf);else if(e.key==='Escape'){setAddingCategory(false);setNewCatBuf("");}}}
                        autoFocus placeholder={T2("Category name…")}
                        style={{width:"100%",padding:"9px 11px",borderRadius:K.rSm,border:`1px solid ${K.line}`,fontSize:14,
                          fontWeight:700,color:K.text,background:K.surfaceAlt,boxSizing:"border-box",outline:"none",fontFamily:K.fontBody}}/>
                      <div style={{display:"flex",gap:8,marginTop:"auto"}}>
                        <KButton variant="brand" size="sm" icon="check" style={{flex:1,justifyContent:"center"}}
                          onClick={()=>addCategory(newCatBuf)}>{T2("Create")}</KButton>
                        <KButton variant="ghost" size="sm" onClick={()=>{setAddingCategory(false);setNewCatBuf("");}}>{T2("Cancel")}</KButton>
                      </div>
                    </div>
                  ):(
                    <button onClick={()=>setAddingCategory(true)} className="kh-sopadd kh-rip" onPointerDown={ripple}
                      style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:12,
                        width:"100%",height:"100%",minHeight:212,padding:"18px 16px",background:K.brandSoft,
                        border:`1.5px dashed ${K.brandBorder}`,borderRadius:18,cursor:"pointer",
                        textAlign:"center",fontFamily:K.fontBody,transition:"background .16s, border-color .16s"}}>
                      <span style={{width:56,height:56,borderRadius:"50%",border:`1.5px solid ${K.brandBorder}`,color:K.brand,
                        background:"rgba(255,255,255,.55)",display:"flex",alignItems:"center",justifyContent:"center"}}>
                        <Icon name="plus" size={25} strokeWidth={2}/>
                      </span>
                      <span style={{fontFamily:K.fontBody,fontSize:15.5,fontWeight:700,letterSpacing:"-0.25px",color:K.brandText}}>{T2("Add Category")}</span>
                      <span style={{fontSize:12.5,color:K.hdrMeta,marginTop:-5}}>{T2("Create new category")}</span>
                    </button>
                  ))}

                  {cards.length===0&&!!sopSearch&&(
                    <div className="kh-cardart-sm" style={{gridColumn:"1 / -1",padding:"34px 18px",textAlign:"center",backgroundColor:K.cardWarm,
                      border:`1px solid ${K.cardWarmLine}`,borderRadius:18,boxShadow:K.shadowCard}}>
                      <div style={{color:K.textFaint,display:"flex",justifyContent:"center",marginBottom:10}}><Icon name="search" size={26} strokeWidth={1.6}/></div>
                      <div style={{...type.cardTitle,color:K.hdrTitle}}>{T2("No matches")}</div>
                      <div style={{fontSize:13,color:K.hdrMeta,marginTop:4}}>{T2("No recipe or category matches")} “{sopSearch}”</div>
                    </div>
                  )}
                </div>
                );
              })()
            ):(()=>{
              const stepsOf=(r)=>safeArr(r.steps).length;
              const searchedR=safeArr(RECIPE_DB.recipes[sopCat]).filter(r=>!sopSearch||r.n.toLowerCase().includes(sopSearch.toLowerCase()));
              const noStepsCount=searchedR.filter(r=>stepsOf(r)===0).length;
              const allR=searchedR.filter(r=>!sopNoStepsOnly||stepsOf(r)===0)
                .sort((a,b)=>
                  sopCatSort==="most"  ? stepsOf(b)-stepsOf(a) || (a.n||"").localeCompare(b.n||"") :
                  sopCatSort==="least" ? stepsOf(a)-stepsOf(b) || (a.n||"").localeCompare(b.n||"") :
                  (a.n||"").localeCompare(b.n||""));
              const bgR=allR.filter(r=>!!r.bg);
              const nrmR=allR.filter(r=>!r.bg);
              const yieldStatus=(recipe)=>{
                const items=recipe.ingredients?.items;
                if(!items||!items.length) return null;
                const hasOverall=!!(recipe.ingredients?.base_yield?.kg||recipe.ingredients?.base_yield?.pcs);
                const sections=items.filter(i=>i.isSection);
                const secMissing=sections.filter(s=>!s.yield?.kg&&!s.yield?.pcs).length;
                return {hasOverall,secTotal:sections.length,secMissing};
              };
              // Keyed by id, not name — two recipes can share a dish_name, and a
              // bulk move/delete keyed on name would silently pull in every
              // duplicate instead of just the one ticked.
              const selKey=(recipe)=>recipe.id!=null?recipe.id:recipe.n;
              const isSelected=(recipe)=>sopSelected.has(selKey(recipe));
              const toggleSelected=(recipe)=>setSopSelected(p=>{const n=new Set(p);const k=selKey(recipe);n.has(k)?n.delete(k):n.add(k);return n;});
              // A plain function, called directly — NOT <RecipeCard/> as a JSX
              // element type. Defining a component inline in a render body and
              // using it as <RecipeCard/> gives React a brand-new component
              // TYPE every render (a new function reference), so the global
              // 1-second tick (line ~1299) that re-renders all of KitchenHub
              // was force-unmounting and remounting every single recipe card
              // once a second — visible as the whole card "blinking" whenever
              // its hover styling (lost and re-applied on each remount) was
              // on screen. Calling it as a function instead makes its JSX
              // part of the parent's own tree, so identity is stable across
              // re-renders and only the map's own key controls reconciliation.
              function RecipeCard({recipe,ri,isBg}){
                const ys=yieldStatus(recipe);
                const steps=safeArr(recipe.steps).length;
                const pills=[];
                if(steps===0) pills.push({tone:"warn",icon:"⚠",text:"no steps"});
                if(ys){
                  if(!ys.hasOverall) pills.push({tone:"warn",icon:"⚠",text:"no yield"});
                  else if(ys.secMissing>0) pills.push({tone:"warnSoft",icon:"⚠",text:ys.secTotal===1?"section yield missing":`${ys.secMissing} of ${ys.secTotal} sections missing yield`});
                }
                const sel=sopBulkMode&&isSelected(recipe);
                const label=recipeNameOf(recipe, lang);
                // No photographs, by request. The tile carries the recipe's
                // initial in the display serif on a rotating tint — distinct per
                // row, and it needs no image asset per dish to exist.
                const mono=(label||"?").trim().charAt(0).toUpperCase();
                const tint=isBg?K.warnBg:SOP_TINTS[ri%SOP_TINTS.length];
                // Keyed by id (falling back to name only if one is somehow
                // missing), not the list index — two recipes can share a name,
                // and an index-based key reassigns a row's "..." menu/open
                // state to whatever recipe now sits at that position once the
                // list re-sorts or filters, instead of following the recipe.
                const rk=recipe.id!=null?recipe.id:recipe.n;
                return(
                <div key={rk} className="kh-sopcard kh-cardart-sm" style={{position:"relative",
                  backgroundColor:sel?K.brandBg:K.cardWarm,
                  border:`1px solid ${sel?K.brand:(isBg?K.warnBorder:K.cardWarmLine)}`,
                  borderRadius:16,boxShadow:K.shadowCard,boxSizing:"border-box"}}>
                  <button onClick={()=>sopBulkMode?toggleSelected(recipe):setSopRecipe(recipe)}
                    className="kh-rip" onPointerDown={ripple}
                    style={{display:"flex",alignItems:"center",gap:14,width:"100%",
                      // Room for the two stacked controls at the right edge —
                      // not needed in bulk mode, where they are not rendered.
                      padding:sopBulkMode?"12px 14px 12px 12px":"12px 58px 12px 12px",
                      background:"transparent",border:"none",borderRadius:16,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                    <span style={{width:74,height:74,borderRadius:15,flexShrink:0,background:tint,
                      boxShadow:"inset 0 0 0 1px rgba(255,255,255,.7)",position:"relative",
                      display:"flex",alignItems:"center",justifyContent:"center"}}>
                      {sopBulkMode?(
                        <span style={{width:24,height:24,borderRadius:7,border:`2px solid ${sel?K.brand:K.cardWarmLine}`,
                          background:sel?K.brand:"rgba(255,255,255,.75)",color:"#FFFFFF",
                          display:"flex",alignItems:"center",justifyContent:"center"}}>
                          {sel&&<Icon name="check" size={15} strokeWidth={2.6}/>}
                        </span>
                      ):(
                        <span style={{fontFamily:K.fontDisplay,fontSize:30,fontWeight:600,color:K.brand,opacity:.85,lineHeight:1}}>{mono}</span>
                      )}
                    </span>
                    <span style={{minWidth:0,flex:1}}>
                      <span style={{display:"block",fontSize:15,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle,
                        overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{label}</span>
                      <span style={{display:"flex",alignItems:"center",gap:7,marginTop:4,fontSize:12.5,color:K.hdrMeta,flexWrap:"wrap"}}>
                        {recipe.sub&&<span>{recipe.sub}</span>}
                        {recipe.sub&&<span style={{color:K.textFaint}}>·</span>}
                        <span>{steps} {steps===1?T2("step"):T2("steps")}</span>
                        {isBg&&<span style={{fontSize:10.5,fontWeight:700,letterSpacing:".4px",textTransform:"uppercase",
                          padding:"2px 8px",borderRadius:K.rPill,background:K.warnBg,color:K.warn,border:`1px solid ${K.warnBorder}`}}>{T2("Base gravy")}</span>}
                      </span>
                      {pills.length>0&&<span style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:7}}>{pills.map((p,pi)=>(
                        <span key={pi} style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:11,fontWeight:600,
                          padding:"3px 9px",borderRadius:K.rPill,
                          background:p.tone==="warn"?K.dangerBg:K.warnBg,color:p.tone==="warn"?K.danger:K.warn,
                          border:`1px solid ${p.tone==="warn"?K.dangerBorder:K.warnBorder}`}}>
                          <Icon name="alert" size={11} strokeWidth={2.2}/>{T2(p.text)}
                        </span>
                      ))}</span>}
                    </span>
                  </button>

                  {/* Stacked at the right edge, outside the button, so neither
                      one can also open the recipe. The row reserves 58px of
                      padding for them. */}
                  {!sopBulkMode&&(
                    <div style={{position:"absolute",top:10,right:10,bottom:10,display:"flex",flexDirection:"column",
                      alignItems:"flex-end",justifyContent:"space-between",gap:6,zIndex:recipeMenu===rk?22:2}}>
                      {canEditSops?(
                        <div style={{position:"relative"}}>
                          <button className={"kh-sopmenu"+(recipeMenu===rk?" is-open":"")} title={T2("Options")}
                            onClick={e=>{e.stopPropagation();setRecipeMenu(recipeMenu===rk?null:rk);}}
                            style={{width:28,height:28,borderRadius:"50%",background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,
                              color:K.textMuted,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>
                            <Icon name="more" size={15}/>
                          </button>
                          {recipeMenu===rk&&(<>
                            <div onClick={e=>{e.stopPropagation();setRecipeMenu(null);setRecipeMoveFor(null);}} style={{position:"fixed",inset:0,zIndex:-1}}/>
                            {/* Explicit z-index — a short card's dropdown can run
                                taller than the card itself, reaching down past
                                the Open chevron sitting at the card's own bottom
                                edge; without this the chevron (plain flow, not
                                positioned) could paint over the menu instead of
                                under it. */}
                            <div style={{position:"absolute",top:34,right:0,minWidth:176,background:K.surface,zIndex:30,
                              border:`1px solid ${K.line}`,borderRadius:13,boxShadow:K.shadowLift,padding:5}}>
                              {recipeMoveFor===rk?(<>
                                <button className="ash-menu-item kh-rip" onPointerDown={ripple}
                                  onClick={e=>{e.stopPropagation();setRecipeMoveFor(null);}}
                                  style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                    border:"none",background:"transparent",color:K.textFaint,fontSize:12,fontWeight:600,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                  <Icon name="chevronL" size={14}/>{T2("Back")}
                                </button>
                                <div style={{height:1,background:K.line,margin:"3px 2px"}}/>
                                <div className="kh-thinscroll" style={{maxHeight:220,overflowY:"auto"}}>
                                  {safeArr(RECIPE_DB.cats).filter(c=>c.id!==sopCat).map(c=>(
                                    <button key={c.id} className="ash-menu-item kh-rip" onPointerDown={ripple}
                                      onClick={e=>{e.stopPropagation();setRecipeMenu(null);setRecipeMoveFor(null);moveRecipe(recipe,sopCat,c.id);}}
                                      style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                        border:"none",background:"transparent",color:K.textBody,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                      <span>{c.icon}</span>{T2(c.name)}
                                    </button>
                                  ))}
                                </div>
                              </>):(<>
                                <button className="ash-menu-item kh-rip" onPointerDown={ripple}
                                  onClick={e=>{e.stopPropagation();setRecipeMenu(null);openSopEdit(recipe,sopCat);}}
                                  style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                    border:"none",background:"transparent",color:K.textBody,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                  <Icon name="note" size={15}/>{T2("Edit")}
                                </button>
                                <button className="ash-menu-item kh-rip" onPointerDown={ripple}
                                  onClick={e=>{e.stopPropagation();setRecipeMenu(null);setDupModal({recipe,catId:sopCat,name:recipe.n+' '+T2("(Copy)")});}}
                                  style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                    border:"none",background:"transparent",color:K.textBody,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                  <Icon name="copy" size={15}/>{T2("Duplicate")}
                                </button>
                                <button className="ash-menu-item kh-rip" onPointerDown={ripple}
                                  onClick={e=>{e.stopPropagation();setRecipeMoveFor(rk);}}
                                  style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                    border:"none",background:"transparent",color:K.textBody,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                  <Icon name="layers" size={15}/>{T2("Move to…")}
                                </button>
                                <button className="ash-menu-item is-danger kh-rip" onPointerDown={ripple}
                                  onClick={e=>{e.stopPropagation();setRecipeMenu(null);deleteSop(recipe,sopCat);}}
                                  style={{display:"flex",alignItems:"center",gap:9,width:"100%",padding:"9px 11px",borderRadius:8,
                                    border:"none",background:"transparent",color:K.textBody,fontSize:13,cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                                  <Icon name="trash" size={15}/>{T2("Delete")}
                                </button>
                              </>)}
                            </div>
                          </>)}
                        </div>
                      ):<span/>}
                      {/* A real button, not decoration: it looks like the way in,
                          so it has to be one. */}
                      <button className="kh-sopgo kh-rip" onPointerDown={ripple} title={T2("Open")}
                        onClick={e=>{e.stopPropagation();setSopRecipe(recipe);}}
                        style={{width:32,height:32,borderRadius:"50%",flexShrink:0,padding:0,cursor:"pointer",
                          background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.brand,
                          display:"flex",alignItems:"center",justifyContent:"center",
                          transition:"background .16s, color .16s"}}>
                        <Icon name="chevronR" size={15} strokeWidth={2.3}/>
                      </button>
                    </div>
                  )}
                </div>);
              }
              return(
              <div>
                {/* "All Categories" goes in the page header plate, the same
                    slot "Back to Recipes" uses one level deeper — the way out
                    of a screen belongs on the screen's title row, not mixed in
                    with the tools that act on what is inside it. The two are
                    mutually exclusive (this branch runs only when no recipe is
                    open), so the slot never holds both. */}
                {hdrSlot&&createPortal((
                  <button className="kh-btn kh-rip" onPointerDown={ripple}
                    onClick={()=>{setSopCat(null);setSopSearch("");setSopNoStepsOnly(false);setSopBulkMode(false);setSopSelected(new Set());}}
                    style={{display:"inline-flex",alignItems:"center",gap:9,padding:"11px 18px",borderRadius:K.rPill,
                      background:"#FFFFFF",border:`1px solid ${K.hdrChipLine}`,boxShadow:K.shadowCard,
                      color:K.hdrMetaStrong,fontSize:14,fontWeight:600,cursor:"pointer",fontFamily:K.fontBody,whiteSpace:"nowrap"}}>
                    <Icon name="chevronL" size={16} strokeWidth={2.1}/>{T2("All Categories")}
                  </button>
                ), hdrSlot)}
                {/* Toolbar — Select on the left, Sort on the right. */}
                <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:16,flexWrap:"wrap"}}>
                  {canEditSops&&allR.length>0&&(
                    <button className="kh-btn kh-rip" onPointerDown={ripple}
                      onClick={()=>{setSopBulkMode(p=>!p);setSopSelected(new Set());}}
                      style={{display:"inline-flex",alignItems:"center",gap:9,padding:"12px 18px",borderRadius:K.rPill,
                        background:sopBulkMode?K.brand:K.cardWarm,border:`1px solid ${sopBulkMode?K.brand:K.cardWarmLine}`,
                        boxShadow:K.shadowCard,color:sopBulkMode?"#FFFFFF":K.textBody,fontSize:14,fontWeight:600,
                        cursor:"pointer",fontFamily:K.fontBody,whiteSpace:"nowrap"}}>
                      <Icon name={sopBulkMode?"close":"listCheck"} size={16} strokeWidth={2}/>
                      {sopBulkMode?T2("Cancel"):T2("Select")}
                    </button>
                  )}
                  {sopBulkMode&&(
                    <div style={{display:"flex",alignItems:"center",gap:10,padding:"7px 10px 7px 16px",borderRadius:K.rPill,
                      background:K.brandBg,border:`1px solid ${K.brandBorder}`,boxSizing:"border-box",flexWrap:"wrap"}}>
                      <span style={{fontSize:13,color:K.brandText,fontWeight:700}}>{sopSelected.size} {T2("selected")}</span>
                      <select value={sopBulkTarget} onChange={e=>setSopBulkTarget(e.target.value)} disabled={sopSelected.size===0}
                        style={{padding:"7px 10px",borderRadius:K.rSm,border:`1px solid ${K.brandBorder}`,fontSize:12.5,
                          color:K.text,background:K.surface,cursor:sopSelected.size===0?"default":"pointer",fontFamily:K.fontBody}}>
                        <option value="">{T2("Move to…")}</option>
                        {safeArr(RECIPE_DB.cats).filter(c=>c.id!==sopCat).map(c=><option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
                      </select>
                      <KButton variant="brand" size="sm" icon="check" disabled={sopSelected.size===0||!sopBulkTarget}
                        onClick={()=>{const chosen=allR.filter(r=>sopSelected.has(r.id!=null?r.id:r.n));moveRecipesBulk(chosen,sopCat,sopBulkTarget);}}
                        style={{borderRadius:K.rPill,padding:"9px 16px"}}>{T2("Move")}</KButton>
                    </div>
                  )}
                  {/* Search and Add Recipe moved down here with the header band
                      gone. Losing them entirely would have cost a 40-recipe
                      category its only filter and admins their only way to add
                      one. */}
                  <div style={{position:"relative",flex:"1 1 240px",minWidth:200,maxWidth:460}}>
                    <span style={{position:"absolute",left:18,top:"50%",transform:"translateY(-50%)",color:K.textFaint,display:"flex",pointerEvents:"none"}}>
                      <Icon name="search" size={17} strokeWidth={1.9}/>
                    </span>
                    <input value={sopSearch} onChange={e=>setSopSearch(e.target.value)}
                      placeholder={`${T2("Search in")} ${T2(safeArr(RECIPE_DB.cats).find(c=>c.id===sopCat)?.name||T2("this category"))}…`}
                      style={{width:"100%",padding:"12px 16px 12px 46px",borderRadius:K.rPill,border:`1px solid ${K.cardWarmLine}`,
                        fontSize:14,color:K.text,background:"#FFFFFF",boxSizing:"border-box",
                        boxShadow:K.shadowCard,fontFamily:K.fontBody,outline:"none"}}/>
                  </div>
                  {/* Quick filter for recipes with no cooking procedure (SOP)
                      documented at all — the thing this tab exists to catch.
                      Hidden once there's nothing left to find, unless it's the
                      very thing keeping the list down to zero. */}
                  {(noStepsCount>0||sopNoStepsOnly)&&(
                    <button className="kh-btn kh-rip" onPointerDown={ripple}
                      onClick={()=>setSopNoStepsOnly(p=>!p)}
                      title={T2("Show only recipes with no SOP steps")}
                      style={{display:"inline-flex",alignItems:"center",gap:7,padding:"12px 16px",borderRadius:K.rPill,
                        background:sopNoStepsOnly?K.warn:K.warnBg,border:`1px solid ${K.warnBorder}`,boxShadow:K.shadowCard,
                        color:sopNoStepsOnly?"#FFFFFF":K.warn,fontSize:13.5,fontWeight:600,cursor:"pointer",
                        fontFamily:K.fontBody,whiteSpace:"nowrap"}}>
                      <Icon name="alert" size={15} strokeWidth={2.1}/>{T2("No SOP / steps")}
                      <span style={{fontSize:11.5,fontWeight:700,padding:"1px 7px",borderRadius:999,
                        background:sopNoStepsOnly?"rgba(255,255,255,.3)":"#FFFFFF",color:sopNoStepsOnly?"#FFFFFF":K.warn}}>{noStepsCount}</span>
                    </button>
                  )}
                  <div style={{marginLeft:"auto",display:"flex",gap:10,flexShrink:0}}>
                    {sortMenu()}
                    {canEditSops&&(
                      <KButton variant="brand" icon="plus" onClick={()=>openSopAdd(sopCat)}
                        style={{padding:"12px 18px",borderRadius:K.rPill,fontSize:14}}>{T2("Add Recipe")}</KButton>
                    )}
                  </div>
                </div>
                {bgR.length>0&&<>
                  <div style={{display:"flex",alignItems:"center",gap:9,margin:"2px 2px 10px"}}>
                    <span style={{...type.label,fontSize:11,color:K.warn}}>{T2("Base gravies")}</span>
                    <span style={{fontSize:12,fontWeight:700,color:K.textFaint}}>{bgR.length}</span>
                    <span style={{flex:1,height:1,background:K.cardWarmLine,minWidth:10}}/>
                  </div>
                  <div className="kh-soprows" style={{marginBottom:20}}>
                    {bgR.map((r,ri)=>RecipeCard({recipe:r, ri, isBg:true}))}
                  </div>
                </>}
                {nrmR.length>0&&<>
                  {bgR.length>0&&<div style={{display:"flex",alignItems:"center",gap:9,margin:"2px 2px 10px"}}>
                    <span style={{...type.label,fontSize:11,color:K.hdrMeta}}>{T2("Recipes")}</span>
                    <span style={{fontSize:12,fontWeight:700,color:K.textFaint}}>{nrmR.length}</span>
                    <span style={{flex:1,height:1,background:K.cardWarmLine,minWidth:10}}/>
                  </div>}
                  <div className="kh-soprows">
                    {nrmR.map((r,ri)=>RecipeCard({recipe:r, ri, isBg:false}))}
                  </div>
                </>}
                {allR.length===0&&(
                  <div className="kh-cardart-sm" style={{padding:"38px 18px",textAlign:"center",backgroundColor:K.cardWarm,
                    border:`1px solid ${K.cardWarmLine}`,borderRadius:18,boxShadow:K.shadowCard}}>
                    <div style={{color:K.textFaint,display:"flex",justifyContent:"center",marginBottom:10}}><Icon name="book" size={26} strokeWidth={1.6}/></div>
                    <div style={{fontSize:15,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle}}>{(sopSearch||sopNoStepsOnly)?T2("No matches"):T2("No recipes yet")}</div>
                    <div style={{fontSize:13,color:K.hdrMeta,marginTop:4}}>
                      {sopNoStepsOnly?T2("Every recipe here has SOP steps"):sopSearch?T2("Nothing in this category matches your search"):T2("Add the first recipe to this category")}
                    </div>
                  </div>
                )}
              </div>);
            })()
          ):(
            <div>
              {/* "Back to Recipes" lives in the page header plate, not above the
                  card, so the screen title row carries the one way out. It is
                  portalled into the shell's header slot: the slot's DOM node is
                  looked up after mount, since on the first render the shell has
                  not committed it yet. */}
              {hdrSlot&&createPortal((
                <button className="kh-btn kh-rip" onPointerDown={ripple}
                  onClick={()=>{setSopRecipe(null);setEditingSteps(false);setSopModal(null);setIngModal(null);}}
                  style={{display:"inline-flex",alignItems:"center",gap:9,padding:"11px 18px",borderRadius:K.rPill,
                    background:"#FFFFFF",border:`1px solid ${K.hdrChipLine}`,boxShadow:K.shadowCard,
                    color:K.hdrMetaStrong,fontSize:14,fontWeight:600,cursor:"pointer",fontFamily:K.fontBody,whiteSpace:"nowrap"}}>
                  <Icon name="chevronL" size={16} strokeWidth={2.1}/>{T2("Back to Recipes")}
                </button>
              ), hdrSlot)}
              <div>
                {/* The header sits on its own plate, like the panels below it.
                    Without a photograph to give it weight it read as floating
                    text on the page artwork. */}
                <div className="kh-cardart-sm" style={{display:"flex",justifyContent:"space-between",alignItems:"center",
                  gap:18,marginBottom:editingSteps?0:16,flexWrap:"wrap",padding:"20px 22px",
                  // While editing, this plate and the step list below it are one
                  // sheet: the bottom corners square off and the card under it
                  // drops its top border so the seam disappears.
                  borderRadius:editingSteps?"20px 20px 0 0":20,
                  backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard}}>
                  <div style={{flex:"1 1 320px",minWidth:0,display:"flex",gap:18,alignItems:"center"}}>
                    {/* The tile: an uploaded photo if there is one, otherwise
                        the monogram. The monogram stays the default so no dish
                        needs an image to look finished, and the category emoji
                        keeps its corner - it is the one badge carrying meaning.
                        Admins get a second corner control to set or clear it. */}
                    {(()=>{
                      const catObjSop=safeArr(RECIPE_DB.cats).find(c=>c.id===sopCat);
                      const tintSop=SOP_TINTS[Math.max(0,safeArr(RECIPE_DB.recipes[sopCat]).findIndex(r=>r.n===sopRecipe.n))%SOP_TINTS.length];
                      const photo=recipePhoto(sopRecipe);
                      const isAdmin=canEditSops;
                      return (
                      <span style={{position:"relative",width:88,height:88,borderRadius:22,flexShrink:0,
                        background:`linear-gradient(145deg, ${tintSop} 0%, rgba(255,255,255,.75) 130%)`,
                        boxShadow:`inset 0 0 0 1px rgba(255,255,255,.75), 0 6px 16px rgba(28,61,43,.10)`,
                        display:"flex",alignItems:"center",justifyContent:"center",overflow:"hidden"}}>
                        {photo
                          ? <img src={photo} alt="" style={{width:"100%",height:"100%",objectFit:"cover",display:"block"}}
                              // A dead URL would otherwise leave an empty tile with
                              // no hint that a photo was ever meant to be here.
                              onError={e=>{e.currentTarget.style.display="none";}}/>
                          : <span style={{fontFamily:K.fontDisplay,fontSize:40,fontWeight:600,color:K.brand,opacity:.9,lineHeight:1}}>
                              {(recipeNameOf(sopRecipe, lang)||"?").trim().charAt(0).toUpperCase()}
                            </span>}
                        {photoBusy&&(
                          <span style={{position:"absolute",inset:0,background:"rgba(251,250,245,.8)",color:K.brand,
                            display:"flex",alignItems:"center",justifyContent:"center"}}>
                            <Icon name="refresh" size={22} strokeWidth={2}/>
                          </span>
                        )}
                        {catObjSop?.icon&&!isAdmin&&(
                          <span style={{position:"absolute",right:-6,bottom:-6,width:30,height:30,borderRadius:"50%",
                            background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,
                            display:"flex",alignItems:"center",justifyContent:"center",fontSize:15,lineHeight:1}}>{catObjSop.icon}</span>
                        )}
                      </span>);
                    })()}
                    {canEditSops&&(
                      // Outside the tile, not inside it: the tile has
                      // overflow:hidden so the photo can be clipped round, and a
                      // control placed inside would be clipped with it.
                      <span style={{display:"flex",flexDirection:"column",gap:7,marginLeft:-20,marginTop:38,zIndex:2,flexShrink:0}}>
                        <label title={recipePhoto(sopRecipe)?T2("Replace photo"):T2("Upload photo")}
                          className="kh-rip kh-pressrow" onPointerDown={ripple}
                          style={{width:32,height:32,borderRadius:"50%",background:"#FFFFFF",cursor:photoBusy?"progress":"pointer",
                            border:`1px solid ${K.brandBorder}`,color:K.brand,boxShadow:K.shadowCard,
                            display:"flex",alignItems:"center",justifyContent:"center"}}>
                          <Icon name="store" size={15} strokeWidth={1.9}/>
                          <input type="file" accept="image/*" disabled={photoBusy} style={{display:"none"}}
                            onChange={e=>{const f=e.target.files?.[0]; e.target.value=""; if(f) saveRecipePhoto(sopRecipe,sopCat,f);}}/>
                        </label>
                        {recipePhoto(sopRecipe)&&(
                          <button onClick={()=>setResetModal({tone:"danger",icon:"trash",
                            title:T2("Remove this photo?"),
                            body:T2("The recipe goes back to showing its monogram."),
                            confirmLabel:T2("Remove photo"),
                            onConfirm:()=>{setResetModal(null);saveRecipePhoto(sopRecipe,sopCat,null);}})}
                            title={T2("Remove photo")} className="kh-rip" onPointerDown={ripple} disabled={photoBusy}
                            style={{width:32,height:32,borderRadius:"50%",background:K.dangerBg,cursor:"pointer",padding:0,
                              border:`1px solid ${K.dangerBorder}`,color:K.danger,boxShadow:K.shadowCard,
                              display:"flex",alignItems:"center",justifyContent:"center"}}>
                            <Icon name="trash" size={14}/>
                          </button>
                        )}
                      </span>
                    )}
                  <div style={{flex:1,minWidth:0}}>
                    {editingSteps?(
                      // Editing steps shows the recipe's identity as chips, not
                      // as four form fields. Name, sub-label, category and the
                      // base-gravy flag are edited in the recipe dialog; putting
                      // them here too meant two places to change one thing.
                      (()=>{
                        const catObjEd=safeArr(RECIPE_DB.cats).find(c=>c.id===(sopForm.catId||sopCat));
                        const nStepsEd=safeArr(sopForm.steps).length;
                        const chip={display:"inline-flex",alignItems:"center",gap:6,fontSize:13,fontWeight:600,
                          lineHeight:1.2,color:K.hdrMeta};
                        const dot=<span style={{color:K.textFaint}}>·</span>;
                        return(<>
                          <div style={{...type.pageTitle,fontSize:27,color:K.hdrTitle,overflowWrap:"anywhere"}}>
                            {sopForm.name||T2("Untitled recipe")}
                          </div>
                          <div style={{display:"flex",alignItems:"center",gap:10,marginTop:7,flexWrap:"wrap"}}>
                            {catObjEd&&<span style={chip}><Icon name="utensils" size={14} strokeWidth={1.9}/>{T2(catObjEd.name)}</span>}
                            {catObjEd&&dot}
                            <span style={chip}><Icon name="listCheck" size={14} strokeWidth={1.9}/>{nStepsEd} {nStepsEd===1?T2("step"):T2("steps")}</span>
                            {!!sopForm.bg&&<>{dot}<span style={{...chip,color:K.warn}}><Icon name="layers" size={14} strokeWidth={1.9}/>{T2("Base gravy")}</span></>}
                            {sopForm.sub&&<>{dot}<span style={{...chip,color:K.danger}}><Icon name="flame" size={14} strokeWidth={1.9}/>{sopForm.sub}</span></>}
                          </div>
                        </>);
                      })()
                    ):(
                      (()=>{
                        const catObjSop=safeArr(RECIPE_DB.cats).find(c=>c.id===sopCat);
                        const nSteps=safeArr(sopRecipe.steps).length;
                        // Every fact gets the same chip treatment. The old line
                        // mixed plain dot-separated text with one loud pill, and
                        // the pill's larger box threw the baseline out.
                        const chip={display:"inline-flex",alignItems:"center",gap:6,padding:"5px 11px",borderRadius:K.rPill,
                          fontSize:12.5,fontWeight:600,lineHeight:1.2,background:"#FFFFFF",
                          border:`1px solid ${K.cardWarmLine}`,color:K.hdrMeta};
                        return(<>
                          {catObjSop&&<div style={{...type.label,fontSize:10.5,color:K.sbGold,marginBottom:3}}>{T2(catObjSop.name)}</div>}
                          <div style={{...type.pageTitle,fontSize:29,color:K.hdrTitle,overflowWrap:"anywhere"}}>{recipeNameOf(sopRecipe, lang)}</div>
                          <div style={{display:"flex",alignItems:"center",gap:8,marginTop:9,flexWrap:"wrap"}}>
                            <span style={chip}><Icon name="listCheck" size={13} strokeWidth={2}/>{nSteps} {nSteps===1?T2("step"):T2("steps")}</span>
                            {sopRecipe.sub&&<span style={chip}>{sopRecipe.sub}</span>}
                            {!!sopRecipe.bg&&<span style={{...chip,background:K.warnBg,color:K.warn,border:`1px solid ${K.warnBorder}`,
                              fontSize:11,fontWeight:700,letterSpacing:".4px",textTransform:"uppercase"}}>
                              <Icon name="utensils" size={12} strokeWidth={2}/>{T2("Base gravy")}</span>}
                          </div>
                        </>);
                      })()
                    )}
                  </div>
                  </div>
                  {canEditSops&&(
                    <div style={{display:"flex",gap:10,flexShrink:0,flexWrap:"wrap"}}>
                      {!editingSteps?(
                        <>
                          {/* Delete and Move to… live on the card's own "..."
                              menu in the grid view now — keeping them here too
                              was the same two actions offered twice. */}
                          <KButton icon="note" onClick={()=>{openSopEdit(sopRecipe,sopCat);setEditingSteps(true);}}
                            style={{padding:"12px 18px",borderRadius:K.rPill,fontSize:14,background:K.cardWarm,borderColor:K.cardWarmLine}}>{T2("Edit")}</KButton>
                        </>
                      ):(
                        <>
                          {/* No "Preview": leaving the editor without saving
                              discards the edits, so a button that looked like a
                              harmless look-ahead would lose work. Cancel says
                              what it does. */}
                          <KButton icon="close" onClick={()=>{setEditingSteps(false);setSopModal(null);}}
                            style={{padding:"13px 20px",borderRadius:K.rPill,fontSize:14,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Cancel")}</KButton>
                          <KButton variant="brand" icon="check" onClick={()=>{saveSop();setEditingSteps(false);}}
                            style={{padding:"13px 24px",borderRadius:K.rPill,fontSize:14}}>{T2("Save changes")}</KButton>
                        </>
                      )}
                    </div>
                  )}
                </div>
                {/* Consumption Profile card — shown to everyone when a
                    profile exists (useful info on its own), but only admins
                    get the empty "not set" state, since they're the only ones
                    who'd do anything about it. */}
                {!editingSteps&&(dishCp||canEditSops)&&(
                  <div className="kh-cardart-sm" style={{marginBottom:16,borderRadius:18,backgroundColor:K.cardWarm,
                    border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,padding:"16px 20px"}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                      <span style={{display:"flex",alignItems:"center",gap:10,minWidth:0}}>
                        <span style={{color:K.sbGold,display:"flex",flexShrink:0}}><Icon name="chart" size={19} strokeWidth={1.8}/></span>
                        <span style={{minWidth:0}}>
                          <span style={{display:"block",fontSize:15,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle}}>{T2("Consumption Profile")}</span>
                          <span style={{display:"block",fontSize:12.5,color:K.hdrMeta,marginTop:2}}>{T2("Feeds the per-dish yield model")}</span>
                        </span>
                      </span>
                      {canEditSops&&(
                        // Disabled while the initial fetch for this dish is
                        // still in flight — opening the modal before it
                        // resolves would open with a blank form that still
                        // reads as "Add", and saving it would overwrite a
                        // real, already-saved profile with those blank values.
                        <KButton icon="pencil" disabled={dishCpLoading} onClick={()=>openCpModal(dishCp)}
                          style={{padding:"10px 16px",borderRadius:K.rPill,fontSize:13,background:"#FFFFFF",borderColor:K.cardWarmLine,
                            opacity:dishCpLoading?.55:1,cursor:dishCpLoading?"default":"pointer"}}>
                          {dishCpLoading?T2("Loading…"):dishCp?T2("Edit"):T2("Add")}
                        </KButton>
                      )}
                    </div>
                    {dishCp?(()=>{
                      const roleObj=DISH_ROLES.find(r=>r.value===dishCp.role);
                      const chip={display:"inline-flex",alignItems:"center",gap:6,padding:"5px 11px",borderRadius:K.rPill,
                        fontSize:12.5,fontWeight:600,lineHeight:1.2,background:"#FFFFFF",
                        border:`1px solid ${K.cardWarmLine}`,color:K.hdrMeta};
                      return(
                        <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:12}}>
                          {roleObj&&<span style={chip}>{roleObj.label.split(" (")[0]}</span>}
                          {dishCp.pct_consumption!=null&&<span style={chip}>{T2("% consumption")}: {dishCp.pct_consumption}%</span>}
                          {dishCp.nonveg_menu_offset!=null&&dishCp.nonveg_menu_offset!==1&&<span style={chip}>{T2("Non-veg offset")} (β): {dishCp.nonveg_menu_offset}</span>}
                          {dishCp.base_rate!=null&&<span style={chip}>{T2("Base rate")}: {dishCp.base_rate}{dishCp.base_rate_unit==="pieces"?" "+T2("pieces"):dishCp.base_rate_unit}/{T2("guest")}</span>}
                        </div>
                      );
                    })():(
                      <div style={{fontSize:12.5,color:K.textFaint,marginTop:10}}>
                        {T2("Not set yet — add a role, % consumption and base rate to include this dish in yield calculations.")}
                      </div>
                    )}
                  </div>
                )}
                {cpModal&&createPortal((
                  <div onClick={()=>setCpModal(null)} style={{position:"fixed",inset:0,zIndex:9999,background:K.modalScrim,
                    display:"flex",alignItems:"flex-start",justifyContent:"center",padding:"28px 20px",overflowY:"auto"}}>
                    <div onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true"
                      style={{position:"relative",background:K.modalBg,border:`1px solid ${K.modalLine}`,borderRadius:K.modalRadius,
                        boxShadow:K.shadowLift,maxWidth:560,width:"100%",overflow:"hidden"}}>
                      <div style={{padding:"22px 24px 0",display:"flex",alignItems:"center",gap:16}}>
                        <span style={{width:52,height:52,borderRadius:16,flexShrink:0,background:K.brandBg,color:K.brand,
                          border:`1px solid ${K.brandBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                          <Icon name="chart" size={24} strokeWidth={1.7}/>
                        </span>
                        <span style={{minWidth:0,flex:1}}>
                          <span style={{display:"block",...type.sectionHead,fontSize:21,color:K.hdrTitle}}>{T2("Consumption Profile")}</span>
                          <span style={{display:"block",fontSize:13,color:K.hdrMeta,marginTop:2,overflowWrap:"anywhere"}}>{recipeNameOf(sopRecipe,lang)}</span>
                        </span>
                        <button onClick={()=>setCpModal(null)} aria-label={T2("Cancel")} style={{width:36,height:36,borderRadius:K.rPill,flexShrink:0,
                          background:K.surface,border:`1px solid ${K.modalLine}`,color:K.textMuted,cursor:"pointer",padding:0,
                          display:"flex",alignItems:"center",justifyContent:"center"}}>
                          <Icon name="close" size={16} strokeWidth={2.1}/>
                        </button>
                      </div>
                      <div style={{padding:"20px 24px 24px"}}>
                        {(()=>{
                          const lbl={display:"block",fontSize:14,fontWeight:700,color:K.hdrTitle,marginBottom:8};
                          const field={display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:14,
                            border:`1px solid ${K.line}`,overflow:"hidden"};
                          const pre={display:"flex",alignItems:"center",padding:"0 12px",color:K.textFaint,
                            borderRight:`1px solid ${K.lineSoft}`,alignSelf:"stretch"};
                          const inp={flex:1,minWidth:0,padding:"14px 14px",border:"none",outline:"none",background:"transparent",
                            fontSize:15,color:K.text,fontFamily:K.fontBody};
                          return(<>
                            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))",gap:16,marginBottom:16}}>
                              <div>
                                <label style={lbl}>{T2("Role")}</label>
                                <div style={field}>
                                  <span style={pre}><Icon name="layers" size={17} strokeWidth={1.8}/></span>
                                  <select className="kh-select" value={cpModal.cpRole} onChange={e=>{
                                    const role=e.target.value;
                                    setCpModal(p=>{
                                      const next={...p,cpRole:role};
                                      if(ROLE_DEFAULT_OFFSET[role]!=null&&(p.cpOffset===""||p.cpOffset==="1")) next.cpOffset=String(ROLE_DEFAULT_OFFSET[role]);
                                      return next;
                                    });
                                  }} style={{...inp,cursor:"pointer"}}>
                                    <option value="">{T2("— None —")}</option>
                                    {DISH_ROLES.map(r=><option key={r.value} value={r.value}>{T2(r.label)}</option>)}
                                  </select>
                                </div>
                              </div>
                              <div>
                                <label style={lbl}>{T2("% consumption (guests who take it)")}</label>
                                <div style={field}>
                                  <span style={pre}><Icon name="chart" size={17} strokeWidth={1.8}/></span>
                                  <input type="number" min="0" max="100" value={cpModal.cpPct}
                                    onChange={e=>{const v=e.target.value;setCpModal(p=>({...p,cpPct:v}));}}
                                    placeholder={T2("e.g. 65")} style={inp}/>
                                </div>
                              </div>
                            </div>
                            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))",gap:16,marginBottom:10}}>
                              <div style={{minWidth:0}}>
                                <label style={lbl}>{T2("Non-veg menu offset (β)")}</label>
                                <div style={field}>
                                  <span style={pre}><Icon name="sliders" size={17} strokeWidth={1.8}/></span>
                                  <input type="number" min="0" step="0.05" value={cpModal.cpOffset}
                                    onChange={e=>{const v=e.target.value;setCpModal(p=>({...p,cpOffset:v}));}}
                                    placeholder="1.0" style={inp}/>
                                </div>
                              </div>
                              {/* This modal is narrower than the Add/Edit SOP
                                  dialog this layout was copied from (560px vs
                                  760px) — without an explicit min-width:0 a
                                  grid item won't shrink past its content's own
                                  intrinsic size, so the Unit <select> forced
                                  this column wider than its 1fr share and got
                                  clipped by the modal's own overflow:hidden. */}
                              <div style={{display:"grid",gridTemplateColumns:"minmax(0,2fr) minmax(90px,1fr)",gap:10,minWidth:0}}>
                                <div style={{minWidth:0}}>
                                  <label style={lbl}>{T2("Base rate (per guest)")}</label>
                                  <div style={field}>
                                    <span style={pre}><Icon name="utensils" size={17} strokeWidth={1.8}/></span>
                                    <input type="number" min="0" step="0.1" value={cpModal.cpBaseRate}
                                      onChange={e=>{const v=e.target.value;setCpModal(p=>({...p,cpBaseRate:v}));}}
                                      placeholder={T2("not yet calibrated")} style={inp}/>
                                  </div>
                                </div>
                                <div style={{minWidth:0}}>
                                  <label style={lbl}>{T2("Unit")}</label>
                                  <div style={{...field,padding:"0 10px"}}>
                                    <select className="kh-select" value={cpModal.cpBaseRateUnit}
                                      onChange={e=>{const v=e.target.value;setCpModal(p=>({...p,cpBaseRateUnit:v}));}}
                                      style={{...inp,padding:"14px 0",cursor:"pointer"}}>
                                      <option value="g">{T2("grams")}</option>
                                      <option value="pieces">{T2("pieces")}</option>
                                      <option value="ml">{T2("ml")}</option>
                                    </select>
                                  </div>
                                </div>
                              </div>
                            </div>
                            <div style={{fontSize:11,color:K.textFaint,marginBottom:20}}>{T2("Applied to non-veg guests' consumption of this dish when the function also serves non-veg. 1.0 = no reduction (e.g. a staple); lower = more displaced by non-veg alternatives.")}</div>
                          </>);
                        })()}
                        <div style={{display:"flex",justifyContent:"flex-end",gap:10}}>
                          <KButton icon="close" onClick={()=>setCpModal(null)}
                            style={{padding:"12px 20px",borderRadius:K.rPill,fontSize:14,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Cancel")}</KButton>
                          <KButton variant="brand" icon="check" onClick={saveCpModal}
                            style={{padding:"12px 22px",borderRadius:K.rPill,fontSize:14}}>{T2("Save")}</KButton>
                        </div>
                      </div>
                    </div>
                  </div>
                ),document.body)}
                {/* Ingredient count + actions. Defined once here and rendered
                    inside whichever panel is showing, rather than as a strip
                    floating above them: three pills on the page background had
                    nothing to belong to. */}
                {!editingSteps&&(()=>{const fallbackIng=!sopRecipe.ingredients?.items?.length&&getIngrForDish?getIngrForDish(sopRecipe.n,500):null;
                const nIngNow=sopRecipe.ingredients?.items?.length>0
                  ? sopRecipe.ingredients.items.filter(i=>!i.isSection).length
                  : (fallbackIng?fallbackIng.length:0);
                const ingActions=(
                  <span style={{display:"inline-flex",alignItems:"center",gap:9,flexWrap:"wrap"}}>
                    <span style={{display:"inline-flex",alignItems:"center",gap:7,padding:"6px 12px",borderRadius:K.rPill,
                      background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,
                      fontSize:12.5,fontWeight:700,color:K.hdrMeta,whiteSpace:"nowrap"}}>
                      <Icon name="utensils" size={13} strokeWidth={2}/>
                      {nIngNow>0?`${nIngNow} ${T2("ingredients")}`:T2("No ingredients")}
                      {!!fallbackIng&&` (${T2("legacy")})`}
                    </span>
                    {canEditSops&&!ingModal&&(<>
                      <KButton size="sm" icon="note" onClick={()=>{openIngEditor(sopRecipe,sopCat);}}
                        style={{padding:"8px 14px",borderRadius:K.rPill,fontSize:13,background:"#FFFFFF",borderColor:K.cardWarmLine}}>
                        {sopRecipe.ingredients?.items?.length>0?T2("Edit"):T2("Add")}
                      </KButton>
                      <KButton size="sm" icon="box" onClick={()=>setCsvImport({recipe:sopRecipe,catId:sopCat,recipeName:sopRecipe.n,basePax:sopRecipe.ingredients?.base_pax||300,currentCount:sopRecipe.ingredients?.items?.length||0,parsedItems:null,warnings:[]})}
                        style={{padding:"8px 14px",borderRadius:K.rPill,fontSize:13,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Import CSV")}</KButton>
                    </>)}
                  </span>
                );
                return(<>
                {/* Inline ingredient table (read-only) */}
                {(ingModal?.recipeName===sopRecipe.n)?(
                  <div className="kh-cardart-sm" style={{marginBottom:16,borderRadius:22,backgroundColor:K.cardWarm,
                    border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,overflow:"hidden"}}>
                    <div style={{padding:"18px 20px",display:"flex",justifyContent:"space-between",alignItems:"center",gap:14,flexWrap:"wrap"}}>
                      <span style={{display:"flex",alignItems:"center",gap:14,minWidth:0}}>
                        {/* Leaves the editor. Discarding is guarded below, so this
                            is only a way back when nothing has changed. */}
                        <button className="kh-btn kh-rip" onPointerDown={ripple} title={T2("Close editor")}
                          onClick={()=>{ if(ingDirty){askDiscardIng();return;} setIngModal(null); }}
                          style={{width:40,height:40,borderRadius:"50%",flexShrink:0,background:"#FFFFFF",
                            border:`1px solid ${K.cardWarmLine}`,color:K.textBody,cursor:"pointer",
                            display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>
                          <Icon name="chevronL" size={18} strokeWidth={2.1}/>
                        </button>
                        <span style={{width:46,height:46,borderRadius:14,flexShrink:0,background:K.brandBg,color:K.brand,
                          border:`1px solid ${K.brandBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                          <Icon name="box" size={23} strokeWidth={1.8}/>
                        </span>
                        <span style={{minWidth:0}}>
                          <span style={{display:"block",...type.pageTitle,fontSize:24,color:K.hdrTitle}}>
                            {T2("Editing")} <span style={{color:K.textFaint,fontWeight:400}}>·</span> {ingForm.base_pax||300} {T2("pax anchor")}
                          </span>
                          <span style={{display:"block",fontSize:13,color:K.hdrMeta,marginTop:2}}>{T2("Add, edit or update ingredients for this recipe")}</span>
                        </span>
                      </span>
                      <span style={{display:"inline-flex",alignItems:"center",gap:7,padding:"9px 16px",borderRadius:K.rPill,flexShrink:0,
                        background:ingDirty?K.warnBg:"#FFFFFF",border:`1px solid ${ingDirty?K.warnBorder:K.cardWarmLine}`,
                        fontSize:13,fontWeight:700,color:ingDirty?K.warn:K.hdrMeta}}>
                        {ingDirty&&<Icon name="alert" size={13} strokeWidth={2.2}/>}
                        {ingForm.items.length} {T2("items")}{ingDirty?" · "+T2("unsaved"):""}
                      </span>
                    </div>
                    <div style={{overflowX:"auto"}}>
                      <table style={{borderCollapse:"collapse",fontSize:13,width:"100%",background:"#FFFFFF"}}>
                        <thead><tr>
                          {(()=>{const th={padding:"12px 10px",fontSize:11.5,fontWeight:700,letterSpacing:".5px",
                            textTransform:"uppercase",color:K.hdrMeta,background:K.surfaceAlt,
                            borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`,whiteSpace:"nowrap"};
                          return(<>
                            <th style={{...th,textAlign:"center",width:52}}>#</th>
                            <th style={{...th,textAlign:"left",minWidth:190}}>{T2("Ingredient")}</th>
                            <th style={{...th,textAlign:"left",minWidth:130}}>{T2("Hindi")}</th>
                            <th style={{...th,textAlign:"left",minWidth:96}}>{T2("Unit")}</th>
                            <th style={{...th,textAlign:"center",minWidth:110}}>{T2("Qty")} @ {ingForm.base_pax||300}</th>
                            <th style={{...th,textAlign:"left",minWidth:130}}>{T2("Notes")}</th>
                            <th style={{...th,textAlign:"center",width:96}}>{T2("Actions")}</th>
                          </>);})()}
                        </tr></thead>
                        <tbody>
                          {ingForm.items.map((item,idx)=>{
                            if (item.isSection) return (
                              // A section is a heading inside the list, so it
                              // gets a band rather than a row of fields wearing
                              // the same white as the ingredients under it.
                              <tr key={idx} data-dragrow onDragOver={e=>e.preventDefault()} onDrop={()=>ingReorderTo(idx)}
                                style={{background:K.brandBg,opacity:ingDragIdx===idx?0.4:1,transition:"opacity .12s ease"}}>
                                <td colSpan={6} style={{padding:"10px 10px 10px 13px",borderTop:`1px solid ${K.brandBorder}`,
                                  borderBottom:`1px solid ${K.brandBorder}`,borderLeft:`3px solid ${K.brand}`}}>
                                  <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"}}>
                                    <span style={{...type.label,fontSize:10,color:K.brandText,flexShrink:0}}>{T2("Section")}</span>
                                    <input value={item.name} onChange={e=>ingUpdateItem(idx,"name",e.target.value)}
                                      placeholder={T2("Section name")}
                                      style={{width:200,padding:"9px 12px",borderRadius:10,border:`1px solid ${K.brandBorder}`,
                                        fontSize:13.5,fontWeight:700,color:K.hdrTitle,background:"#FFFFFF",boxSizing:"border-box",
                                        fontFamily:K.fontBody,outline:"none"}}/>
                                    <input value={item.hi||""} onChange={e=>ingUpdateItem(idx,"hi",e.target.value)}
                                      placeholder="हिन्दी"
                                      style={{width:150,padding:"9px 12px",borderRadius:10,border:`1px solid ${K.brandBorder}`,
                                        fontSize:14,fontWeight:600,color:K.text,background:"#FFFFFF",boxSizing:"border-box",
                                        fontFamily:K.fontBody,outline:"none"}}/>
                                    {/* Units sit inside their fields, the same way
                                        the recipe-level yield editor does it. */}
                                    <span style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}
                                      title={`${T2("Section yield at")} ${ingForm.base_pax||300} pax`}>
                                      <span style={{...type.label,fontSize:10,color:K.brandText}}>{T2("Yield")}</span>
                                      {[["kg","0.1",item.yield?.kg,"20"],["pcs","1",item.yield?.pcs,"400"]].map(([u,step,val,ph])=>(
                                        <span key={u} style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:10,
                                          border:`1px solid ${K.brandBorder}`,overflow:"hidden",width:118}}>
                                          <input type="number" step={step} value={val??""}
                                            onChange={e=>{const v=e.target.value===""?null:Number(e.target.value);ingUpdateItem(idx,"yield",{...(item.yield||{}),[u]:v});}}
                                            placeholder={ph}
                                            style={{flex:1,minWidth:0,padding:"9px 0 9px 12px",border:"none",outline:"none",background:"transparent",
                                              fontSize:14,fontWeight:700,color:K.text,fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums"}}/>
                                          <span style={{padding:"0 12px 0 6px",fontSize:12.5,fontWeight:700,color:K.textFaint}}>{u}</span>
                                        </span>
                                      ))}
                                    </span>
                                  </div>
                                </td>
                                <td style={{padding:"8px 10px",textAlign:"center",whiteSpace:"nowrap",background:K.brandBg,
                                  borderTop:`1px solid ${K.brandBorder}`,borderBottom:`1px solid ${K.brandBorder}`}}>
                                  <span draggable onDragStart={e=>armRowDrag(e,setIngDragIdx,idx)} onDragEnd={()=>setIngDragIdx(null)} title={T2("Drag to reorder")}
                                    style={{cursor:"grab",display:"inline-flex",alignItems:"center",gap:2,justifyContent:"center",width:30,height:32,
                                      borderRadius:9,color:K.textFaint,userSelect:"none",marginRight:6,verticalAlign:"middle"}}>
                                    <Icon name="more" size={14} style={{transform:"rotate(90deg)",marginRight:-5}}/><Icon name="more" size={14} style={{transform:"rotate(90deg)"}}/>
                                  </span>
                                  <button className="kh-rip" onPointerDown={ripple} onClick={()=>ingRemoveItem(idx)} title={T2("Remove section")}
                                    style={{width:32,height:32,borderRadius:10,border:`1px solid ${K.dangerBorder}`,background:K.dangerBg,
                                      cursor:"pointer",color:K.danger,padding:0,display:"inline-flex",alignItems:"center",justifyContent:"center",verticalAlign:"middle"}}>
                                    <Icon name="trash" size={15}/>
                                  </button>
                                </td>
                              </tr>
                            );
                            // 9A — non-section row: raw / inv / bg with Option C tinting
                            const tRow = item.type || 'raw';
                            const isInv = tRow === 'inv';
                            const isBg  = tRow === 'bg';
                            // The row itself stays white. Tinting the whole row by
                            // type meant a recipe whose items are all
                            // inventory-mapped rendered as a wall of blue — it
                            // read as "everything is selected" rather than as a
                            // quiet fact about each item. The type now lives in
                            // the chip and in a 3px strip down the row's left
                            // edge, which says the same thing without shouting.
                            const rowFg  = isInv ? K.accent : isBg ? K.warn : K.text;
                            const rowTintBg = isInv ? K.accentSoft : isBg ? K.warnBg : K.surfaceAlt;
                            const rowTintBd = isInv ? K.accentBorder : isBg ? K.warnBorder : K.line;
                            const tIcon  = isInv ? "box" : isBg ? "utensils" : "note";
                            const nameLocked = isInv || isBg;
                            return (
                              <tr key={idx} data-dragrow onDragOver={e=>e.preventDefault()} onDrop={()=>ingReorderTo(idx)} style={{background:"#FFFFFF",opacity:ingDragIdx===idx?0.4:1,transition:"opacity .12s ease"}}>
                                <td style={{padding:"8px 10px",textAlign:"center",borderTop:`1px solid ${K.lineSoft}`,
                                  borderLeft:`3px solid ${nameLocked?rowFg:"transparent"}`}}>
                                  <span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:28,height:28,borderRadius:"50%",background:K.surfaceAlt,border:`1px solid ${K.line}`,fontSize:12.5,fontWeight:700,color:K.textMuted}}>
                                    {ingForm.items.slice(0,idx).filter(i=>!i.isSection).length+1}
                                  </span>
                                </td>
                                <td style={{padding:"8px 10px",position:"relative",borderTop:`1px solid ${K.lineSoft}`}}>
                                  <div style={{display:"flex",alignItems:"center",gap:4}}>
                                    <button onClick={(e)=>{ if(typePickerIdx===idx){setTypePickerIdx(null);setTypePickerPos(null);return;} const r=e.currentTarget.getBoundingClientRect(); setTypePickerPos({top:r.bottom+4,left:r.left}); setTypePickerIdx(idx); }} title={T2("Change row type")} className="kh-rip" onPointerDown={ripple} style={{width:32,height:32,padding:0,border:`1px solid ${rowTintBd}`,borderRadius:9,background:rowTintBg,cursor:"pointer",color:rowFg,flexShrink:0,display:"inline-flex",alignItems:"center",justifyContent:"center"}}><Icon name={tIcon} size={15} strokeWidth={1.9}/></button>
                                    {nameLocked
                                      ? <div onClick={()=>{ if(isInv){setOpsPickerIdx(idx);setOpsPickerSearch("");loadOpsPickerItems();} else {setBgPickerIdx(idx);setBgPickerSearch("");} }} title={T2("Click to re-pick")} style={{flex:1,minWidth:0,display:"flex",alignItems:"center",gap:8,padding:"9px 12px",borderRadius:10,border:`1px solid ${K.line}`,fontSize:13.5,fontWeight:600,color:K.text,background:"#FFFFFF",cursor:"pointer",boxSizing:"border-box"}}><span style={{minWidth:0,flex:1,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{item.name||<span style={{color:K.textFaint,fontWeight:500}}>{T2("Pick")} {isInv?T2("an item"):T2("a gravy")}…</span>}</span><span style={{color:K.textFaint,display:"flex",flexShrink:0}}><Icon name="link" size={13} strokeWidth={2}/></span></div>
                                      : <input value={item.name} onChange={e=>ingUpdateItem(idx,"name",e.target.value)} placeholder="Name" style={{flex:1,minWidth:0,padding:"9px 12px",borderRadius:10,border:`1px solid ${K.line}`,fontSize:13.5,color:K.text,background:"#FFFFFF",boxSizing:"border-box",fontFamily:K.fontBody,outline:"none"}}/>
                                    }
                                    {(() => {
                                      // 9E — migration nudge: raw rows with a matching ingredient_item_map entry get a one-click upgrade chip
                                      if (nameLocked) return null;
                                      const nm = (item.name || "").toLowerCase().trim();
                                      if (!nm) return null;
                                      const hit = iimMap[nm];
                                      if (!hit) return null;
                                      return (
                                        <button onClick={()=>convertRowToInvFromIim(idx, hit)}
                                          title={"Link to inventory: " + (hit.ops_item_name || hit.ops_inventory_id)}
                                          style={{padding:"3px 8px",borderRadius:5,background:C.blueBg,border:`1px solid ${C.blueBorder}`,color:C.blue,fontSize:10,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",flexShrink:0,minHeight:24,lineHeight:"18px"}}>
                                          🔗 Link
                                        </button>
                                      );
                                    })()}
                                  </div>
                                  {typePickerIdx===idx && typePickerPos && createPortal((
                                    <>
                                      <div onClick={()=>{setTypePickerIdx(null);setTypePickerPos(null);}} style={{position:"fixed",inset:0,zIndex:998,background:"transparent"}}/>
                                      {/* Same icons and tints as the row's type
                                          chip, so the menu names the thing you
                                          just clicked rather than showing a
                                          different emoji for the same state. */}
                                      <div className="kh-thinscroll" style={{position:"fixed",top:typePickerPos.top,left:typePickerPos.left,zIndex:999,
                                        background:K.surface,border:`1px solid ${K.line}`,borderRadius:13,boxShadow:K.shadowLift,padding:5,minWidth:172}}>
                                        {[{k:'raw',icon:'note',label:T2("Raw ingredient"),fg:K.textMuted,bg:K.surfaceAlt,bd:K.line},
                                          {k:'inv',icon:'box',label:T2("Inventory item"),fg:K.accent,bg:K.accentSoft,bd:K.accentBorder},
                                          {k:'bg',icon:'utensils',label:T2("Base gravy"),fg:K.warn,bg:K.warnBg,bd:K.warnBorder}].map(o=>(
                                          <button key={o.k} onClick={()=>ingChangeType(idx,o.k)} className="ash-menu-item kh-rip" onPointerDown={ripple}
                                            style={{display:"flex",alignItems:"center",gap:10,width:"100%",padding:"9px 11px",borderRadius:9,
                                              border:"none",background:tRow===o.k?K.brandBg:"transparent",cursor:"pointer",textAlign:"left",
                                              color:tRow===o.k?K.brandText:K.textBody,fontSize:13.5,fontWeight:tRow===o.k?700:500,fontFamily:K.fontBody}}>
                                            <span style={{width:28,height:28,borderRadius:9,flexShrink:0,background:o.bg,border:`1px solid ${o.bd}`,
                                              color:o.fg,display:"flex",alignItems:"center",justifyContent:"center"}}>
                                              <Icon name={o.icon} size={14} strokeWidth={1.9}/>
                                            </span>
                                            <span style={{flex:1,minWidth:0}}>{o.label}</span>
                                            {tRow===o.k&&<Icon name="check" size={15} strokeWidth={2.2}/>}
                                          </button>
                                        ))}
                                      </div>
                                    </>
                                  ), document.body)}
                                </td>
                                <td style={{padding:"8px 10px",borderTop:`1px solid ${K.lineSoft}`}}>
                                  {isBg
                                    ? <div style={{padding:"9px 2px",fontSize:13.5,color:K.textMuted}}>{T2("from recipe")}</div>
                                    : nameLocked
                                      ? <div style={{padding:"9px 2px",fontSize:13.5,fontWeight:600,color:K.text,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{item.hi||<span style={{color:K.textFaint,fontWeight:500}}>{T2("auto")}</span>}</div>
                                      : <input value={item.hi||""} onChange={e=>ingUpdateItem(idx,"hi",e.target.value)} placeholder="हिन्दी नाम" style={{width:"100%",padding:"9px 12px",borderRadius:10,border:`1px solid ${K.line}`,fontSize:14,fontWeight:600,color:K.text,background:"#FFFFFF",boxSizing:"border-box",fontFamily:K.fontBody,outline:"none"}}/>
                                  }
                                </td>
                                <td style={{padding:"8px 10px",borderTop:`1px solid ${K.lineSoft}`}}>
                                  {isBg
                                    ? <select className="kh-select" value={item.unit||'kg'} onChange={e=>ingUpdateItem(idx,"unit",e.target.value)} style={{width:"100%",padding:"9px 10px",borderRadius:10,border:`1px solid ${K.warnBorder}`,fontSize:13.5,color:K.warn,background:"#FFFFFF",fontWeight:700,fontFamily:K.fontBody,cursor:"pointer",outline:"none"}}>{["kg","gm","L","ml","tsp","tbsp","pcs","slice","Bot","tin","bunch","dozen","Packets"].map(u=><option key={u} value={u}>{u}</option>)}</select>
                                    : <select className="kh-select" value={item.unit} onChange={e=>ingUpdateItem(idx,"unit",e.target.value)} style={{width:"100%",padding:"9px 10px",borderRadius:10,border:`1px solid ${isInv?K.accentBorder:K.line}`,fontSize:13.5,color:K.text,background:"#FFFFFF",fontWeight:600,fontFamily:K.fontBody,cursor:"pointer",outline:"none"}}>{["kg","gm","L","ml","tsp","tbsp","pcs","slice","Bot","tin","bunch","dozen","Packets"].map(u=><option key={u} value={u}>{u}</option>)}</select>
                                  }
                                </td>
                                <td style={{padding:"8px 10px",borderTop:`1px solid ${K.lineSoft}`}}><input type="number" step="0.01" min="0" value={item.qty||""} onChange={e=>ingUpdateQty(idx,e.target.value)} style={{width:"100%",padding:"9px 12px",borderRadius:10,border:`1px solid ${K.line}`,fontSize:13.5,textAlign:"left",color:K.text,background:"#FFFFFF",boxSizing:"border-box",fontWeight:700,fontVariantNumeric:"tabular-nums",fontFamily:K.fontBody,outline:"none"}}/></td>
                                <td style={{padding:"8px 10px",borderTop:`1px solid ${K.lineSoft}`}}><input value={item.notes||""} onChange={e=>ingUpdateItem(idx,"notes",e.target.value)} placeholder={T2("Optional note")} style={{width:"100%",padding:"9px 12px",borderRadius:10,border:`1px solid ${K.line}`,fontSize:13,color:K.text,background:"#FFFFFF",boxSizing:"border-box",fontFamily:K.fontBody,outline:"none"}}/></td>
                                <td style={{padding:"8px 10px",textAlign:"center",whiteSpace:"nowrap",borderTop:`1px solid ${K.lineSoft}`}}>
                                  <span draggable onDragStart={e=>armRowDrag(e,setIngDragIdx,idx)} onDragEnd={()=>setIngDragIdx(null)} title={T2("Drag to reorder")} style={{cursor:"grab",display:"inline-flex",alignItems:"center",gap:2,justifyContent:"center",width:30,height:32,borderRadius:9,color:K.textFaint,userSelect:"none",marginRight:6,verticalAlign:"middle"}}><Icon name="more" size={14} style={{transform:"rotate(90deg)",marginRight:-5}}/><Icon name="more" size={14} style={{transform:"rotate(90deg)"}}/></span>
                                  <button className="kh-rip" onPointerDown={ripple} onClick={()=>ingRemoveItem(idx)} title={T2("Remove row")} style={{width:32,height:32,borderRadius:10,border:`1px solid ${K.dangerBorder}`,background:K.dangerBg,cursor:"pointer",color:K.danger,padding:0,display:"inline-flex",alignItems:"center",justifyContent:"center",verticalAlign:"middle"}}><Icon name="trash" size={15}/></button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div style={{display:"flex",gap:12,justifyContent:"space-between",alignItems:"center",padding:"16px 18px",borderTop:`1px solid ${K.cardWarmLine}`,flexWrap:"wrap"}}>
                      <KButton icon="plus" onClick={ingAddItem} style={{padding:"12px 18px",borderRadius:K.rPill,fontSize:14,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Add Ingredient")}</KButton>
                      <KButton icon="plus" onClick={ingAddSection} style={{padding:"12px 18px",borderRadius:K.rPill,fontSize:14,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Add Section")}</KButton>
                    </div>
                    {ingDirty&&<div style={{padding:"14px 18px",borderTop:`1px solid ${K.cardWarmLine}`,background:K.warnBg,
                      display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                      <span style={{display:"inline-flex",alignItems:"center",gap:8,fontSize:13,fontWeight:600,color:K.warn}}>
                        <Icon name="alert" size={15} strokeWidth={2.1}/>{T2("Unsaved changes")}
                      </span>
                      <span style={{display:"flex",gap:10}}>
                        <KButton icon="close" onClick={askDiscardIng}
                          style={{padding:"11px 18px",borderRadius:K.rPill,fontSize:14,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Discard")}</KButton>
                        <KButton variant="brand" icon="check" onClick={saveIngredients}
                          style={{padding:"11px 20px",borderRadius:K.rPill,fontSize:14}}>{T2("Save")}</KButton>
                      </span>
                    </div>}
                    {/* 9A — Ops picker modal (type='inv') — portal to body to escape ancestor containing block */}
                    {opsPickerIdx!==null&&createPortal((
                      <div style={{position:"fixed",top:0,left:0,right:0,bottom:0,background:"rgba(0,0,0,0.5)",zIndex:999,display:"flex",alignItems:"center",justifyContent:"center",padding:16}} onClick={()=>{setOpsPickerIdx(null);setOpsPickerSearch("");}}>
                        <div onClick={e=>e.stopPropagation()} style={{background:C.surface,borderRadius:14,width:"100%",maxWidth:460,maxHeight:"80vh",display:"flex",flexDirection:"column",overflow:"hidden",border:`2px solid ${C.blueBorder}`}}>
                          <div style={{padding:"14px 16px",borderBottom:`1px solid ${C.border}`,background:C.blueBg}}>
                            <div style={{fontSize:14,fontWeight:700,color:C.blue,marginBottom:4}}>📦 Pick from Ops Inventory</div>
                            <input value={opsPickerSearch} onChange={e=>setOpsPickerSearch(e.target.value)} placeholder="Search Ops items..." autoFocus style={{width:"100%",padding:"9px 12px",borderRadius:10,border:`1px solid ${C.blueBorder}`,fontSize:13,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                          </div>
                          <div style={{overflow:"auto",flex:1,padding:"6px 0"}}>
                            {opsPickerLoading?(<div style={{textAlign:"center",padding:24,color:C.muted,fontSize:12}}>Loading Ops items…</div>):
                              opsPickerItems.filter(it=>{
                                if(!opsPickerSearch)return true;
                                const s=opsPickerSearch.toLowerCase();
                                return (it.name||"").toLowerCase().includes(s)||(it.hi||"").includes(opsPickerSearch)||(it.cat||"").toLowerCase().includes(s)||(it.invId||"").toLowerCase().includes(s);
                              }).slice(0,80).map((it,i)=>(
                                <div key={i} onClick={()=>selectOpsItem(it)} style={{padding:"9px 16px",cursor:"pointer",borderBottom:`1px solid ${C.borderLight}`,display:"flex",justifyContent:"space-between",alignItems:"center"}} onMouseOver={e=>e.currentTarget.style.background=C.blueBg} onMouseOut={e=>e.currentTarget.style.background="transparent"}>
                                  <div style={{minWidth:0,flex:1}}>
                                    <div style={{fontSize:12,fontWeight:600,color:C.text}}>{it.name}{it.hi?<span style={{color:C.muted,fontWeight:400,marginLeft:6}}>({it.hi})</span>:null}</div>
                                    <div style={{fontSize:10,color:C.muted,marginTop:2}}>{it.cat} · {it.unit}{it.invId?<span style={{marginLeft:6,color:C.blue,fontWeight:600}}>{it.invId}</span>:null}</div>
                                  </div>
                                </div>
                              ))
                            }
                            {!opsPickerLoading&&opsPickerItems.length===0&&(<div style={{textAlign:"center",padding:20,color:C.muted,fontSize:12}}>No Ops items loaded. Check Ops connection.</div>)}
                            {!opsPickerLoading&&opsPickerItems.length>0&&opsPickerItems.filter(it=>{if(!opsPickerSearch)return true;const s=opsPickerSearch.toLowerCase();return (it.name||"").toLowerCase().includes(s)||(it.hi||"").includes(opsPickerSearch)||(it.cat||"").toLowerCase().includes(s)||(it.invId||"").toLowerCase().includes(s);}).length===0&&(<div style={{textAlign:"center",padding:20,color:C.muted,fontSize:12}}>No matches</div>)}
                          </div>
                          <div style={{padding:"10px 16px",borderTop:`1px solid ${C.border}`}}>
                            <button onClick={()=>{setOpsPickerIdx(null);setOpsPickerSearch("");}} style={{width:"100%",padding:"10px",borderRadius:10,background:C.bg,border:`1px solid ${C.border}`,color:C.muted,fontSize:12,fontWeight:600,cursor:"pointer"}}>✕ Cancel</button>
                          </div>
                        </div>
                      </div>
                    ),document.body)}
                    {/* 9A — BG recipe picker modal (type='bg') — portal to body */}
                    {bgPickerIdx!==null&&createPortal((
                      <div style={{position:"fixed",top:0,left:0,right:0,bottom:0,background:"rgba(0,0,0,0.5)",zIndex:999,display:"flex",alignItems:"center",justifyContent:"center",padding:16}} onClick={()=>{setBgPickerIdx(null);setBgPickerSearch("");}}>
                        <div onClick={e=>e.stopPropagation()} style={{background:C.surface,borderRadius:14,width:"100%",maxWidth:420,maxHeight:"80vh",display:"flex",flexDirection:"column",overflow:"hidden",border:`2px solid ${C.amberBorder}`}}>
                          <div style={{padding:"14px 16px",borderBottom:`1px solid ${C.border}`,background:C.amberBg}}>
                            <div style={{fontSize:14,fontWeight:700,color:C.amber,marginBottom:4}}>🥘 Pick a Base Gravy</div>
                            <input value={bgPickerSearch} onChange={e=>setBgPickerSearch(e.target.value)} placeholder="Search base gravy recipes..." autoFocus style={{width:"100%",padding:"9px 12px",borderRadius:10,border:`1px solid ${C.amberBorder}`,fontSize:13,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                          </div>
                          <div style={{overflow:"auto",flex:1,padding:"6px 0"}}>
                            {(() => {
                              const bgs = getAllBgRecipes().filter(r => !opsPickerIdx && (!bgPickerSearch || r.n.toLowerCase().includes(bgPickerSearch.toLowerCase()) || (r.catName||"").toLowerCase().includes(bgPickerSearch.toLowerCase())));
                              if (bgs.length === 0) return (<div style={{textAlign:"center",padding:20,color:C.muted,fontSize:12}}>No base-gravy recipes found. Mark a recipe with 🥘 Base Gravy in its SOP first.</div>);
                              return bgs.map((r,i)=>(
                                <div key={i} onClick={()=>selectBgRecipe(r)} style={{padding:"10px 16px",cursor:"pointer",borderBottom:`1px solid ${C.borderLight}`,display:"flex",justifyContent:"space-between",alignItems:"center"}} onMouseOver={e=>e.currentTarget.style.background=C.amberBg} onMouseOut={e=>e.currentTarget.style.background="transparent"}>
                                  <div>
                                    <div style={{fontSize:12,fontWeight:600,color:C.text}}>{r.n}</div>
                                    <div style={{fontSize:10,color:C.muted,marginTop:2}}>{r.catName}</div>
                                  </div>
                                  <div style={{fontSize:11,color:C.amber,fontWeight:700}}>🥘</div>
                                </div>
                              ));
                            })()}
                          </div>
                          <div style={{padding:"10px 16px",borderTop:`1px solid ${C.border}`}}>
                            <button onClick={()=>{setBgPickerIdx(null);setBgPickerSearch("");}} style={{width:"100%",padding:"10px",borderRadius:10,background:C.bg,border:`1px solid ${C.border}`,color:C.muted,fontSize:12,fontWeight:600,cursor:"pointer"}}>✕ Cancel</button>
                          </div>
                        </div>
                      </div>
                    ),document.body)}
                  </div>
                ):sopRecipe.ingredients?.items?.length>0?(()=>{
                  const ing2=sopRecipe.ingredients;
                  const firstIng=ing2.items.find(it=>!it.isSection);
                  const isNewSchema=firstIng?(typeof firstIng.qty==='number'||firstIng.qty===null):true;
                  const basePax=ing2.base_pax||300;
                  const yKg=ing2.base_yield?.kg;
                  const yPcs=ing2.base_yield?.pcs;
                  const yieldLabel=yKg?`${yKg} kg${yPcs?` (~${yPcs} pcs)`:''}`:null;
                  const th={padding:"12px 14px",fontSize:11.5,fontWeight:700,letterSpacing:".5px",textTransform:"uppercase",
                    color:K.hdrMeta,borderBottom:`1px solid ${K.cardWarmLine}`,whiteSpace:"nowrap"};
                  let rowNo=0;
                  return (
                  <div className="kh-cardart-sm" style={{marginBottom:16,borderRadius:18,backgroundColor:K.cardWarm,
                    border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,overflow:"hidden"}}>
                    <div style={{padding:"14px 18px",display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:10}}>
                      <span style={{display:"flex",alignItems:"center",gap:11,minWidth:0,flexWrap:"wrap"}}>
                        <span style={{color:K.sbGold,display:"flex",flexShrink:0}}><Icon name="listCheck" size={21} strokeWidth={1.8}/></span>
                        <span style={{fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle,whiteSpace:"nowrap"}}>
                          {T2("Ingredients")} <span style={{color:K.textFaint,fontWeight:500}}>·</span> {isNewSchema?`${basePax} ${T2("pax anchor")}`:(ing2.pax_sizes?.map(p=>p+" pax").join(" / ")||T2("legacy"))}
                        </span>
                        {ingActions}
                      </span>
                      <span style={{display:"flex",alignItems:"center",gap:12,flexShrink:0}}>
                        {isNewSchema&&(yieldLabel
                          ?<span style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:13,fontWeight:600,color:K.ok}}><Icon name="check" size={14} strokeWidth={2.2}/>{T2("Yield")}: {yieldLabel}</span>
                          :<span style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:13,fontWeight:600,color:K.warn}}><Icon name="alert" size={14} strokeWidth={2.2}/>{T2("Yield not set")}</span>)}
                        <span style={{width:1,height:18,background:K.cardWarmLine}}/>
                        <span style={{fontSize:13,fontWeight:700,color:K.hdrMeta}}>{basePax} pax</span>
                      </span>
                    </div>
                    <div style={{overflowX:"auto"}}>
                      <table style={{borderCollapse:"collapse",fontSize:13,width:"100%",background:"#FFFFFF"}}>
                        <thead><tr>
                          <th style={{...th,textAlign:"center",width:52}}>#</th>
                          <th style={{...th,textAlign:"left",minWidth:180}}>{T2("Item")}</th>
                          <th style={{...th,textAlign:"center",minWidth:70}}>{T2("Unit")}</th>
                          {isNewSchema
                            ?<th style={{...th,textAlign:"center",minWidth:150}}>{T2("Quantity")} ({T2("for")} {basePax} pax)</th>
                            :ing2.pax_sizes?.map((p,pi)=>(
                              <th key={pi} style={{...th,textAlign:"center",minWidth:70}}>{p}</th>
                            ))}
                          <th style={{...th,textAlign:"left",minWidth:110}}>{T2("Notes")}</th>
                          {canEditSops&&<th style={{...th,textAlign:"center",width:96}}>{T2("Actions")}</th>}
                        </tr></thead>
                        <tbody>
                          {ing2.items.map((ing,ii)=>{
                            const nCols=(isNewSchema?4:3+(ing2.pax_sizes?.length||0))+1+(canEditSops?1:0);
                            if(ing.isSection){
                              const secYk=ing.yield?.kg,secYp=ing.yield?.pcs;
                              const secYldLbl=secYk?`${secYk} kg${secYp?` (~${secYp} pcs)`:''}`:(secYp?`${secYp} pcs`:null);
                              return(
                              <tr key={ii} style={{background:K.brandBg}}>
                                <td colSpan={nCols} style={{padding:"9px 14px",fontWeight:700,color:K.brandText,fontSize:11.5,
                                  letterSpacing:".5px",textTransform:"uppercase",borderTop:`1px solid ${K.brandBorder}`,borderBottom:`1px solid ${K.brandBorder}`}}>
                                  {ing.name}{ing.hi?` / ${ing.hi}`:""}
                                  {secYldLbl&&<span style={{marginLeft:10,fontSize:11,fontWeight:600,color:K.ok,textTransform:"none",letterSpacing:0}}>{T2("Yield")}: {secYldLbl}</span>}
                                </td>
                              </tr>);
                            }
                            rowNo++;
                            const hi=ing.hi??ing.hindi;
                            const rowType=ing.type==='inv'?'inv':ing.type==='bg'?'bg':'raw';
                            const typeIcon=rowType==='inv'?'box':rowType==='bg'?'utensils':'note';
                            const typeTitle=rowType==='inv'?T2("Inventory-mapped item"):rowType==='bg'?T2("Base gravy"):T2("Raw ingredient");
                            const typeColor=rowType==='inv'?K.accent:rowType==='bg'?K.warn:K.textFaint;
                            const td={padding:"11px 14px",borderTop:`1px solid ${K.lineSoft}`,color:K.text};
                            return(
                            <tr key={ii}>
                              <td style={{...td,textAlign:"center"}}>
                                <span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:26,height:26,
                                  borderRadius:"50%",background:K.surfaceAlt,border:`1px solid ${K.line}`,
                                  fontSize:12,fontWeight:700,color:K.textMuted}}>{rowNo}</span>
                              </td>
                              <td style={td}>
                                <span style={{display:"flex",alignItems:"flex-start",gap:9}}>
                                  <span title={typeTitle} style={{color:typeColor,flexShrink:0,paddingTop:1}}><Icon name={typeIcon} size={15} strokeWidth={1.9}/></span>
                                  <span style={{minWidth:0}}>
                                    <span style={{display:"block",fontWeight:600,color:K.text}}>{ing.name}</span>
                                    {/* Devanagari at the same size and weight as
                                        Latin reads noticeably lighter, so the
                                        Hindi line gets a darker tone than a
                                        secondary line would normally take. */}
                                    {hi&&<span style={{display:"block",fontSize:12.5,fontWeight:500,color:K.textMuted,marginTop:2}}>{hi}</span>}
                                  </span>
                                </span>
                              </td>
                              <td style={{...td,textAlign:"center",color:K.textMuted}}>{ing.unit}</td>
                              {isNewSchema
                                ?<td style={{...td,textAlign:"center",fontWeight:700,fontVariantNumeric:"tabular-nums"}}>{ing.qty??"—"}</td>
                                :Array.isArray(ing.qty)?ing.qty.map((q,qi)=>(
                                  <td key={qi} style={{...td,textAlign:"center",fontWeight:700,fontVariantNumeric:"tabular-nums"}}>{q||"—"}</td>
                                )):null}
                              <td style={{...td,color:K.textFaint}}>{ing.notes||"—"}</td>
                              {/* Both actions open the ingredient editor, which is
                                  the one place that writes this table back to
                                  Supabase. A row-level delete here would need a
                                  second save path — deliberately not duplicated. */}
                              {canEditSops&&(
                                <td style={{...td,textAlign:"center",whiteSpace:"nowrap"}}>
                                  <button className="kh-iconbtn kh-rip" onPointerDown={ripple} title={T2("Edit in ingredient editor")}
                                    onClick={()=>openIngEditor(sopRecipe,sopCat)}
                                    style={{width:30,height:30,borderRadius:8,background:"transparent",border:"none",
                                      color:K.textMuted,cursor:"pointer",display:"inline-flex",alignItems:"center",justifyContent:"center",padding:0}}>
                                    <Icon name="note" size={15}/>
                                  </button>
                                </td>
                              )}
                            </tr>
                          );})}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  );})()
                :fallbackIng?(
                  <div className="kh-cardart-sm" style={{marginBottom:16,borderRadius:18,backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,overflow:"hidden"}}>
                    <div style={{padding:"14px 18px",background:K.warnBg,borderBottom:`1px solid ${K.warnBorder}`,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
                      <span style={{fontSize:14.5,fontWeight:700,color:K.warn}}>{T2("Ingredients")} <span style={{fontWeight:500,opacity:.8}}>· {T2("legacy per-serving at 500 pax")}</span></span>
                      {ingActions}
                    </div>
                    <div style={{overflowX:"auto"}}>
                      <table style={{borderCollapse:"collapse",fontSize:11,width:"100%"}}>
                        <thead><tr style={{background:C.surface}}>
                          <th style={{padding:"6px 10px",textAlign:"left",color:C.muted,borderRight:`1px solid ${C.borderLight}`,minWidth:120}}>Item</th>
                          <th style={{padding:"6px 6px",textAlign:"center",color:C.muted,minWidth:36}}>Unit</th>
                          <th style={{padding:"6px 8px",textAlign:"right",color:C.amber,borderLeft:`1px solid ${C.borderLight}`,minWidth:70}}>500 pax</th>
                        </tr></thead>
                        <tbody>
                          {fallbackIng.filter(ig=>ig.q>0).map((ing,ii)=>{
                            const raw=ing._newFmt?ing.q:ing.q*500;
                            const fmt=fmtQty(ing);
                            return(
                            <tr key={ii} style={{borderTop:`1px solid ${C.borderLight}`,background:ii%2===0?C.surface:C.darkCard}}>
                              <td style={{padding:"5px 10px",borderRight:`1px solid ${C.borderLight}`}}>
                                <div style={{fontWeight:600,color:C.text}}>{ing.n}</div>
                                {ing.h&&<div style={{fontSize:9,color:C.faint}}>{ing.h}</div>}
                              </td>
                              <td style={{padding:"5px 6px",textAlign:"center",color:C.faint,fontSize:10}}>{ing.u}</td>
                              <td style={{padding:"5px 8px",textAlign:"right",color:C.amber,fontWeight:600,borderLeft:`1px solid ${C.borderLight}`}}>{fmt}</td>
                            </tr>);
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ):(
                  <div className="kh-cardart-sm" style={{marginBottom:16,padding:"18px",borderRadius:18,backgroundColor:K.cardWarm,
                    border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,display:"flex",alignItems:"center",
                    justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
                    <span style={{display:"flex",alignItems:"center",gap:11,minWidth:0}}>
                      <span style={{color:K.sbGold,display:"flex",flexShrink:0}}><Icon name="listCheck" size={21} strokeWidth={1.8}/></span>
                      <span style={{minWidth:0}}>
                        <span style={{display:"block",fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle}}>{T2("Ingredients")}</span>
                        <span style={{display:"block",fontSize:13,color:K.hdrMeta,marginTop:2}}>{T2("Nothing recorded yet for this recipe.")}</span>
                      </span>
                    </span>
                    {ingActions}
                  </div>
                )}
                </>);})()}
                {/* —— Yield anchor (base_yield @ base_pax) — moved below ingredient table —— */}
                {!editingSteps&&(()=>{
                  const basePax = sopRecipe.ingredients?.base_pax || 300;
                  const by = sopRecipe.ingredients?.base_yield || {};
                  const kg = by.kg;
                  const pcs = by.pcs;
                  const hasYield = kg != null && kg !== "" && +kg > 0;
                  if (editingYield) {
                    return (
                      <div className="kh-cardart-sm" style={{margin:"0 0 20px",padding:"18px 20px",borderRadius:18,
                        background:K.brandSoft,border:`1px solid ${K.brandBorder}`,boxShadow:K.shadowCard}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:16,flexWrap:"wrap",gap:12}}>
                          <span style={{display:"flex",alignItems:"center",gap:14,minWidth:0}}>
                            <span style={{width:44,height:44,borderRadius:14,flexShrink:0,background:"#FFFFFF",
                              border:`1px solid ${K.brandBorder}`,color:K.brand,
                              display:"flex",alignItems:"center",justifyContent:"center"}}>
                              <Icon name="utensils" size={22} strokeWidth={1.8}/>
                            </span>
                            <span style={{minWidth:0}}>
                              <span style={{display:"block",fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle}}>
                                {T2("Base yield at")} {basePax} pax
                              </span>
                              <span style={{display:"block",fontSize:13,color:K.hdrMeta,marginTop:2}}>
                                {T2("Finished output in kg is what scales the ingredients. Pieces are informational.")}
                              </span>
                            </span>
                          </span>
                          <div style={{display:"flex",gap:10,flexShrink:0}}>
                            <KButton icon="close" onClick={()=>setEditingYield(false)}
                              style={{padding:"11px 18px",borderRadius:K.rPill,fontSize:14,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Cancel")}</KButton>
                            <KButton variant="brand" icon="check" style={{padding:"11px 20px",borderRadius:K.rPill,fontSize:14}} onClick={()=>{
                              const newKg = yieldForm.kg==="" || yieldForm.kg==null ? null : parseFloat(yieldForm.kg) || null;
                              const newPcs = yieldForm.pcs==="" || yieldForm.pcs==null ? null : parseFloat(yieldForm.pcs) || null;
                              const newIng = {...(sopRecipe.ingredients||{}), base_pax: basePax, base_yield: {kg: newKg, pcs: newPcs}};
                              if (supabase) {
                                const q = supabase.from('recipes').update({ ingredients: newIng });
                                (sopRecipe.id!=null ? q.eq('id', sopRecipe.id) : q.eq('dish_name', sopRecipe.n).eq('category_id', sopCat)).then(r => {
                                  if (r.error) console.error('Yield save err:', r.error);
                                  else {
                                    const arr = RECIPE_DB.recipes[sopCat]||[];
                                    const ri = sopRecipe.id!=null ? arr.findIndex(x=>x.id===sopRecipe.id) : arr.findIndex(x=>x.n===sopRecipe.n);
                                    if (ri>=0) arr[ri] = {...arr[ri], ingredients: newIng};
                                    setSopRecipe(p => ({...p, ingredients: newIng}));
                                    console.log('— Yield saved:', newKg, 'kg /', newPcs, 'pcs');
                                  }
                                });
                              }
                              setEditingYield(false);
                            }}>{T2("Save")}</KButton>
                          </div>
                        </div>
                        {/* Unit lives inside the field, not as a floating note
                            beside it — the old "@ 300 pax" text sat between the
                            two inputs and read as if it belonged to neither. */}
                        {(()=>{
                          const field={display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:12,
                            border:`1px solid ${K.line}`,overflow:"hidden",width:172};
                          const inp={flex:1,minWidth:0,padding:"12px 0 12px 14px",border:"none",outline:"none",
                            background:"transparent",fontSize:17,fontWeight:700,color:K.text,
                            fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums"};
                          const unit={padding:"0 14px 0 8px",fontSize:13,fontWeight:700,color:K.textFaint,flexShrink:0};
                          return(
                          <div style={{display:"flex",gap:14,flexWrap:"wrap",alignItems:"flex-end"}}>
                            <div>
                              <div style={{...type.label,fontSize:10.5,color:K.hdrMeta,marginBottom:6}}>
                                {T2("Finished weight")} <span style={{color:K.danger}}>*</span>
                              </div>
                              <div style={{...field,borderColor:K.brandBorder,boxShadow:`0 0 0 3px ${K.brandBg}`}}>
                                <input type="number" step="0.1" min="0" inputMode="decimal" autoFocus
                                  value={yieldForm.kg ?? ""}
                                  onChange={e=>{const v=e.target.value;if(v.includes("-"))return;setYieldForm(p=>({...p, kg: v}));}}
                                  placeholder="20" style={inp}/>
                                <span style={unit}>kg</span>
                              </div>
                            </div>
                            <div>
                              <div style={{...type.label,fontSize:10.5,color:K.hdrMeta,marginBottom:6}}>
                                {T2("Pieces")} <span style={{fontWeight:500,letterSpacing:0,textTransform:"none",color:K.textFaint}}>({T2("optional")})</span>
                              </div>
                              <div style={field}>
                                <input type="number" step="1" min="0" inputMode="decimal"
                                  value={yieldForm.pcs ?? ""}
                                  onChange={e=>{const v=e.target.value;if(v.includes("-"))return;setYieldForm(p=>({...p, pcs: v}));}}
                                  placeholder="400" style={inp}/>
                                <span style={unit}>pcs</span>
                              </div>
                            </div>
                            <div style={{display:"flex",alignItems:"center",gap:7,paddingBottom:13,fontSize:13,color:K.hdrMeta}}>
                              <Icon name="users" size={14} strokeWidth={1.9}/>{T2("at")} {basePax} pax
                            </div>
                          </div>);
                        })()}
                      </div>
                    );
                  }
                  return (
                    <div className="kh-cardart-sm" style={{margin:"0 0 20px",padding:"18px 20px",borderRadius:18,
                      background:hasYield?K.brandSoft:K.warnBg,border:`1px solid ${hasYield?K.brandBorder:K.warnBorder}`,
                      display:"flex",alignItems:"center",justifyContent:"space-between",gap:14,flexWrap:"wrap"}}>
                      <div style={{display:"flex",alignItems:"center",gap:16,minWidth:0}}>
                        <span style={{color:hasYield?K.brand:K.warn,display:"flex",flexShrink:0}}><Icon name="utensils" size={30} strokeWidth={1.6}/></span>
                        <div style={{minWidth:0}}>
                          {hasYield ? (
                            <>
                              <div style={{...type.label,fontSize:11,color:K.hdrMeta,marginBottom:3}}>{T2("Base yield")} @ {basePax} pax</div>
                              <div style={{fontSize:21,fontWeight:800,letterSpacing:"-0.4px",color:K.hdrTitle}}>{kg} kg{pcs?<span style={{fontSize:14,fontWeight:600,color:K.hdrMeta,marginLeft:9}}>~{pcs} pcs</span>:null}</div>
                            </>
                          ) : (
                            <>
                              <div style={{fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.warn,marginBottom:3}}>{T2("Yield not set")}</div>
                              <div style={{fontSize:13,color:K.hdrMeta}}>{T2("Required for kg-based scaling. Set the finished output at")} {basePax} pax.</div>
                            </>
                          )}
                        </div>
                      </div>
                      {canEditSops && !editingSteps && (
                        <KButton variant={hasYield?"brand":"accent"} icon={hasYield?"note":"plus"}
                          onClick={()=>{ setYieldForm({kg: kg ?? "", pcs: pcs ?? ""}); setEditingYield(true); }}
                          style={{padding:"13px 22px",borderRadius:K.rPill,fontSize:14,
                            ...(hasYield?{}:{background:K.warn,boxShadow:"0 4px 14px rgba(196,121,12,.28)"})}}>
                          {hasYield?T2("Edit yield"):T2("Add yield")}
                        </KButton>
                      )}
                    </div>
                  );
                })()}

                {/* ── Procedure panel ── */}
                <div className="kh-cardart-sm" style={{borderRadius:editingSteps?"0 0 18px 18px":18,backgroundColor:K.cardWarm,
                  border:`1px solid ${K.cardWarmLine}`,borderTop:editingSteps?"none":`1px solid ${K.cardWarmLine}`,
                  boxShadow:K.shadowCard,padding:"18px 20px 20px",marginTop:editingSteps?-16:0}}>
                {!editingSteps&&<div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap",marginBottom:14}}>
                  <span style={{display:"flex",alignItems:"center",gap:12,minWidth:0}}>
                    <span style={{color:K.sbGold,display:"flex",flexShrink:0}}><Icon name="chefHat" size={26} strokeWidth={1.7}/></span>
                    <span style={{minWidth:0}}>
                      <span style={{display:"block",fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle}}>{T2("Procedure")}</span>
                      <span style={{display:"block",fontSize:13,color:K.hdrMeta,marginTop:2}}>{T2("Step-by-step process to prepare this recipe")}</span>
                    </span>
                  </span>
                  {canEditSops&&!editingSteps&&(
                    // Enters the step editor with one blank step already added.
                    // sopAddStep is a functional update, so it lands on the form
                    // openSopEdit just queued rather than on a stale one.
                    <KButton icon="plus" onClick={()=>{openSopEdit(sopRecipe,sopCat);setEditingSteps(true);sopAddStep();}}
                      style={{padding:"12px 18px",borderRadius:K.rPill,fontSize:14,background:K.cardWarm,borderColor:K.cardWarmLine}}>{T2("Add step")}</KButton>
                  )}
                </div>}
                {editingSteps?(
                  <div>
                    <div style={{...type.label,fontSize:10.5,color:K.hdrMeta,marginBottom:10}}>
                      {T2("Steps")} ({sopForm.steps.length})
                    </div>
                    {sopForm.steps.map((step,si)=>(
                      // Each step is its own card. Rows separated only by a
                      // hairline ran together once a step had sub-steps, and
                      // there was no way to see where one ended.
                      <div key={si} style={{display:"flex",gap:12,alignItems:"flex-start",marginBottom:10,
                        padding:"14px",borderRadius:14,backgroundColor:"#FFFFFF",
                        border:`1px solid ${step.ccp?K.dangerBorder:K.cardWarmLine}`,
                        borderLeft:`3px solid ${step.ccp?K.danger:K.brand}`,boxShadow:K.shadowCard}}>
                        <div style={{display:"flex",flexDirection:"column",gap:6,alignItems:"center",flexShrink:0}}>
                          <span style={{display:"flex",alignItems:"center",justifyContent:"center",width:30,height:30,
                            borderRadius:"50%",background:step.ccp?K.danger:K.brand,color:"#FFFFFF",
                            fontSize:13,fontWeight:700,fontVariantNumeric:"tabular-nums"}}>{si+1}</span>
                          {/* Both reorder buttons rendered as a literal "?" - a
                              mojibake glyph where an arrow used to be. */}
                          <button onClick={()=>sopMoveStep(si,-1)} disabled={si===0} title={T2("Move up")}
                            style={{width:28,height:24,borderRadius:8,border:`1px solid ${K.line}`,background:K.surfaceAlt,
                              color:si>0?K.textMuted:K.lineStrong,cursor:si>0?"pointer":"default",padding:0,
                              display:"flex",alignItems:"center",justifyContent:"center"}}>
                            <Icon name="chevronD" size={13} strokeWidth={2.3} style={{transform:"rotate(180deg)"}}/>
                          </button>
                          <button onClick={()=>sopMoveStep(si,1)} disabled={si===sopForm.steps.length-1} title={T2("Move down")}
                            style={{width:28,height:24,borderRadius:8,border:`1px solid ${K.line}`,background:K.surfaceAlt,
                              color:si<sopForm.steps.length-1?K.textMuted:K.lineStrong,
                              cursor:si<sopForm.steps.length-1?"pointer":"default",padding:0,
                              display:"flex",alignItems:"center",justifyContent:"center"}}>
                            <Icon name="chevronD" size={13} strokeWidth={2.3}/>
                          </button>
                        </div>
                        <div style={{flex:1,minWidth:0}}>
                          <input value={step.t} onChange={e=>sopFormStep(si,"t",e.target.value)} placeholder={T2("Step title")}
                            style={{width:"100%",padding:"10px 13px",borderRadius:10,border:`1px solid ${K.line}`,
                              fontSize:14.5,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle,background:"#FFFFFF",
                              boxSizing:"border-box",marginBottom:8,fontFamily:K.fontBody,outline:"none"}}/>
                          <textarea value={step.i} onChange={e=>sopFormStep(si,"i",e.target.value)} placeholder={T2("Instructions (Hindi)")} rows={2}
                            style={{width:"100%",padding:"10px 13px",borderRadius:10,border:`1px solid ${K.line}`,
                              fontSize:14,fontWeight:500,color:K.text,background:"#FFFFFF",boxSizing:"border-box",
                              resize:"vertical",minHeight:64,marginBottom:10,fontFamily:K.fontBody,outline:"none",lineHeight:1.5}}/>
                          <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
                            {/* A step with sub-steps takes its time from them, so
                                the timer is hidden rather than left to contradict. */}
                            {!(step.subs&&step.subs.length>0)&&(
                              <span style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:10,
                                border:`1px solid ${K.line}`,overflow:"hidden",width:126}}>
                                <span style={{padding:"0 0 0 11px",color:K.textFaint,display:"flex"}}><Icon name="clock" size={14} strokeWidth={2}/></span>
                                <input type="number" step="0.5" min="0" value={step.tm?Math.round(step.tm/60*10)/10:""}
                                  onChange={e=>sopFormStep(si,"tm",Math.round(Math.max(0,parseFloat(e.target.value)||0)*60))}
                                  placeholder="0"
                                  style={{flex:1,minWidth:0,padding:"9px 0 9px 8px",border:"none",outline:"none",background:"transparent",
                                    fontSize:14,fontWeight:700,color:K.text,fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums"}}/>
                                <span style={{padding:"0 11px 0 4px",fontSize:12.5,fontWeight:700,color:K.textFaint}}>min</span>
                              </span>
                            )}
                            <span style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:10,
                              border:`1px solid ${step.ccp?K.dangerBorder:K.line}`,overflow:"hidden",flex:"1 1 200px",minWidth:0}}>
                              <span style={{padding:"0 0 0 11px",fontSize:11,fontWeight:700,letterSpacing:".5px",
                                color:step.ccp?K.danger:K.textFaint}}>CCP</span>
                              <input value={step.ccp} onChange={e=>sopFormStep(si,"ccp",e.target.value)} list={"ccp-opts-"+si}
                                placeholder={T2("Critical control (optional)")}
                                style={{flex:1,minWidth:0,padding:"9px 11px 9px 9px",border:"none",outline:"none",background:"transparent",
                                  fontSize:13.5,color:K.text,fontFamily:K.fontBody}}/>
                            </span>
                            {/* D-1 is a state, so it reads as a chip that fills
                                when on, not a bare checkbox with a loose label. */}
                            <label style={{display:"inline-flex",alignItems:"center",gap:8,cursor:"pointer",flexShrink:0,
                              padding:"9px 14px",borderRadius:10,fontSize:13,fontWeight:700,
                              background:step.d1?K.brandBg:"#FFFFFF",
                              border:`1px solid ${step.d1?K.brandBorder:K.line}`,
                              color:step.d1?K.brandText:K.textMuted}}>
                              <input type="checkbox" checked={step.d1} onChange={e=>sopFormStep(si,"d1",e.target.checked)}
                                style={{width:15,height:15,accentColor:K.brand,cursor:"pointer",margin:0}}/>
                              {T2("Prep a day ahead")}
                            </label>
                          </div>
                          {(step.subs&&step.subs.length>0)&&(
                            <div style={{marginTop:14}}>
                              <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10,flexWrap:"wrap"}}>
                                <span style={{...type.label,fontSize:10.5,color:K.hdrMeta}}>
                                  {T2("Sub-steps")} ({step.subs.length})
                                </span>
                                {step.d1&&<span style={{fontSize:11,fontWeight:700,color:K.brandText,background:K.brandBg,
                                  padding:"3px 9px",borderRadius:K.rPill,border:`1px solid ${K.brandBorder}`}}>{T2("Prepped a day ahead")}</span>}
                                <span style={{flex:1,height:1,background:K.cardWarmLine,minWidth:10}}/>
                              </div>
                              {step.subs.map((sb,sbi)=>(
                                <div key={sbi} style={{display:"flex",gap:12,alignItems:"flex-start",marginBottom:10,
                                  padding:"12px",borderRadius:13,background:K.surfaceAlt,
                                  border:`1px solid ${sb.ccp?K.dangerBorder:K.line}`}}>
                                  {/* 1a, 1b … rather than a bare letter: a chef
                                      reading the printed SOP calls it out that way. */}
                                  <span style={{display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,
                                    width:38,height:38,borderRadius:11,background:K.brandBg,border:`1px solid ${K.brandBorder}`,
                                    fontSize:13,fontWeight:700,color:K.brandText}}>{si+1}{String.fromCharCode(97+sbi)}</span>
                                  <div style={{flex:1,minWidth:0}}>
                                    <input value={sb.t} onChange={e=>sopEditSub(si,sbi,"t",e.target.value)}
                                      placeholder={T2("Sub-step title")}
                                      style={{width:"100%",padding:"9px 12px",borderRadius:10,border:`1px solid ${K.line}`,
                                        fontSize:13.5,fontWeight:700,color:K.hdrTitle,background:"#FFFFFF",boxSizing:"border-box",
                                        marginBottom:8,fontFamily:K.fontBody,outline:"none"}}/>
                                    <textarea value={sb.i} onChange={e=>sopEditSub(si,sbi,"i",e.target.value)}
                                      placeholder={T2("Instructions (Hindi)")} rows={2}
                                      style={{width:"100%",padding:"9px 12px",borderRadius:10,border:`1px solid ${K.line}`,
                                        fontSize:14,color:K.text,background:"#FFFFFF",boxSizing:"border-box",resize:"vertical",
                                        minHeight:56,marginBottom:8,fontFamily:K.fontBody,outline:"none",lineHeight:1.5}}/>
                                    <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
                                      <span style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:10,
                                        border:`1px solid ${K.line}`,overflow:"hidden",width:150}}>
                                        <span style={{display:"flex",alignItems:"center",gap:6,padding:"0 0 0 11px",
                                          fontSize:12,fontWeight:700,color:K.warn}}>
                                          <Icon name="clock" size={14} strokeWidth={2}/>{T2("Timer")}
                                        </span>
                                        <input type="number" step="0.5" min="0" value={sb.tm?Math.round(sb.tm/60*10)/10:""}
                                          onChange={e=>sopEditSub(si,sbi,"tm",String(Math.round(Math.max(0,parseFloat(e.target.value)||0)*60)))}
                                          placeholder="0"
                                          style={{flex:1,minWidth:0,padding:"9px 0 9px 8px",border:"none",outline:"none",
                                            background:"transparent",fontSize:14,fontWeight:700,color:K.text,
                                            fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums"}}/>
                                        <span style={{padding:"0 11px 0 4px",fontSize:12.5,fontWeight:700,color:K.textFaint}}>min</span>
                                      </span>
                                      <span style={{display:"flex",alignItems:"center",background:"#FFFFFF",borderRadius:10,
                                        border:`1px solid ${sb.ccp?K.dangerBorder:K.line}`,overflow:"hidden",flex:"1 1 220px",minWidth:0}}>
                                        <span style={{display:"flex",alignItems:"center",gap:6,padding:"0 0 0 11px",
                                          fontSize:11,fontWeight:700,letterSpacing:".5px",color:sb.ccp?K.danger:K.textFaint}}>
                                          <span style={{width:7,height:7,borderRadius:"50%",background:sb.ccp?K.danger:K.lineStrong}}/>CCP
                                        </span>
                                        {/* A datalist, so one control both offers
                                            the wordings already used elsewhere in
                                            this recipe and accepts a new one. */}
                                        <input value={sb.ccp||""} onChange={e=>sopEditSub(si,sbi,"ccp",e.target.value)}
                                          list={"ccp-opts-"+si} placeholder={T2("Critical control (optional)")}
                                          style={{flex:1,minWidth:0,padding:"9px 11px 9px 9px",border:"none",outline:"none",
                                            background:"transparent",fontSize:13.5,color:K.text,fontFamily:K.fontBody}}/>
                                      </span>
                                    </div>
                                  </div>
                                  <button onClick={()=>sopRemoveSub(si,sbi)} className="kh-rip" onPointerDown={ripple}
                                    title={T2("Remove sub-step")}
                                    style={{width:34,height:34,borderRadius:10,flexShrink:0,border:`1px solid ${K.dangerBorder}`,
                                      background:K.dangerBg,color:K.danger,cursor:"pointer",padding:0,
                                      display:"flex",alignItems:"center",justifyContent:"center"}}>
                                    <Icon name="trash" size={15}/>
                                  </button>
                                </div>
                              ))}
                              {/* One datalist per step, feeding every sub-step's
                                  CCP field with the values already in use. */}
                              <datalist id={"ccp-opts-"+si}>
                                {[...new Set(safeArr(sopForm.steps).flatMap(s=>[s.ccp,...safeArr(s.subs).map(x=>x.ccp)]).filter(Boolean))]
                                  .map(v=><option key={v} value={v}/>)}
                              </datalist>
                            </div>
                          )}
                          <button onClick={()=>sopAddSub(si)} className="kh-rip" onPointerDown={ripple} style={{display:"inline-flex",alignItems:"center",gap:7,marginTop:10,padding:"8px 14px",borderRadius:K.rPill,background:"#FFFFFF",border:`1px solid ${K.line}`,color:K.textBody,fontSize:13,fontWeight:600,cursor:"pointer",fontFamily:K.fontBody}}><Icon name="plus" size={14} strokeWidth={2.1}/>{T2("Add sub-step")}</button>
                        </div>
                        {/* Was a 24px square whose label was a literal em dash —
                            another mangled glyph — floating clear of the fields
                            it belongs to. Now a trash button sized and aligned
                            to the title input beside it. */}
                        <button onClick={()=>sopRemoveStep(si)} className="kh-rip" onPointerDown={ripple} title={T2("Remove step")}
                          style={{width:38,height:38,borderRadius:10,border:`1px solid ${K.dangerBorder}`,background:K.dangerBg,
                            cursor:"pointer",color:K.danger,flexShrink:0,padding:0,
                            display:"flex",alignItems:"center",justifyContent:"center"}}>
                          <Icon name="trash" size={16}/>
                        </button>
                      </div>
                    ))}
                    {/* Dashed, because it adds a row that does not exist yet —
                        the same signal the Add Category tile uses. */}
                    <button onClick={sopAddStep} className="kh-sopadd kh-rip" onPointerDown={ripple}
                      style={{display:"flex",alignItems:"center",justifyContent:"center",gap:9,width:"100%",
                        padding:"14px",borderRadius:14,background:K.brandSoft,border:`1.5px dashed ${K.brandBorder}`,
                        color:K.brandText,fontSize:14,fontWeight:700,cursor:"pointer",marginTop:4,
                        fontFamily:K.fontBody,transition:"background .16s, border-color .16s"}}>
                      <Icon name="plus" size={16} strokeWidth={2.1}/>{T2("Add step")}
                    </button>
                    <div style={{display:"flex",gap:10,marginTop:16,justifyContent:"flex-end",flexWrap:"wrap"}}>
                      <KButton icon="close" onClick={()=>{setEditingSteps(false);setSopModal(null);}}
                        style={{padding:"13px 20px",borderRadius:K.rPill,fontSize:14,background:"#FFFFFF",borderColor:K.cardWarmLine}}>{T2("Cancel")}</KButton>
                      <KButton variant="brand" icon="check" onClick={()=>{saveSop();setEditingSteps(false);}}
                        style={{padding:"13px 26px",borderRadius:K.rPill,fontSize:14}}>{T2("Save recipe")}</KButton>
                    </div>
                  </div>
                ):(
                  safeArr(sopRecipe.steps).map((step,si)=>(
                    <div key={si} className="kh-sopcard" style={{marginBottom:10,padding:"14px 16px",borderRadius:14,
                      background:step.ccp?K.dangerBg:"#FFFFFF",
                      border:`1px solid ${step.ccp?K.dangerBorder:K.cardWarmLine}`,
                      ...(step.ccp?{borderLeft:`3px solid ${K.danger}`}:{})}}>
                      <div style={{display:"flex",gap:14,alignItems:"flex-start"}}>
                        <div style={{width:34,height:34,borderRadius:"50%",background:step.ccp?K.danger:K.brand,
                          display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,fontWeight:700,
                          color:"#FFFFFF",flexShrink:0,fontVariantNumeric:"tabular-nums"}}>{si+1}</div>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontSize:15,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle,marginBottom:3}}>
                            {cleanStepText(step.t)}
                            {Array.isArray(step.subs)&&step.subs.length>0&&<span style={{fontSize:12,color:K.textFaint,fontWeight:500,marginLeft:9}}>({step.subs.length} {T2("sub-steps")})</span>}
                          </div>
                          <div style={{fontSize:13,color:K.hdrMeta,lineHeight:1.55}}>{cleanStepText(step.i||step.desc||"")}</div>
                          {step.tm>0&&<span style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:12,fontWeight:600,color:K.warn,background:K.warnBg,border:`1px solid ${K.warnBorder}`,padding:"4px 10px",borderRadius:K.rPill,marginTop:8}}><Icon name="clock" size={12} strokeWidth={2.1}/>{fmtT(step.tm)}</span>}
                          {step.ccp&&<span style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:12,fontWeight:600,color:K.danger,background:"#FFFFFF",border:`1px solid ${K.dangerBorder}`,padding:"4px 10px",borderRadius:K.rPill,marginTop:8,marginLeft:7}}><Icon name="alert" size={12} strokeWidth={2.1}/>CCP: {step.ccp}</span>}
                        </div>
                        {canEditSops&&(
                          <button className="kh-sopmenu is-open kh-rip" onPointerDown={ripple} title={T2("Edit steps")}
                            onClick={()=>{openSopEdit(sopRecipe,sopCat);setEditingSteps(true);}}
                            style={{width:30,height:30,borderRadius:"50%",flexShrink:0,background:"#FFFFFF",
                              border:`1px solid ${K.cardWarmLine}`,color:K.textMuted,cursor:"pointer",
                              display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>
                            <Icon name="more" size={15}/>
                          </button>
                        )}
                      </div>
                      {Array.isArray(step.subs)&&step.subs.length>0&&(
                        <div style={{borderLeft:`2px solid ${C.gold}`,marginLeft:16,marginTop:8,paddingLeft:12}}>
                          {step.subs.map((sb,sbi)=>(
                            <div key={sbi} style={{padding:sb.ccp?"8px 10px":"6px 0",borderBottom:sbi<step.subs.length-1?`1px solid ${C.borderLight}`:"none",...(sb.ccp?{background:C.redBg,borderLeft:`3px solid ${C.red}`,marginLeft:-8,paddingLeft:8,borderRadius:6,marginBottom:2}:{})}}>
                              <div style={{display:"flex",gap:8,alignItems:"flex-start"}}>
                                <span style={{fontSize:11,fontWeight:700,color:sb.ccp?C.red:C.gold,minWidth:22}}>{si+1}{String.fromCharCode(97+sbi)}.</span>
                                <div style={{flex:1}}>
                                  <div style={{fontSize:12,fontWeight:600,color:C.text}}>{sb.t}</div>
                                  {sb.i&&<div style={{fontSize:11,color:C.muted,marginTop:2}}>{sb.i}</div>}
                                  <div style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:sb.tm||sb.ccp?4:0}}>
                                    {sb.tm>0&&<span style={{fontSize:11,color:C.amber,background:C.amberBg,padding:"3px 8px",borderRadius:6,display:"inline-block"}}>⏱ {fmtT(sb.tm)}</span>}
                                    {sb.ccp&&<span style={{fontSize:11,color:C.red,background:"#fff",padding:"3px 8px",borderRadius:6,display:"inline-block",fontWeight:600,border:`1px solid ${C.redBorder}`}}>🔴 CCP: {sb.ccp}</span>}
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
                {/* ——— CCP Summary Table ——— */}
                {(()=>{
                  const rows=[];
                  safeArr(sopRecipe.steps).forEach((s,si)=>{
                    if(s.ccp) rows.push({label:`${si+1}`,process:cleanStepText(s.t),ccp:s.ccp});
                    (s.subs||[]).forEach((sb,sbi)=>{
                      if(sb.ccp) rows.push({label:`${si+1}${String.fromCharCode(97+sbi)}`,process:cleanStepText(sb.t),ccp:sb.ccp});
                    });
                  });
                  if(!rows.length) return null;
                  return(
                  <div style={{marginTop:16,padding:"14px 16px",background:C.redBg,borderRadius:12,border:`1px solid ${C.redBorder}`}}>
                    <div style={{fontSize:13,fontWeight:700,color:C.red,marginBottom:10,display:"flex",alignItems:"center",gap:6}}>🔴 Critical Control Points ({rows.length})</div>
                    <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                      <thead>
                        <tr style={{borderBottom:`1px solid ${C.redBorder}`}}>
                          <th style={{textAlign:"left",padding:"6px 8px",fontWeight:700,color:C.red,width:50}}>Step</th>
                          <th style={{textAlign:"left",padding:"6px 8px",fontWeight:700,color:C.red}}>Process</th>
                          <th style={{textAlign:"left",padding:"6px 8px",fontWeight:700,color:C.red}}>CCP</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r,i)=>(
                          <tr key={i} style={{borderBottom:`1px solid ${C.redBorder}22`}}>
                            <td style={{padding:"6px 8px",fontWeight:700,color:C.text}}>{r.label}</td>
                            <td style={{padding:"6px 8px",color:C.text,lineHeight:1.4}}>{r.process}</td>
                            <td style={{padding:"6px 8px",color:C.red,fontWeight:600,lineHeight:1.4}}>{r.ccp}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );})()}
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* Closing used to be rendered here — moved out to its own standalone
          screen/permission (production_closing). See ClosingView.jsx. */}

      {/* --- PLANNING TAB — production_plans (Phase 4) --- */}
      {tab==="planning"&&(()=>{
        // Planning's writes (yield pins, Apply, Accept/Clear overrides, the
        // Ordering Sheet's quantity edits/category moves) are admin/head_chef
        // only from here on — everyone else still sees the full tab (dates,
        // dishes, auto/pinned values, ingredients) but every control that
        // would change a number is disabled or hidden instead of removing
        // the tab outright. An explicit granular override (see
        // kitchenTabOverride above) wins over this default when an admin has
        // actually set one.
        const planningOverride = kitchenTabOverride('planning');
        const canEditPlanning = planningOverride!==undefined ? planningOverride==='edit' : (currentUser?.role==='admin' || currentUser?.role==='head_chef');
        // Despite the name (kept so every downstream reader below didn't need
        // a rename), this is no longer >=TODAY-only — the calendar's own
        // prev/next-month nav already let a chef browse to a past month, but
        // every past day silently showed empty because this list excluded
        // anything before today, so there was no way to re-open a past day's
        // Day Sheet or Manpower Plan (e.g. to reprint one or sanity-check
        // what was actually planned). Past AND future events both belong
        // here now.
        const upcomingEvs = evList
          .slice()
          .sort((a,b)=>{
            if(a.date!==b.date) return a.date.localeCompare(b.date);
            return (a.time||"").localeCompare(b.time||"");
          });
        // V93 — day-level combined planning: a day with several functions used
        // to force the chef to plan each one separately with no shared view.
        // planEvId can now also hold a "__combined__:<date>" sentinel, meaning
        // "every function on this date" rather than one real event — selEv
        // becomes a synthetic pax/menu-union stand-in, and writes fan out
        // proportionally (by pax share) across the real contributing events
        // instead of hitting one event_id. Everything downstream that reads
        // selEv/dishes/planRows generically (bgDemand, stats, the dish list,
        // the ingredient modal) works unchanged either way.
        const COMBINED_PREFIX = '__combined__:';
        const isCombinedId = id => typeof id==='string' && id.startsWith(COMBINED_PREFIX);
        // "<from>..<to>" — a single day encodes as "<d>..<d>", so every
        // reader below handles a range and a single date the same way.
        function combinedRangeOf(id){
          const raw = id.slice(COMBINED_PREFIX.length);
          const sep = raw.indexOf('..');
          return sep>=0 ? { from: raw.slice(0,sep), to: raw.slice(sep+2) } : { from: raw, to: raw };
        }
        const makeCombinedId = (from,to) => COMBINED_PREFIX+from+'..'+(to||from);

        const dateEvs = planEvId && isCombinedId(planEvId)
          ? (()=>{ const {from,to} = combinedRangeOf(planEvId); return upcomingEvs.filter(e=>e.date>=from && e.date<=to); })()
          : (planSelDate ? upcomingEvs.filter(e=>e.date===planSelDate) : []);
        const isCombinedMode = !!planEvId && isCombinedId(planEvId) && dateEvs.length>0;
        const realSelEv = (planEvId && !isCombinedId(planEvId)) ? upcomingEvs.find(e=>e.id===planEvId) : null;
        const combinedRange = planEvId && isCombinedId(planEvId) ? combinedRangeOf(planEvId) : null;
        // Shared by the calendar grid (range highlight) and the selected-date
        // card below it — a stray planRangeEnd before planSelDate (stale
        // state) just collapses back to the single-day case.
        const effRangeEnd = (planSelDate && planRangeEnd && planRangeEnd>=planSelDate) ? planRangeEnd : planSelDate;
        const isRange = !!planSelDate && effRangeEnd !== planSelDate;
        const combinedEv = isCombinedMode ? {
          id: planEvId,
          guest: dateEvs.length>1 ? dateEvs.length+" "+T2("functions combined") : (dateEvs[0].guest||T2("Function")),
          pax: dateEvs.reduce((s,e)=>s+(+e.pax||0),0),
          date: combinedRange.from,
          time: null,
          venue: dateEvs.length>1 ? T2("Multiple venues") : (dateEvs[0].venue||""),
          menu: Array.from(new Set(dateEvs.flatMap(e=>menuArr(e)))),
        } : null;
        const selEv = combinedEv || realSelEv;
        const dishes = selEv ? menuArr(selEv) : [];
        const fmtDate = d => { try { return new Date(d+"T00:00").toLocaleDateString("en-IN",{day:"numeric",month:"short",weekday:"short"}); } catch(e){ return d; } };
        const fmtTime = t => (t||"").slice(0,5);
        const ctx = selEv ? {evId:selEv.id, evDate:selEv.date, venue:selEv.venue||""} : null;

        // Which real events actually feed a given dish's combined number —
        // menu-membership for a real dish, every function on the day for a
        // base-gravy pseudo-dish (it isn't a literal menu item on anyone's menu).
        function contributingEvsForDish(dish, isBg){
          if(!isCombinedMode) return realSelEv ? [realSelEv] : [];
          if(isBg) return dateEvs;
          return dateEvs.filter(ev => menuArr(ev).includes(dish));
        }
        function autoKgForEv(dish, ev, st){
          if(!st || !st.baseYield) return 0;
          const bp = st.recipe?.ingredients?.base_pax || 300;
          return (ev.pax||0)/bp * st.baseYield;
        }

        // Group upcoming events by date for the <select> optgroups
        const evsByDate = upcomingEvs.reduce((acc,ev)=>{
          if(!acc[ev.date]) acc[ev.date] = [];
          acc[ev.date].push(ev);
          return acc;
        },{});
        const evDates = Object.keys(evsByDate).sort();

        // Use the canonical resolver (Tier 0: DISH_NAME_MAP, Tier 1: exact, Tier 2: substring, Tier 3: normDish)
        // — same resolver Menu Packages uses, so mappings shown there apply here too.
        function dishStatus(lmsName) {
          const found = findRecipeForDish(lmsName);
          if(!found) return { state:"missing", color:C.red, catId:null, baseYield:null, basePcs:null };
          // A dish's own explicit SOP-section tag (Dish Mapping modal's "SOP /
          // recipe section" pills, dish_categories table) wins over whichever
          // category the RECIPE it's linked to happens to be filed under —
          // the recipe link is about which write-up/yield data to cook from,
          // not which station this dish itself shows under. Reported live:
          // "Hing Papad" is tagged APC but its linked recipe ("Aerated
          // Drinks", reused for yield purposes) is filed under Beverages, so
          // it printed on the Day Dish Sheet — and was already grouped on
          // this same tab's own on-screen tiles — under Beverages instead of
          // APC. getExplicitCatIdForDish reads the SAME dish_categories
          // override the Dish Mapping modal's pills write; falls through to
          // the recipe's own category only when no explicit tag exists,
          // matching getCatIdForDish's own precedence (used elsewhere for
          // this exact purpose) without inheriting its "always guesses
          // something, never null" fallback — that would silently empty out
          // this tab's "Unmapped" bucket, which depends on catId staying
          // null for a dish with truly no recipe match at all.
          const catId = getExplicitCatIdForDish(lmsName) || found.cat?.id || null;
          const y = found.ingredients?.base_yield?.kg;
          const baseYield = (typeof y==="number" && y>0) ? y : null;
          const yp = found.ingredients?.base_yield?.pcs;
          const basePcs = (typeof yp==="number" && yp>0) ? yp : null;
          return { state:baseYield?"ready":"noyield", color:baseYield?C.green:C.amber, recipe:found, catId, baseYield, basePcs };
        }

        // planRows (the hook state) is single-event-scoped, loaded for
        // whichever real event planEvId last pointed at. In combined mode it
        // doesn't apply — build an equivalent map instead, summing each
        // contributing function's own override-or-auto share per dish, from
        // evPlanRows (already loaded for every event — no extra fetch). Every
        // dish gets an entry (__auto:true when nothing is pinned) so the auto
        // suggestion shown is the correct day-aware total, not one function's.
        //
        // NOTE: deliberately named viewPlanRows, NOT planRows — a same-named
        // local const here would shadow the hook state for this entire
        // function scope (including above this line, in the TDZ), throwing
        // "Cannot access 'planRows' before initialization" the moment this
        // tab renders. Every read below that means "the current view's rows"
        // must go through viewPlanRows; the bare hook state `planRows` is
        // only ever read directly by savePlanYield/the load effect elsewhere.
        const combinedPlanRows = {};
        if(isCombinedMode){
          const seen = new Set();
          dishes.forEach(dish=>{
            if(seen.has(dish)) return; seen.add(dish);
            const st = dishStatus(dish);
            const fns = contributingEvsForDish(dish, false);
            if(fns.length===0) return;
            let anyOverride=false, total=0;
            fns.forEach(ev=>{
              const row = evPlanRows?.[ev.id]?.[dish];
              const rawOverride = row?.target_yield_kg;
              const hasOverride = row!=null && rawOverride!=null;
              if(hasOverride){ anyOverride=true; total+=Number(rawOverride); }
              else total += autoKgForEv(dish, ev, st);
            });
            combinedPlanRows[dish] = { target_yield_kg: Math.round(total*10)/10, section_yields:null, __auto:!anyOverride };
          });
        }
        const viewPlanRows = isCombinedMode ? combinedPlanRows : planRows;
        // Combined mode's day-aware auto suggestion (falls back to the raw
        // single-event formula's result when not in combined mode, or when a
        // dish has no combined entry at all — e.g. nothing on the day's menus
        // resolves it, which the raw formula also can't help with).
        function daySuggested(dish, rawSuggested){
          if(isCombinedMode && viewPlanRows[dish]?.__auto) return viewPlanRows[dish].target_yield_kg;
          return rawSuggested;
        }
        function isRealOverride(dish){
          return !!viewPlanRows[dish] && !viewPlanRows[dish].__auto;
        }
        // Same day-aware sum as daySuggested, for a recipe's per-section
        // auto yield. Section-level overrides stay single-function-only
        // (saveYield refuses a combined section write), but the AUTO number
        // shown must still reflect only the functions that actually ordered
        // this dish, not the whole day's pax.
        function daySectionAutoKg(dish, basePax, secYieldKg){
          const fns = contributingEvsForDish(dish, false);
          if(fns.length===0) return 0;
          return fns.reduce((s,ev)=>s+((ev.pax||0)/basePax*secYieldKg),0);
        }

        // On-blur handler: save only if changed. Also skip if typed value equals auto suggestion (would create a redundant override).
        function onYieldBlur(dish, rowCtx){
          const draft = planDrafts[dish];
          if(draft===undefined) return;
          const draftStr = String(draft).trim();
          const savedStr = String(isRealOverride(dish) ? (viewPlanRows[dish]?.target_yield_kg ?? "") : "");
          if(draftStr === savedStr) return;
          // If chef typed the exact auto suggestion and dish isn't already an override, don't create a redundant pin
          if(!isRealOverride(dish) && draftStr !== ""){
            const st = dishStatus(dish);
            if(st.baseYield){
              const bp = st.recipe?.ingredients?.base_pax || 300;
              const autoKg = Math.round(daySuggested(dish, selEv.pax/bp * st.baseYield) * 10)/10;
              if(draftStr === String(autoKg)){
                setPlanDrafts(p=>{const c={...p};delete c[dish];return c;});
                return;
              }
            }
          }
          saveYield(dish, draft, rowCtx);
        }

        // Unified save: single-function mode behaves exactly as before
        // (delegates straight to savePlanYield). Combined mode has no one
        // event_id to write to — it distributes the entered total across
        // every contributing function's OWN production_plans row, by that
        // function's share of the combined pax for this dish, then each
        // write updates evPlanRows (which combinedPlanRows is derived from)
        // so the UI reflects it immediately. Per-section overrides aren't
        // distributable this way — point the chef at a single function's tab.
        async function saveYield(dish, rawVal, rowCtx, section){
          if(!isCombinedMode) return savePlanYield(dish, rawVal, rowCtx, section);
          if(section){ alert(T2("Switch to a single function's tab to set a per-section amount.")); return; }
          const isBg = !!rowCtx?.isBaseGravy;
          const fns = contributingEvsForDish(dish, isBg);
          if(fns.length===0) return;
          const totalFnsPax = fns.reduce((s,e)=>s+(+e.pax||0),0) || 1;
          const trimmed = (rawVal==null?"":String(rawVal)).trim();
          const num = trimmed==="" ? null : parseFloat(trimmed);
          setPlanSaving(p=>{const s=new Set(p);s.add(dish);return s;});
          try{
            await Promise.all(fns.map(fn=>{
              const share = (num===null||isNaN(num)) ? null : Math.round(num*(fn.pax/totalFnsPax)*10)/10;
              return saveProductionPlanRow(fn, dish, share, rowCtx?.recipe);
            }));
            setPlanDrafts(p=>{const c={...p};delete c[dish];return c;});
          } finally {
            setPlanSaving(p=>{const s=new Set(p);s.delete(dish);return s;});
          }
        }

        // Group dishes by section (RECIPE_DB.cats order). Store-mapped dishes are excluded (they're issued from store, not prepped).
        const grouped = new Map();
        const unmapped = [];
        dishes.forEach((dish,idx)=>{
          // Explicitly marked "no SOP needed" — skip it from Planning entirely,
          // the same way a store-issued dish is skipped below. Without this,
          // marking a dish __none__ could never actually clear it from Unmapped:
          // findRecipeForDish also returns null for that case (nothing TO find),
          // so dishStatus().catId would still read as missing.
          if(isDishNoSopMarked(dish)) return;
          const st = dishStatus(dish);
          if(!st.catId){
            // No recipe. If it has a store mapping, it's issued from store — skip from planning entirely.
            if(resolveDishStore(dish)) return;
            unmapped.push({dish,st,idx});
            return;
          }
          if(!grouped.has(st.catId)){
            const cat = RECIPE_DB.cats.find(c=>c.id===st.catId) || {id:st.catId,name:st.catId,icon:"🍽"};
            grouped.set(st.catId,{cat,items:[]});
          }
          grouped.get(st.catId).items.push({dish,st,idx});
        });
        const orderedGroups = RECIPE_DB.cats
          .filter(c=>grouped.has(c.id))
          .map(c=>grouped.get(c.id));

        // "Download Day Sheet" (the Combined Kitchen Day Sheet print) always
        // covers every function on planSelDate..effRangeEnd, independent of
        // whichever single-function/combined view this tab happens to be
        // showing right now — clicking it must never silently flip what the
        // rest of this screen displays. dateEvs itself is ALREADY mode-
        // independent (see its own definition above: it resolves to "every
        // event on this date" whether or not planEvId is currently a
        // combined-mode id), so this just re-runs the same dish→SOP-section
        // resolution orderedGroups above already uses, against the day's
        // full dish set instead of whatever `dishes` (selEv-scoped) holds.
        // Gated on showDaySheet (not computed unconditionally every render)
        // — this tab is already one of the two heaviest-rendered screens in
        // the app (see this session's own earlier perf-audit work), and this
        // duplicates orderedGroups' own per-dish classification loop; no
        // reason to pay that twice on every render when the sheet isn't
        // even open. Caught by adversarial review.
        //
        // Reported live: "Tanya Ahlawat" printed 2 of her 3 real Soup Station
        // picks under the wrong SOP page (Manchow Soup/Khao Suey Soup are
        // SOP-tagged 'chinese', not 'soup') — but the bigger issue was that
        // events.menu (menuArr's own source, the Kitchen-only mirror) can
        // itself disagree with what's actually ticked in the Menu Builder's
        // package/catalogue-section pills. Per the user: decide WHICH dishes
        // belong to a function from the real package/catalogue-section
        // selection (daySheetMenuArr, sourced from event_items — see its
        // own comment above), and keep deciding WHICH PAGE each one
        // prints on from its SOP/recipe category (dishStatus/orderedGroups,
        // unchanged) — the two stay independent on purpose.
        let dayOrderedGroups = [];
        let dayContributingEvsForDish = () => [];
        if(showDaySheet){
          // Per the user's explicit ask: the Day Sheet hides the APC and
          // Beverages SOP sections outright, and hides bread items — identified via the
          // SALES CATALOGUE section (daySheetBreadDishes, fetched above),
          // not the SOP/recipe category, since bread dishes are scattered
          // across several SOP categories (tandoor, maincourse, ...).
          const breadSet = daySheetBreadDishes || new Set();
          // Reuses dayDishToEvs's own (already de-duped, already memoized)
          // key set instead of re-deriving the same dish list again here —
          // see that memo's own comment for why re-deriving it was part of
          // the reported slowdown.
          const dayDishNames = Array.from(dayDishToEvs.keys()).filter(dish=>!breadSet.has(dish));
          const dayGrouped = new Map();
          dayDishNames.forEach(dish=>{
            if(isDishNoSopMarked(dish)) return;
            const st = dishStatus(dish);
            // dishStatus() forces catId:null whenever findRecipeForDish can't
            // resolve an actual recipe — correct for Planning's own "Unmapped"
            // bucket (that one genuinely needs a recipe for yield/ingredients),
            // but wrong here: a dish can be explicitly SOP-tagged via the Dish
            // Mapping modal (dish_categories) with no recipe written up yet,
            // and still needs to print on its station's Day Sheet page.
            // Reported live: "Sichuan Mushroom" (tagged 'chinese', no recipe)
            // showed on the Function Plan print but never on the Day Sheet.
            const catId = getExplicitCatIdForDish(dish) || st.catId;
            if(!catId) return; // genuinely unmapped — no explicit SOP tag and no recipe to fall back on
            // Store-issued (dish_store_map) wins over an explicit SOP tag here —
            // nothing is prepped on-site for it regardless of which station it's
            // nominally filed under, same guard Planning's own loop already
            // applies (line ~6227). Caught live: "Kulcha" carries a 'tandoor'
            // dish_categories tag AND a store mapping — without this it would
            // wrongly print on the Tandoor Day Sheet page.
            if(resolveDishStore(dish)) return;
            if(catId==="apc"||catId==="beverages") return; // hidden on the Day Sheet per the user's explicit ask
            if(!dayGrouped.has(catId)){
              const cat = RECIPE_DB.cats.find(c=>c.id===catId) || {id:catId,name:catId,icon:"🍽"};
              dayGrouped.set(catId,{cat,items:[]});
            }
            dayGrouped.get(catId).items.push(dish);
          });
          dayOrderedGroups = RECIPE_DB.cats
            .filter(c=>dayGrouped.has(c.id))
            .map(c=>dayGrouped.get(c.id));
          dayContributingEvsForDish = dish => dayDishToEvs.get(dish) || [];
        }
        // Reported live: the sheet sat showing "No SOP-mapped dishes on this
        // day's menus yet" for a long stretch with no sign anything was
        // happening — daySheetDishesByEvent/daySheetBreadDishes both start
        // null (their own fetch effects are real network round trips, see
        // their own comments above) and dayOrderedGroups above treats null
        // the same as "genuinely empty" while they're still in flight, so
        // the very real empty-looking state and a merely-still-loading one
        // were visually identical. This just tells the print view which one
        // it actually is.
        const daySheetLoading = showDaySheet && (daySheetDishesByEvent===null || daySheetBreadDishes===null || daySheetCatSectionsById===null || daySheetDishSectionLinks===null || daySheetPlacementsByEvent===null);

        // V90 — Base Gravy demand: gravies aren't selected as menu dishes
        // themselves, they're consumed BY other dishes via ingredient-level
        // BG rows (Dish Library -> Ingredients -> type 'BG'). Sum how much of
        // each gravy this event's whole menu needs and show it as its own
        // pseudo-dish, same mechanism Event Day / Prep Day already use, so
        // chefs can see (and pin) a target kg for it here too.
        // Day-aware: sums each contributing function's own share instead of
        // reading one flat selEv.pax — in single-function mode
        // contributingEvsForDish returns just [selEv], so this collapses back
        // to the original single-event math unchanged.
        const bgDemand = {};
        dishes.forEach(dishName=>{
          const rec = findRecipeForDish(dishName);
          if (!rec?.ingredients?.items?.length) return;
          const baseKg = rec.ingredients.base_yield?.kg || null;
          contributingEvsForDish(dishName, false).forEach(ev=>{
            let bgs = [];
            if (baseKg) {
              const planRow = evPlanRows?.[ev.id]?.[dishName] || null;
              const rawPlanned = planRow?.target_yield_kg;
              const planned = (rawPlanned===null || rawPlanned===undefined) ? null : Number(rawPlanned);
              const defaultYield = ev.pax>0 ? (baseKg*ev.pax/(rec.ingredients.base_pax||300)) : baseKg;
              const effKg = planned!=null ? planned : defaultYield;
              const sectionYieldsPlan = planRow?.section_yields || null;
              let sectionFactors = null;
              if (sectionYieldsPlan) {
                const recSections = (rec.ingredients.items||[]).filter(i=>i.isSection && i.yield?.kg>0);
                const acc = {};
                recSections.forEach(sec=>{
                  const planKg = Number(sectionYieldsPlan[sec.name]);
                  if(planKg>0 && sec.yield.kg>0) acc[sec.name]=planKg/sec.yield.kg;
                });
                if (Object.keys(acc).length>0) sectionFactors=acc;
              }
              bgs = getBgDemandForYield(dishName, effKg, sectionFactors);
            } else {
              bgs = getBgDemandForDish(dishName, ev.pax);
            }
            bgs.forEach(b=>{
              if (!b.bgName || b.qty<=0) return;
              const key = b.bgName;
              if (!bgDemand[key]) bgDemand[key] = { totalKg: 0, _warned:false };
              const bu = String(b.unit||'kg').toLowerCase();
              const bq = Number(b.qty)||0;
              let deltaKg = 0;
              if (bu==='kg'||bu==='l') deltaKg = bq;
              else if (bu==='gm'||bu==='ml') deltaKg = bq/1000;
              else if (!bgDemand[key]._warned) {
                console.warn(`[bg-demand] BG '${key}' uses non-mass/volume unit '${b.unit}' — skipped from totalKg`);
                bgDemand[key]._warned = true;
              }
              bgDemand[key].totalKg += deltaKg;
            });
          });
        });
        const bgItems = [];
        let bgIdx = 9000;
        Object.keys(bgDemand).forEach(bgName=>{
          const dem = bgDemand[bgName];
          if (dem.totalKg<=0) return;
          const bgRec = findRecipeForDish(bgName);
          if (!bgRec || !bgRec.bg) { console.warn('[bg-inject] not a bg recipe:', bgName); return; }
          bgItems.push({ dish: bgName, st: dishStatus(bgName), idx: bgIdx++, isBaseGravy:true, demandKg: dem.totalKg });
        });
        if (bgItems.length > 0) {
          orderedGroups.unshift({ cat: {id:'__bg__', name:T2('Base Gravies'), icon:'🥘'}, items: bgItems });
        }

        // Plan-based stats: auto = using computed default; override = chef pinned; fromStore = issued from store (no prep); unmapped = no recipe AND no store link
        const stats = dishes.reduce((acc,d)=>{
          if(isDishNoSopMarked(d)) return acc; // explicitly resolved — doesn't belong in any bucket
          const st = dishStatus(d);
          if(!st.catId){
            if(resolveDishStore(d)) acc.fromStore++;
            else acc.unmapped++;
          }
          else if(isRealOverride(d)) acc.override++;
          else acc.auto++;
          return acc;
        },{auto:0,override:0,unmapped:0,fromStore:0});

        return(
          <div className="kh-an kh-an-fullbelow">
            {/* ── Calendar view: the day picker, beside the day's functions ──
                The heading lives INSIDE the calendar card rather than on a
                plate of its own above it. The calendar is what this screen is,
                so a separate title band only spent a row saying so twice. */}
            <div className="kh-an-row">

            <div className="kh-an-cal" style={{minWidth:0,display:"flex",flexDirection:"column",gap:14}}>

            {/* Calendar */}
            {(()=>{
              const MO_FULL=["January","February","March","April","May","June","July","August","September","October","November","December"];
              const DY_NAMES=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
              const pad = n => String(n).padStart(2,"0");
              const first = new Date(planCalYr,planCalMo,1).getDay();
              const dim = new Date(planCalYr,planCalMo+1,0).getDate();
              const prevDim = new Date(planCalYr,planCalMo,0).getDate();
              const cells = [];
              for(let i=first-1;i>=0;i--) cells.push({d:prevDim-i,c:false});
              for(let i=1;i<=dim;i++) cells.push({d:i,c:true});
              while(cells.length<42) cells.push({d:cells.length-first-dim+1,c:false});
              const cellDate = cell => cell.c?`${planCalYr}-${pad(planCalMo+1)}-${pad(cell.d)}`:null;
              const evsOnDate = d => upcomingEvs.filter(e=>e.date===d);
              const prevMo = ()=>{if(planCalMo===0){setPlanCalMo(11);setPlanCalYr(y=>y-1);}else setPlanCalMo(m=>m-1);};
              const nextMo = ()=>{if(planCalMo===11){setPlanCalMo(0);setPlanCalYr(y=>y+1);}else setPlanCalMo(m=>m+1);};
              return(
                <div className="kh-plcal" style={{backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:20,
                  overflow:"hidden",boxShadow:K.shadowCard}}>
                  {/* kh-pl*: phone layout for Planning lives in theme.js (max-width 640px). */}
                  <div className="kh-plcal-head" style={{display:"flex",alignItems:"center",gap:10,padding:"16px 20px",flexWrap:"wrap"}}>
                    <span className="kh-plcal-ico" style={{width:42,height:42,borderRadius:13,flexShrink:0,background:"#F0EEE7",
                      color:K.hdrMeta,display:"flex",alignItems:"center",justifyContent:"center",marginRight:4}}>
                      <Icon name="calendarDays" size={19} strokeWidth={1.8} />
                    </span>
                    <div className="kh-plcal-t" style={{...type.sectionHead,fontSize:28,fontWeight:700,color:K.hdrTitle,letterSpacing:"-0.4px",marginRight:6}}>
                      <KStableLabel labels={MO_FULL.map(m=>T2(m)+" "+planCalYr)}>{T2(MO_FULL[planCalMo])} {planCalYr}</KStableLabel>
                    </div>
                    <button onClick={prevMo} className="kh-calnav kh-tapmin kh-plcal-prev" aria-label={T2("Previous month")}
                      style={{width:34,height:34,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
                        cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center"}}>
                      <Icon name="chevronL" size={15} strokeWidth={2.1} />
                    </button>
                    <button onClick={nextMo} className="kh-calnav kh-tapmin kh-plcal-next" aria-label={T2("Next month")}
                      style={{width:34,height:34,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
                        cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center"}}>
                      <Icon name="chevronR" size={15} strokeWidth={2.1} />
                    </button>
                    <button onClick={()=>{const t=new Date();setPlanCalYr(t.getFullYear());setPlanCalMo(t.getMonth());setPlanSelDate(TODAY);setPlanRangeEnd(null);setPlanEvId(makeCombinedId(TODAY));}}
                      className="kh-calnav kh-plcal-today"
                      style={{marginLeft:6,padding:"8px 20px",borderRadius:999,background:"#FFFFFF",
                        border:`1px solid ${K.cardWarmLine}`,color:K.textBody,fontFamily:K.fontBody,
                        fontSize:13,fontWeight:700,cursor:"pointer"}}>{T2("Today")}</button>
                  </div>
                  <div className="kh-plcal-wd" style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",background:"#F4F2EC",
                    borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`}}>
                    {DY_NAMES.map(d=><div key={d} style={{textAlign:"center",fontFamily:K.fontBody,fontSize:12,
                      fontWeight:600,color:K.hdrMeta,padding:"9px 0"}}>{T2(d)}</div>)}
                  </div>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))"}}>
                    {cells.map((cell,i)=>{
                      const dt = cellDate(cell);
                      const evs2 = dt ? evsOnDate(dt) : [];
                      const isToday = dt === TODAY;
                      // Two-click range: pick a start day, then an end day —
                      // only while already sitting on a single-day Combined
                      // selection with no range yet. A third click (or one
                      // while a specific function, not Combined, is picked)
                      // always starts a brand new single-day selection, same
                      // as the original one-click behaviour.
                      const isStart = !!dt && dt === planSelDate;
                      const isEnd = dt === effRangeEnd && effRangeEnd !== planSelDate;
                      const isInRange = !!(dt && planSelDate && dt > planSelDate && dt < effRangeEnd);
                      const isSel = isStart || isEnd;
                      function onClick(){
                        if(!dt) return;
                        const pickingRangeEnd = planSelDate && !isRange && isCombinedId(planEvId) && dt!==planSelDate;
                        if(pickingRangeEnd){
                          const from = dt<planSelDate ? dt : planSelDate;
                          const to = dt<planSelDate ? planSelDate : dt;
                          setPlanSelDate(from); setPlanRangeEnd(to); setPlanEvId(makeCombinedId(from,to));
                          return;
                        }
                        if(dt===planSelDate && !isRange){ setPlanSelDate(null); setPlanRangeEnd(null); setPlanEvId(null); return; }
                        setPlanSelDate(dt); setPlanRangeEnd(null); setPlanEvId(makeCombinedId(dt));
                      }
                      const shownEvs = evs2.slice(0,2);
                      // Phone width: a text chip (venue dot + guest name) has
                      // no room to breathe in a ~50px cell — the actual
                      // source of a janky mobile calendar, not the grid
                      // itself. Below it becomes a row of plain venue-colored
                      // dots (no text); .kh-calchips/.kh-caldots (theme.js)
                      // toggle which renders, by viewport width, so this is
                      // CSS-only and needs no resize listener.
                      const dotEvs = evs2.slice(0,3);
                      const dotMore = evs2.length-dotEvs.length;
                      return(
                        <div key={i} onClick={onClick}
                          className={`kh-calcellbox${dt?" kh-calcell":""}`}
                          style={{padding:3,cursor:dt?"pointer":"default",minWidth:0,
                            borderBottom:`1px solid ${K.lineSoft}`,borderRight:(i%7)<6?`1px solid ${K.lineSoft}`:"none",
                            opacity:cell.c?1:.32}}>
                          {/* The selection is an inset tile, not a flooded cell:
                              filled edge to edge it merges with its neighbours
                              across the hairlines and stops looking like one day.
                              A range's start/end get the full "picked" fill;
                              the days between get a lighter wash so the whole
                              span reads as one selection without needing the
                              tiles to visually connect edge-to-edge. */}
                          <div style={{height:"100%",borderRadius:10,padding:"4px 5px",overflow:"hidden",
                            background:isSel?K.sageSel:isInRange?K.sageBg:isToday?"#F6EFDD":"transparent",
                            border:`1px solid ${isToday?K.goldSoft:"transparent"}`}}>
                            <div style={{display:"flex",marginBottom:2}}>
                              <span style={{minWidth:20,height:20,padding:"0 5px",borderRadius:999,boxSizing:"border-box",
                                display:"inline-flex",alignItems:"center",justifyContent:"center",
                                fontFamily:K.fontBody,fontSize:13,fontVariantNumeric:"tabular-nums",
                                fontWeight:isToday||isSel?700:500,
                                background:isToday?"#F2D9C8":"transparent",
                                color:isSel?K.sageText:isToday?K.gold:K.textBody}}>{cell.d}</span>
                            </div>
                            <div className="kh-calchips" style={{flexDirection:"column",gap:3}}>
                              {shownEvs.map(ev=>{
                                const vc = anaGp(ev.venue);
                                return(
                                  <div key={ev.id} title={`${ev.guest||""} · ${ev.time||""}`}
                                    style={{display:"flex",flexDirection:"column",alignItems:"flex-start",width:"100%",
                                      padding:"3px 6px",borderRadius:7,background:vc.c+"1A",minWidth:0,boxSizing:"border-box"}}>
                                    <span style={{display:"flex",alignItems:"center",gap:5,width:"100%",minWidth:0,
                                      fontFamily:K.fontBody,fontSize:11,fontWeight:700,color:K.hdrTitle}}>
                                      <span style={{width:6,height:6,borderRadius:"50%",background:vc.c,flexShrink:0}}/>
                                      <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest||T2("Function")}</span>
                                    </span>
                                  </div>
                                );
                              })}
                              {evs2.length>shownEvs.length&&(
                                <span style={{fontFamily:K.fontBody,fontSize:11,fontWeight:700,color:K.hdrMeta,paddingLeft:6}}>
                                  +{evs2.length-shownEvs.length} {T2("more")}
                                </span>
                              )}
                            </div>
                            <div className="kh-caldots" style={{alignItems:"center",gap:3,height:7}}>
                              {dotEvs.map(ev=>{
                                const vc = anaGp(ev.venue);
                                return <span key={ev.id} title={ev.guest||""} style={{width:5,height:5,borderRadius:"50%",background:vc.c,flexShrink:0,display:"block"}}/>;
                              })}
                              {dotMore>0 && (<span style={{fontFamily:K.fontBody,fontSize:8.5,fontWeight:700,color:K.hdrMeta,lineHeight:1}}>+{dotMore}</span>)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            </div>{/* end left column */}

            {/* ── Selected date: summary, then the functions on it ── */}
            {planSelDate && (()=>{
              // Split rather than new Date(planSelDate): the string form parses
              // as UTC midnight, and every date in this app is a local calendar
              // day. Same reason localDateStr exists.
              const dp = String(planSelDate).split("-");
              const dObj = new Date(+dp[0], (+dp[1])-1, +dp[2]);
              const WD = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
              const MO_L = ["January","February","March","April","May","June","July","August","September","October","November","December"];
              // Range picking happens on the calendar grid itself (click a
              // start day, then an end day).
              const tp = isRange ? String(effRangeEnd).split("-") : null;
              const toObj = tp ? new Date(+tp[0], (+tp[1])-1, +tp[2]) : null;
              const nEv = dateEvs.length;
              const dateCard = (
                <div className="kh-pldate" style={{padding:"18px 22px",borderRadius:18,backgroundColor:K.cardWarm,
                  border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard}}>
                  <div style={{fontFamily:K.fontBody,fontSize:13,fontWeight:600,color:K.hdrMeta}}>{T2(WD[dObj.getDay()])}</div>
                  <div className="kh-pldate-t" style={{...type.sectionHead,fontSize:isRange?21:25,color:K.hdrTitle,marginTop:3}}>
                    {isRange
                      ? `${dObj.getDate()} ${T2(MO_L[dObj.getMonth()])} – ${toObj.getDate()} ${T2(MO_L[toObj.getMonth()])} ${toObj.getFullYear()}`
                      : `${dObj.getDate()} ${T2(MO_L[dObj.getMonth()])} ${dObj.getFullYear()}`}
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:8,marginTop:9,color:K.hdrMeta}}>
                    <Icon name="calendar" size={15} strokeWidth={1.9}/>
                    <span style={{fontFamily:K.fontBody,fontSize:13}}>
                      {nEv} {nEv===1?T2("function scheduled"):T2("functions scheduled")}
                    </span>
                  </div>
                  {/* Covers every function on this date (or range), grouped
                      by SOP section and then by function — independent of
                      whichever single-function/combined selection is active
                      below, so clicking it never changes what's shown there. */}
                  {nEv>0 && (
                    <div className="kh-pldate-act" style={{marginTop:14,paddingTop:14,borderTop:`1px dashed ${K.cardWarmLine}`,
                      display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                      <button onClick={()=>setShowDaySheet(true)} className="kh-rip" onPointerDown={ripple}
                        style={{display:"inline-flex",alignItems:"center",gap:8,padding:"9px 16px",borderRadius:999,
                          background:K.brand,color:"#FFFFFF",border:"none",cursor:"pointer",
                          fontFamily:K.fontBody,fontSize:12.5,fontWeight:700,whiteSpace:"nowrap"}}>
                        <Icon name="fileText" size={14} strokeWidth={2}/>{T2("Download Day Sheet")}
                      </button>
                      <button onClick={()=>setShowManpowerPlan(true)} className="kh-rip" onPointerDown={ripple}
                        style={{display:"inline-flex",alignItems:"center",gap:8,padding:"9px 16px",borderRadius:999,
                          background:"#FFFFFF",color:K.brand,border:`1px solid ${K.brandBorder||K.brand}`,cursor:"pointer",
                          fontFamily:K.fontBody,fontSize:12.5,fontWeight:700,whiteSpace:"nowrap"}}>
                        <Icon name="users" size={14} strokeWidth={2}/>{T2("Manpower Plan")}
                      </button>
                      <span style={{fontFamily:K.fontBody,fontSize:11,color:K.textFaint}}>
                        {T2("Every function's menu, combined & grouped by section")}
                      </span>
                    </div>
                  )}
                  {isRange && (
                    <div className="kh-pldate-range" style={{marginTop:12,paddingTop:12,borderTop:`1px solid ${K.cardWarmLine}`}}>
                      <button onClick={()=>{setPlanRangeEnd(null);setPlanEvId(makeCombinedId(planSelDate));}}
                        className="kh-pldate-reset"
                        style={{padding:"5px 10px",borderRadius:8,border:`1px solid ${K.cardWarmLine}`,background:"transparent",
                          color:K.hdrMeta,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,cursor:"pointer"}}>
                        {isPhone&&<Icon name="undo" size={14} strokeWidth={2}/>}{T2("Reset to 1 day")}
                      </button>
                    </div>
                  )}
                </div>
              );
              if(nEv===0) return(
                <div className="kh-an-rail" style={{minWidth:0,display:"flex",flexDirection:"column",gap:14}}>
                  {dateCard}
                  <div style={{padding:"18px 20px",borderRadius:18,border:`1px dashed ${K.cardWarmLine}`,
                    background:"rgba(251,250,245,.72)",textAlign:"center",
                    fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta}}>
                    {T2("Nothing booked on this day. Pick another date to start planning.")}
                  </div>
                </div>
              );
              const combinedPax = dateEvs.reduce((s,e)=>s+(+e.pax||0),0);
              const combinedDishCount = new Set(dateEvs.flatMap(e=>menuArr(e))).size;
              const isCombinedSel = planEvId===makeCombinedId(planSelDate, effRangeEnd);
              return(
                <div className="kh-an-rail" style={{minWidth:0,display:"flex",flexDirection:"column",gap:14}}>
                  {dateCard}
                  <div style={{display:"flex",flexDirection:"column",gap:10}}>
                    {/* Combined is the default way to plan a day, so it is the
                        solid brand card at the top of the list rather than
                        another option among the functions under it. */}
                    {dateEvs.length>1 && (
                      <button onClick={()=>setPlanEvId(isCombinedSel?null:makeCombinedId(planSelDate, effRangeEnd))}
                        className="kh-rip kh-plcomb" onPointerDown={ripple}
                        style={{display:"block",width:"100%",padding:"16px 20px",borderRadius:16,cursor:"pointer",textAlign:"left",
                          background:K.brand,color:"#FFFFFF",boxShadow:K.shadowCard,
                          border:`2px solid ${isCombinedSel?K.gold:"transparent"}`}}>
                        <div style={{display:"flex",alignItems:"center",gap:10}}>
                          <Icon name="layers" size={18} strokeWidth={1.9}/>
                          <span style={{fontFamily:K.fontBody,fontSize:14.5,fontWeight:700}}>{T2("Combined — all functions")}</span>
                        </div>
                        <div className="kh-plcomb-stats" style={{display:"flex",gap:20,flexWrap:"wrap",marginTop:13}}>
                          {[{n:dateEvs.length,l:nEv===1?T2("function"):T2("functions"),i:"utensils"},
                            {n:combinedPax.toLocaleString(),l:T2("pax"),i:"users"},
                            {n:combinedDishCount,l:T2("dishes"),i:"plate"}].map(s=>(
                            <div key={s.l} style={{display:"flex",alignItems:"center",gap:8}}>
                              <span style={{color:K.hdrBadgeIcon,display:"flex",flexShrink:0}}><Icon name={s.i} size={16} strokeWidth={1.9}/></span>
                              <div>
                                <div style={{fontFamily:K.fontBody,fontSize:18,fontWeight:700,lineHeight:1.1,fontVariantNumeric:"tabular-nums"}}>{s.n}</div>
                                <div style={{fontFamily:K.fontBody,fontSize:11,opacity:.78,marginTop:1}}>{s.l}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                        {/* The one line that explains what "combined" actually
                            does to the numbers. It used to sit in the page
                            header; it belongs on the control it describes. */}
                        <div className="kh-plcomb-d" style={{fontFamily:K.fontBody,fontSize:11.5,opacity:.8,marginTop:13,lineHeight:1.45}}>
                          {T2("Plan the whole day's output together, split by pax when saved")}
                        </div>
                      </button>
                    )}
                    {/* Plain column on laptop (same gap as the parent); on a phone
                        (.kh-plfnlist, theme.js) one list panel with hairline rows. */}
                    <div className="kh-plfnlist" style={{display:"flex",flexDirection:"column",gap:10}}>
                    {dateEvs.map(ev=>{
                      const isSel = planEvId===ev.id;
                      const vc = anaGp(ev.venue);
                      const mc = menuArr(ev).length;
                      return(
                        <button key={ev.id} onClick={()=>{
                            // Phone: tap selects (as before) and opens the function in a
                            // sheet; unselect lives in the sheet. Laptop: unchanged toggle.
                            if(isPhone){ if(!isSel) setPlanEvId(ev.id); setPlanFnAll(false); setPlanFnSheet(ev.id); return; }
                            setPlanEvId(isSel?null:ev.id);
                          }}
                          className={"kh-fncard kh-rip kh-plfn"+(isSel?" is-sel":"")} onPointerDown={ripple}
                          style={{display:"flex",alignItems:"center",gap:12,width:"100%",padding:"14px 16px 14px 0",
                            borderRadius:14,cursor:"pointer",textAlign:"left",overflow:"hidden",
                            background:isSel?K.sageSel:"#FFFFFF",color:K.textBody,
                            border:`1px solid ${isSel?K.sageBorder:K.cardWarmLine}`}}>
                          {/* The venue's colour as a spine down the left edge —
                              the same key the calendar dots use. */}
                          <span className="kh-plfn-sp" style={{width:5,alignSelf:"stretch",background:vc.c,flexShrink:0}}/>
                          <div className="kh-plfn-b" style={{minWidth:0,flex:1,paddingLeft:4}}>
                            <div className="kh-plfn-n" style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.hdrTitle,
                              overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest||T2("Function")}</div>
                            <div className="kh-plfn-m" style={{display:"flex",gap:14,flexWrap:"wrap",marginTop:6,
                              fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>
                              <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="clock" size={13} strokeWidth={1.9}/>{fmtTime(ev.time)||"—"}</span>
                              <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="users" size={13} strokeWidth={1.9}/>{ev.pax} {T2("pax")}</span>
                              <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="plate" size={13} strokeWidth={1.9}/>{mc} {T2("dishes")}</span>
                            </div>
                            <div className="kh-plfn-v" style={{display:"inline-flex",alignItems:"center",gap:5,marginTop:5,
                              fontFamily:K.fontBody,fontSize:11.5,color:K.textFaint}}>
                              <Icon name="building" size={12} strokeWidth={1.9}/>{ev.venue||"—"}
                            </div>
                          </div>
                          <span className="kh-plfn-c" style={{flexShrink:0,padding:"4px 10px",borderRadius:8,fontFamily:K.fontBody,
                            fontSize:10.5,fontWeight:700,letterSpacing:.4,background:vc.c+"1A",color:vc.c}}>{vc.code}</span>
                          <span className="kh-plfn-x" style={{flexShrink:0,color:K.textFaint,display:"flex"}}><Icon name="chevronR" size={15} strokeWidth={2.1}/></span>
                        </button>
                      );
                    })}
                    </div>
                    {isPhone && planFnSheet && planEvId===planFnSheet && (()=>{
                      const ev = dateEvs.find(e=>e.id===planFnSheet);
                      if(!ev) return null;
                      const vc = anaGp(ev.venue);
                      const evDishes = menuArr(ev);
                      const shown = planFnAll ? evDishes : evDishes.slice(0,12);
                      const closeSheet = ()=>setPlanFnSheet(null);
                      const secHead = (t)=>(<div style={{fontFamily:K.fontBody,fontSize:11,fontWeight:700,letterSpacing:.6,
                        textTransform:"uppercase",color:K.hdrMeta,margin:"0 0 9px"}}>{t}</div>);
                      return(
                        <KSheet phone onClose={closeSheet} closeLabel={T2("Close")}
                          media={<span style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                            background:vc.c+"1A",color:vc.c}}><Icon name="utensils" size={21} strokeWidth={1.9}/></span>}
                          title={ev.guest||T2("Function")}
                          sub={fmtDate(ev.date)}
                          right={<span style={{padding:"3px 9px",borderRadius:7,fontFamily:K.fontBody,fontSize:10.5,fontWeight:700,
                            letterSpacing:.4,background:vc.c+"1A",color:vc.c}}>{vc.code}</span>}>
                          <div className="kh-plfm" style={{padding:"14px 16px 0",display:"flex",flexDirection:"column",gap:18,fontFamily:K.fontBody}}>
                            {/* The three facts a chef plans from, as numbers first. */}
                            <div style={{display:"grid",gridTemplateColumns:"repeat(3, minmax(0,1fr))",gap:8}}>
                              {[{i:"clock",n:fmtTime(ev.time)||"—",l:T2("Time")},
                                {i:"users",n:(+ev.pax||0).toLocaleString(),l:T2("pax")},
                                {i:"plate",n:evDishes.length,l:T2("dishes")}].map(f=>(
                                <div key={f.i} style={{minWidth:0,padding:"11px 12px",borderRadius:14,background:K.cardWarm,
                                  border:`1px solid ${K.cardWarmLine}`}}>
                                  <span style={{color:K.textFaint,display:"flex"}}><Icon name={f.i} size={15} strokeWidth={1.9}/></span>
                                  <div style={{fontSize:19,fontWeight:700,color:K.hdrTitle,lineHeight:1.1,marginTop:7,
                                    fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{f.n}</div>
                                  <div style={{fontSize:11.5,color:K.hdrMeta,marginTop:2}}>{f.l}</div>
                                </div>
                              ))}
                            </div>
                            <div style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",borderRadius:14,
                              background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,borderLeft:`4px solid ${vc.c}`}}>
                              <span style={{color:vc.c,display:"flex",flexShrink:0}}><Icon name="building" size={16} strokeWidth={1.9}/></span>
                              <div style={{minWidth:0}}>
                                <div style={{fontSize:11,color:K.hdrMeta}}>{T2("Venue")}</div>
                                <div style={{fontSize:13.5,fontWeight:600,color:K.hdrTitle,overflowWrap:"anywhere"}}>{ev.venue||"—"}</div>
                              </div>
                            </div>
                            {/* Same four counts as the summary card under the list. */}
                            <div>
                              {secHead(T2("Planning status"))}
                              <div style={{display:"grid",gridTemplateColumns:"repeat(2, minmax(0,1fr))",gap:8}}>
                                {[{n:stats.auto,l:T2("auto-planned"),t:"ok",i:"check"},
                                  {n:stats.override,l:T2("overrides"),t:"brand",i:"sliders"},
                                  {n:stats.fromStore,l:T2("from store"),t:"idle",i:"box"},
                                  {n:stats.unmapped,l:T2("unmapped"),t:"danger",i:"alert"}].map(st=>{
                                  const tn = st.n>0 ? tone(st.t) : tone("idle");
                                  return(
                                    <div key={st.l} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",minWidth:0,
                                      borderRadius:13,background:st.n>0?tn.bg:"#FFFFFF",border:`1px solid ${st.n>0?tn.border:K.cardWarmLine}`}}>
                                      <span style={{color:st.n>0?tn.fg:K.textFaint,display:"flex",flexShrink:0}}><Icon name={st.i} size={16} strokeWidth={1.9}/></span>
                                      <div style={{minWidth:0}}>
                                        <div style={{fontSize:18,fontWeight:700,lineHeight:1.1,fontVariantNumeric:"tabular-nums",
                                          color:st.n>0?tn.fg:K.textFaint}}>{planLoading?"…":st.n}</div>
                                        <div style={{fontSize:11,color:K.hdrMeta,marginTop:1}}>{st.l}</div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                            <div>
                              {secHead(T2("Menu")+" · "+evDishes.length)}
                              {evDishes.length===0
                                ? <div style={{fontSize:12.5,color:K.textFaint}}>{T2("No dishes on this menu yet.")}</div>
                                : <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                                    {shown.map(d=>(
                                      <span key={d} style={{maxWidth:"100%",padding:"5px 10px",borderRadius:999,fontSize:12,color:K.textBody,
                                        background:K.surfaceAlt,border:`1px solid ${K.lineSoft}`,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{dishLabel(d, lang)}</span>
                                    ))}
                                    {evDishes.length>12 && (
                                      <button type="button" onClick={()=>setPlanFnAll(v=>!v)}
                                        style={{padding:"5px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:12,fontWeight:700,cursor:"pointer",
                                          background:K.sageBg,color:K.brand,border:`1px solid ${K.sageBorder}`}}>
                                        {planFnAll ? T2("Show less") : "+"+(evDishes.length-12)+" "+T2("more")}
                                      </button>
                                    )}
                                  </div>}
                            </div>
                            {/* Actions stay in reach at the bottom of the sheet. */}
                            <div style={{position:"sticky",bottom:0,margin:"0 -16px",padding:"12px 16px 14px",background:K.surface,
                              borderTop:`1px solid ${K.lineSoft}`,display:"grid",gridTemplateColumns:"repeat(2, minmax(0,1fr))",gap:8}}>
                              <button type="button" className="kh-rip" onPointerDown={ripple}
                                onClick={()=>{ closeSheet(); requestAnimationFrame(()=>{ const el=document.querySelector(".kh-an-below"); if(el) el.scrollIntoView({behavior:"smooth",block:"start"}); }); }}
                                style={{gridColumn:"1 / -1",minHeight:48,display:"flex",alignItems:"center",justifyContent:"center",gap:8,
                                  borderRadius:14,background:K.brand,color:"#FFFFFF",border:"none",cursor:"pointer",
                                  fontFamily:K.fontBody,fontSize:14,fontWeight:700}}>
                                {T2("Plan this function")}<Icon name="chevronR" size={15} strokeWidth={2.2}/>
                              </button>
                              <button type="button" className="kh-rip" onPointerDown={ripple}
                                onClick={()=>{ closeSheet(); setShowOrderingSheet(true); }}
                                style={{minHeight:44,display:"flex",alignItems:"center",justifyContent:"center",gap:7,borderRadius:13,
                                  background:"#FFFFFF",color:K.hdrTitle,border:`1px solid ${K.cardWarmLine}`,cursor:"pointer",
                                  fontFamily:K.fontBody,fontSize:13,fontWeight:600}}>
                                <Icon name="listCheck" size={15} strokeWidth={1.9}/>{T2("View breakdown")}
                              </button>
                              <button type="button" className="kh-rip" onPointerDown={ripple}
                                onClick={()=>{ closeSheet(); setPlanEvId(null); }}
                                style={{minHeight:44,display:"flex",alignItems:"center",justifyContent:"center",gap:7,borderRadius:13,
                                  background:"#FFFFFF",color:K.hdrMeta,border:`1px solid ${K.cardWarmLine}`,cursor:"pointer",
                                  fontFamily:K.fontBody,fontSize:13,fontWeight:600}}>
                                <Icon name="close" size={14} strokeWidth={2}/>{T2("Unselect")}
                              </button>
                            </div>
                          </div>
                        </KSheet>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}

            {/* Third cell of .kh-an-row: summary + yield sit under the calendar, same width, beside the rail (see theme.js). */}
            <div className="kh-an-below">
            {/* Selected event summary + grouped dish list */}
            {selEv && (()=>{
              return(
              <div>
                {/* ── What is being planned, and how ready it is ──
                    The four counts were chips reading "✨ 229 auto-planned".
                    As tiles the number leads and the label explains it, which
                    is the order you read them in: the thing that matters is
                    that 29 are unmapped, not the word "unmapped". */}
                <div className="kh-plsum" style={{padding:"16px 20px",borderRadius:18,backgroundColor:K.cardWarm,
                  border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,marginBottom:14,
                  display:"flex",alignItems:"center",gap:20,flexWrap:"wrap"}}>
                  <span style={{width:46,height:46,borderRadius:14,flexShrink:0,background:K.brand,
                    color:K.hdrBadgeIcon,display:"flex",alignItems:"center",justifyContent:"center"}}>
                    <Icon name={isCombinedMode?"layers":"utensils"} size={21} strokeWidth={1.8}/>
                  </span>
                  <div className="kh-plsum-txt" style={{flex:"1 1 230px",minWidth:200}}>
                    <div style={{...type.cardTitle,fontSize:17,color:K.hdrTitle}}>
                      {isCombinedMode
                        ? dateEvs.length+" "+T2("functions combined")
                        : (selEv.guest||T2("Function"))}
                    </div>
                    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginTop:4,
                      fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta}}>
                      <span>{fmtDate(selEv.date)}</span>
                      {!isCombinedMode && selEv.time && (<><span style={{color:K.textFaint}}>·</span><span>{fmtTime(selEv.time)}</span></>)}
                      <span style={{color:K.textFaint}}>·</span>
                      <span>{isCombinedMode
                        ? (new Set(dateEvs.map(e=>e.venue).filter(Boolean)).size>1 ? T2("Multiple venues") : (selEv.venue||"—"))
                        : (selEv.venue||"—")}</span>
                      <span style={{color:K.textFaint}}>·</span>
                      <span>{selEv.pax} {T2("pax")}</span>
                      <span style={{color:K.textFaint}}>·</span>
                      <span>{dishes.length} {T2("dishes")}</span>
                      {planLoading && <span style={{color:K.textFaint,fontStyle:"italic"}}>· {T2("Loading...")}</span>}
                    </div>
                  </div>
                  <div className="kh-plsum-stats" style={{display:"flex",gap:10,flexWrap:"wrap"}}>
                    {[{n:stats.auto,l:T2("auto-planned"),t:"ok",i:"check"},
                      {n:stats.override,l:T2("overrides"),t:"brand",i:"sliders"},
                      {n:stats.fromStore,l:T2("from store"),t:"idle",i:"box"},
                      {n:stats.unmapped,l:T2("unmapped"),t:"danger",i:"alert"}].map(s=>{
                      // A zero is not news. Painted in its tone it competes with
                      // the count that does need attention, so it goes grey.
                      const tn = s.n>0 ? tone(s.t) : tone("idle");
                      return(
                        <div key={s.l} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 14px",
                          borderRadius:13,background:s.n>0?tn.bg:"#FFFFFF",border:`1px solid ${s.n>0?tn.border:K.cardWarmLine}`}}>
                          <span style={{color:s.n>0?tn.fg:K.textFaint,display:"flex",flexShrink:0}}><Icon name={s.i} size={16} strokeWidth={1.9}/></span>
                          <div>
                            <div style={{fontFamily:K.fontBody,fontSize:18,fontWeight:700,lineHeight:1.1,
                              fontVariantNumeric:"tabular-nums",color:s.n>0?tn.fg:K.textFaint}}>{s.n}</div>
                            <div style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,marginTop:1,whiteSpace:"nowrap"}}>{s.l}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <button onClick={()=>setShowOrderingSheet(true)} className="kh-rip kh-plsum-btn" onPointerDown={ripple}
                    style={{display:"inline-flex",alignItems:"center",gap:8,padding:"11px 20px",borderRadius:999,
                      background:K.brand,color:"#FFFFFF",border:"none",cursor:"pointer",
                      fontFamily:K.fontBody,fontSize:13,fontWeight:600,whiteSpace:"nowrap"}}>
                    {T2("View breakdown")}<Icon name="chevronR" size={14} strokeWidth={2.2}/>
                  </button>
                </div>

                {/* Global yield adjustment slider (Phase 3: merged from Scaling tab; saves to events.yield_multiplier per event on Apply click) */}
                {dishes.length>0 && (()=>{
                  // Total = overrides + auto suggestions for every mapped dish (mirrors what ingredient calc uses)
                  const plannedKgTotal = dishes.reduce((s,d)=>{
                    const row = viewPlanRows[d];
                    const rawOverride = row?.target_yield_kg;
                    if(row!=null && rawOverride!=null) return s+Number(rawOverride);
                    const st = dishStatus(d);
                    if(!st.baseYield) return s;
                    const bp = st.recipe?.ingredients?.base_pax || 300;
                    return s + (selEv.pax/bp * st.baseYield);
                  },0);
                  const adjustedTotal = Math.round(plannedKgTotal * yieldAdjustPct/100 * 10)/10;
                  const fmtKg = v => (v>=0.01 ? v.toFixed(1).replace(/\.0$/,"") : "0");
                  const isDirty = yieldAdjustPct !== yieldSavedPct;
                  const onApplyYield = ()=>{
                    if(!planEvId || yieldSaving || !isDirty) return;
                    setYieldSaving(true);
                    const uiMult = yieldAdjustPct/100;
                    // Combined mode has no single event to write to — apply the
                    // same multiplier uniformly to every function on the day.
                    const targetIds = isCombinedMode ? dateEvs.map(e=>e.id) : [planEvId];
                    supabase.from('events').update({yield_multiplier: uiMult, yield_multiplier_auto: false}).in('id', targetIds).then(({error})=>{
                      setYieldSaving(false);
                      if(error){ console.error('[yield_multiplier save]', error); askAlert({ tone:"danger", icon:"alert", title:T2("Couldn't save the yield"), message:(T2?T2("Failed to save yield: "):"Failed to save yield: ")+error.message }); return; }
                      setYieldSavedPct(yieldAdjustPct);
                    });
                  };
                  return(
                  <div className="kh-plyield" style={{marginBottom:12,padding:"12px 18px",borderRadius:16,backgroundColor:K.cardWarm,
                    border:`1px solid ${isDirty?K.brandBorder:K.cardWarmLine}`,
                    boxShadow:isDirty?`${K.shadowCard}, 0 0 0 2px ${K.brandBg}`:K.shadowCard,
                    position:"sticky",top:0,zIndex:5,
                    opacity:canEditPlanning?1:0.65,pointerEvents:canEditPlanning?undefined:"none"}}>
                    <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:12,flexWrap:"wrap",marginBottom:8}}>
                      <div style={{display:"flex",alignItems:"flex-start",gap:10,minWidth:0}}>
                        <span style={{width:32,height:32,borderRadius:10,flexShrink:0,background:K.sageBg,
                          border:`1px solid ${K.sageBorder}`,color:K.brand,display:"flex",alignItems:"center",justifyContent:"center"}}>
                          <Icon name="sliders" size={16} strokeWidth={1.9}/>
                        </span>
                        <div style={{minWidth:0}}>
                          {/* A card title, not an all-caps eyebrow. This is the
                              loudest control on the screen and it was labelled
                              like a footnote. */}
                          <div style={{...type.cardTitle,fontSize:14.5,color:K.hdrTitle}}>{T2("Yield Adjustment")}</div>
                          <div style={{...type.body,fontSize:11.5,color:K.hdrMeta,marginTop:1}}>{canEditPlanning?T2("Scales every dish (auto + override). Overrides stay pinned at their custom values."):T2("View only — ask an Admin or Head Chef to change this.")}</div>
                        </div>
                      </div>
                      <div style={{display:"flex",alignItems:"center",gap:16}}>
                        <div style={{display:"flex",alignItems:"baseline",gap:3}}>
                          {/* Body face, not Cormorant: its "1" is a serifed I
                              and its "0" a narrow O, so "100" read as "IOO". */}
                          <div style={{fontFamily:K.fontBody,fontSize:24,fontWeight:700,color:K.hdrTitle,lineHeight:1,
                            letterSpacing:"-1px",fontVariantNumeric:"tabular-nums"}}>{yieldAdjustPct}</div>
                          <div style={{fontFamily:K.fontBody,fontSize:12,fontWeight:600,color:K.hdrMeta}}>%</div>
                        </div>
                      </div>
                    </div>
                    <div className="kh-plyield-pills" style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:10}}>
                      {[90,100,110,120,130,150].map(p=>{
                        const on = yieldAdjustPct===p;
                        return(
                          <button key={p} onClick={()=>setYieldAdjustPct(p)} className={on?undefined:"kh-calnav"}
                            style={{padding:"5px 13px",borderRadius:999,fontFamily:K.fontBody,fontSize:12,
                              fontWeight:on?700:600,cursor:"pointer",
                              background:on?K.brand:"#FFFFFF",color:on?"#FFFFFF":K.textBody,
                              border:`1px solid ${on?K.brand:K.cardWarmLine}`}}>
                            {p}%
                          </button>
                        );
                      })}
                      <input type="number" value={yieldAdjustPct} onChange={e=>setYieldAdjustPct(Math.max(10,Math.min(300,+e.target.value||100)))} min={10} max={300}
                        className="kh-planinput"
                        style={{width:64,padding:"5px 8px",borderRadius:999,border:`1px solid ${K.cardWarmLine}`,
                          fontFamily:K.fontBody,fontSize:12.5,fontWeight:700,color:K.hdrTitle,background:"#FFFFFF",
                          textAlign:"center",fontVariantNumeric:"tabular-nums"}}/>
                      <button onClick={()=>setYieldAdjustPct(100)} className="kh-calnav"
                        style={{display:"inline-flex",alignItems:"center",gap:5,padding:"5px 12px",borderRadius:999,
                          fontFamily:K.fontBody,fontSize:12.5,fontWeight:600,cursor:"pointer",background:"#FFFFFF",
                          color:K.hdrMeta,border:`1px solid ${K.cardWarmLine}`}}>
                        <Icon name="undo" size={14} strokeWidth={1.9}/>{T2("Reset")}
                      </button>
                    </div>
                    <input type="range" min={50} max={200} step={5} value={Math.min(200,Math.max(50,yieldAdjustPct))}
                      onChange={e=>setYieldAdjustPct(+e.target.value)}
                      className="kh-yieldrange"
                      style={{width:"100%",accentColor:K.brand,cursor:"pointer",display:"block"}}/>
                    <div style={{position:"relative",height:14,marginTop:2}}>
                      {[50,100,150,200].map(v=>{
                        const pos=(v-50)/150*100;
                        return (
                          <span key={v} style={{position:"absolute",left:`${pos}%`,
                            transform:pos===0?"none":pos===100?"translateX(-100%)":"translateX(-50%)",
                            fontFamily:K.fontBody,fontSize:11,fontVariantNumeric:"tabular-nums",
                            color:v===100?K.brand:K.textFaint,fontWeight:v===100?700:500,whiteSpace:"nowrap"}}>{v}%</span>
                        );
                      })}
                    </div>
                    {plannedKgTotal>0 && (
                      <div style={{marginTop:8,padding:"7px 12px",borderRadius:10,background:"#FFFFFF",
                        border:`1px solid ${K.cardWarmLine}`,fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta,
                        display:"flex",alignItems:"center",gap:9,flexWrap:"wrap"}}>
                        <span>{T2("Total planned:")}</span>
                        <b style={{color:K.hdrTitle,fontSize:14,fontVariantNumeric:"tabular-nums"}}>{fmtKg(plannedKgTotal)} kg</b>
                        {yieldAdjustPct!==100 && (<>
                          <Icon name="chevronR" size={13} strokeWidth={2.1}/>
                          <b style={{color:K.brand,fontSize:14,fontVariantNumeric:"tabular-nums"}}>{fmtKg(adjustedTotal)} kg</b>
                          <span style={{color:K.textFaint}}>({yieldAdjustPct}%)</span>
                        </>)}
                      </div>
                    )}
                    {/* Per-dish override bulk actions — used to be their own
                        full-width card/row below this one. Folded in here
                        since both cards are "adjust the planned yield," just
                        at different granularity (whole-event % vs. per-dish). */}
                    {dishes.length>0 && canEditPlanning && (
                      <div className="kh-plyield-bulk" style={{marginTop:10,paddingTop:10,borderTop:`1px solid ${K.cardWarmLine}`,
                        display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                        <button onClick={async()=>{
                          const targets = dishes.filter(d=>{const st=dishStatus(d);return st.baseYield && !isRealOverride(d);});
                          if(targets.length===0){ await askAlert({ icon:"check", title:T2("Nothing to accept"), message:T2("Nothing to accept — all mapped dishes are already pinned.") }); return; }
                          if(!(await askConfirm({ tone:"brand", icon:"check", title:T2("Accept all suggestions?"), message:T2("Lock in auto values as explicit overrides for ")+targets.length+T2(" dish(es)?"), confirmLabel:T2("Accept all"), confirmIcon:"check" }))) return;
                          for(const d of targets){
                            const st = dishStatus(d);
                            const bp = st.recipe?.ingredients?.base_pax || 300;
                            const suggested = Math.round(daySuggested(d, selEv.pax/bp * st.baseYield) * 10)/10;
                            await saveYield(d, suggested, {...ctx, recipe:st.recipe});
                          }
                        }} className="kh-rip" onPointerDown={ripple}
                        style={{display:"inline-flex",alignItems:"center",gap:6,padding:"6px 13px",borderRadius:999,
                          fontFamily:K.fontBody,fontSize:12,fontWeight:600,cursor:"pointer",
                          background:K.brand,color:"#FFFFFF",border:"none"}}>
                        <Icon name="check" size={13} strokeWidth={2.2}/>{T2("Accept all suggestions")}</button>
                        <button onClick={async()=>{
                          const targets = dishes.filter(d=>isRealOverride(d));
                          if(targets.length===0){ await askAlert({ icon:"undo", title:T2("Nothing to clear"), message:T2("No overrides to clear.") }); return; }
                          if(!(await askConfirm({ tone:"danger", icon:"undo", title:T2("Clear overrides?"), message:T2("Clear all ")+targets.length+T2(" pinned override(s)? Dishes revert to auto values."), confirmLabel:T2("Clear overrides"), confirmIcon:"undo" }))) return;
                          for(const d of targets){
                            const st = dishStatus(d);
                            await saveYield(d, "", {...ctx, recipe:st.recipe});
                          }
                        }} className="kh-calnav"
                        style={{display:"inline-flex",alignItems:"center",gap:6,padding:"6px 13px",borderRadius:999,
                          fontFamily:K.fontBody,fontSize:12,fontWeight:600,cursor:"pointer",
                          background:"#FFFFFF",color:K.textBody,border:`1px solid ${K.cardWarmLine}`}}>
                        <Icon name="undo" size={13} strokeWidth={1.9}/>{T2("Clear overrides")}</button>
                        <span style={{marginLeft:"auto",fontFamily:K.fontBody,fontSize:11,color:K.textFaint}}>{T2("Auto-saves on blur")}</span>
                      </div>
                    )}
                    <div className="kh-plyield-foot" style={{marginTop:8,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
                      <div style={{fontFamily:K.fontBody,fontSize:11.5,color:isDirty?K.brandText:K.textFaint,
                        fontWeight:isDirty?600:400,flex:"1 1 220px"}}>
                        {isDirty
                          ? T2("Unsaved — click Apply to scale ingredients for this event.")
                          : T2("Saved. Applies to Event Day and Prep Day ingredient calculations.")}
                      </div>
                      <button onClick={onApplyYield} disabled={!isDirty||yieldSaving}
                        className={(!isDirty||yieldSaving)?undefined:"kh-rip"} onPointerDown={ripple}
                        style={{display:"inline-flex",alignItems:"center",gap:6,padding:"7px 16px",borderRadius:999,
                          fontFamily:K.fontBody,fontSize:13,fontWeight:600,
                          cursor:(!isDirty||yieldSaving)?"not-allowed":"pointer",
                          background:(!isDirty||yieldSaving)?"#F0EEE7":K.brand,
                          color:(!isDirty||yieldSaving)?K.textFaint:"#FFFFFF",
                          border:`1px solid ${(!isDirty||yieldSaving)?K.cardWarmLine:K.brand}`,whiteSpace:"nowrap"}}>
                        <Icon name="check" size={15} strokeWidth={2.2}/>
                        {yieldSaving ? T2("Saving…") : (isDirty ? T2("Apply yield") : T2("Applied"))}
                      </button>
                    </div>
                  </div>);
                })()}

                {/* Section-wise ingredient ordering sheet — one spot to see per-section (cuisine) ingredient quantities for this event, with a live yield slider */}
                {showOrderingSheet && (()=>{
                  const mult = yieldAdjustPct/100;
                  // Merge rows by name + unit FAMILY (not the exact unit string) so
                  // "Amchur Powder" ordered in both gm and kg for different
                  // stations lands on one line instead of two. Accumulated in a
                  // base unit (grams / ml) then re-expressed as kg/L — or gm/ml
                  // when the merged total is under 1 of the big unit, so a 250g
                  // item doesn't print as "0.25 kg". Units outside these two
                  // families (Packets, Bot, pcs, tin, bunch, dozen...) have no
                  // sensible common unit to convert into, so they just merge
                  // within their own exact unit, same as before.
                  // Normalized to lowercase before lookup — hand-entered recipes mix
                  // "ml"/"ML"/"gm"/"GMS"/"gms" for the same unit, and an exact-case
                  // lookup here (same bug as the Collect-from-store aggregators —
                  // see unitFamily/unitToBase in utils/helpers.js) silently split one
                  // ingredient into two or three separate ordering-sheet rows.
                  // Kept as its own local table (not the shared helper) since this
                  // sheet also merges tsp/tbsp into the volume family, which the
                  // shared helper deliberately doesn't recognize.
                  const WEIGHT_TO_G = { kg: 1000, kgs: 1000, kilo: 1000, kilos: 1000, gm: 1, gms: 1, g: 1, gram: 1, grams: 1 };
                  const VOL_TO_ML = { l: 1000, lt: 1000, ltr: 1000, litre: 1000, liter: 1000, ml: 1, mls: 1, tsp: 5, tbsp: 15 };
                  const osNormU = u => String(u||'').toLowerCase().trim();
                  const osUnitFamily = u => { var n=osNormU(u); return WEIGHT_TO_G[n]!=null ? 'weight' : (VOL_TO_ML[n]!=null ? 'volume' : n); };
                  const osToBaseQty = (q,u) => { var n=osNormU(u); return WEIGHT_TO_G[n]!=null ? q*WEIGHT_TO_G[n] : (VOL_TO_ML[n]!=null ? q*VOL_TO_ML[n] : q); };
                  // Ordering-sheet-only column shaping — doesn't touch the shared
                  // orderedGroups the yield-override cards above use. APC is
                  // dropped entirely (not orderable in bulk here); Beverages is
                  // the Bev team's own ordering sheet, not Kitchen's; Salads
                  // folds into Continental; each base gravy's demand (lumped
                  // under one synthetic "Base Gravies" group everywhere else) is
                  // routed to the gravy recipe's OWN SOP category instead, so an
                  // Indian gravy lands under Main Course and a Chinese one under
                  // Chinese & Pan Asian.
                  const OS_EXCLUDE_CATS = new Set(['apc', 'beverages']);
                  const OS_MERGE_CATS = { salads: 'continental' };
                  function osColIdFor(g, it) {
                    var catId = g.cat.id === '__bg__' ? (getCatIdForDish(it.dish) || '__bg__') : g.cat.id;
                    return OS_MERGE_CATS[catId] || catId;
                  }
                  const ingrMap = {}; // key: "name|unitFamily" -> {n,fam,bySection:{colId:baseQty},total:baseQty,dishes:Set}
                  const osColMeta = {}; // colId -> {id,name,icon}
                  // Per-dish current yield, captured alongside the same ingredient
                  // math above — lets editing a quantity cell below work backward
                  // to scale down the contributing dish's own output yield by the
                  // same ratio (see applyOrderingSheetQtyEdit), instead of the edit
                  // being a display-only override with no effect on Planning.
                  const dishYieldInfo = {}; // dish -> {rowCtx, useSections, mult, effKg} | {rowCtx, useSections:true, mult, sections:[{name,yieldKg,effKgSec}]}
                  orderedGroups.forEach(g=>{
                    g.items.forEach(it=>{
                      const st = it.st;
                      if(!st.recipe?.ingredients?.items?.length) return;
                      const basePax = st.recipe.ingredients.base_pax || 300;
                      const recSections = (st.recipe.ingredients.items||[]).filter(x=>x.isSection && x.yield?.kg>0);
                      const useSections = recSections.length>0;
                      let ingrList = null;
                      if(useSections){
                        const secFactors = {};
                        const sectionEffList = [];
                        let sectionsTotalKg = 0;
                        recSections.forEach(sec=>{
                          const secAutoRaw = Math.round(daySectionAutoKg(it.dish,basePax,sec.yield.kg)*10)/10;
                          const secAutoScaled = Math.round(secAutoRaw*mult*10)/10;
                          const savedVal = isCombinedMode ? null : viewPlanRows[it.dish]?.section_yields?.[sec.name];
                          const isSecOverride = savedVal!=null && savedVal!=="";
                          const effKgSec = isSecOverride ? Number(savedVal) : secAutoScaled;
                          sectionsTotalKg += (effKgSec||0);
                          secFactors[sec.name] = sec.yield.kg>0 ? (effKgSec/sec.yield.kg) : 0;
                          sectionEffList.push({name:sec.name, yieldKg:sec.yield.kg, effKgSec, isOverride:isSecOverride});
                        });
                        ingrList = getIngrForYield(it.dish, Math.round(sectionsTotalKg*10)/10, secFactors);
                        if(ingrList && !dishYieldInfo[it.dish]) dishYieldInfo[it.dish] = {rowCtx:{...ctx,recipe:st.recipe}, useSections:true, mult, sections:sectionEffList};
                      } else {
                        const suggestedRaw = st.baseYield ? daySuggested(it.dish, selEv.pax/basePax*st.baseYield) : null;
                        const isOverride = isRealOverride(it.dish);
                        const overrideKgRaw = isOverride ? viewPlanRows[it.dish]?.target_yield_kg : null;
                        const effKg = isOverride
                          ? (overrideKgRaw!=null ? Math.round(overrideKgRaw*mult*10)/10 : null)
                          : (suggestedRaw!=null ? Math.round(suggestedRaw*mult*10)/10 : null);
                        if(effKg!=null){
                          ingrList = getIngrForYield(it.dish, effKg);
                          if(!dishYieldInfo[it.dish]) dishYieldInfo[it.dish] = {rowCtx:{...ctx,recipe:st.recipe}, useSections:false, mult, effKg, isOverride};
                        }
                      }
                      const colId = osColIdFor(g, it);
                      if(OS_EXCLUDE_CATS.has(colId)) return;
                      if(!osColMeta[colId]){
                        const realCat = (RECIPE_DB.cats||[]).find(c=>c.id===colId);
                        osColMeta[colId] = realCat ? {id:colId,name:realCat.name,icon:realCat.icon} : {id:colId,name:g.cat.name,icon:g.cat.icon};
                      }
                      (ingrList||[]).forEach(ing=>{
                        if(ing._isSection || !ing.q) return;
                        const fam = osUnitFamily(ing.u);
                        // Name normalized the same way the other aggregators key their
                        // buckets — otherwise "Milk" vs "milk" from two different
                        // recipes would split the same way the unit casing did.
                        const key = (ing.n||"").toLowerCase().trim()+"|"+fam;
                        if(!ingrMap[key]) ingrMap[key] = {n:ing.n, fam, bySection:{}, total:0, dishes:new Set(), dishesBySection:{}};
                        const baseQty = osToBaseQty(ing.q, ing.u);
                        ingrMap[key].bySection[colId] = (ingrMap[key].bySection[colId]||0) + baseQty;
                        ingrMap[key].total += baseQty;
                        ingrMap[key].dishes.add(it.dish);
                        if(!ingrMap[key].dishesBySection[colId]) ingrMap[key].dishesBySection[colId] = new Set();
                        ingrMap[key].dishesBySection[colId].add(it.dish);
                      });
                    });
                  });
                  const osGroups = RECIPE_DB.cats.filter(c=>osColMeta[c.id]).map(c=>osColMeta[c.id]);
                  // Bg-only fallback categories (couldn't resolve to a real RECIPE_DB
                  // cat) wouldn't match any RECIPE_DB.cats id above — tack them on
                  // at the end so their ingredients still get a column.
                  Object.keys(osColMeta).forEach(id=>{ if(!osGroups.some(x=>x.id===id)) osGroups.push(osColMeta[id]); });
                  const rows = Object.values(ingrMap).map(r=>{
                    let unit = r.fam, div = 1;
                    if(r.fam==='weight'){ unit = r.total>=1000 ? 'kg' : 'gm'; div = r.total>=1000 ? 1000 : 1; }
                    else if(r.fam==='volume'){ unit = r.total>=1000 ? 'L' : 'ml'; div = r.total>=1000 ? 1000 : 1; }
                    const bySection = {};
                    Object.keys(r.bySection).forEach(k=>{ bySection[k] = r.bySection[k]/div; });
                    const usedIn = Array.from(r.dishes).sort((a,b)=>a.localeCompare(b));
                    const usedInBySection = {};
                    Object.keys(r.dishesBySection).forEach(k=>{ usedInBySection[k] = Array.from(r.dishesBySection[k]).sort((a,b)=>a.localeCompare(b)); });
                    return { n:r.n, u:unit, bySection, total:r.total/div, usedIn, usedInBySection };
                  }).sort((a,b)=>a.n.localeCompare(b.n));
                  // Editing a section's ingredient quantity works backward: the
                  // ratio of new/old quantity is applied uniformly to the output
                  // yield of every dish in that section using this ingredient, so
                  // (per the user's own example) 10kg Paneer split 5/5 across two
                  // Chinese dishes, edited down to 8kg, becomes 4/4 — each dish's
                  // WHOLE recipe scales down by the same 0.8 ratio, which is what
                  // naturally keeps the split proportional to each dish's own share.
                  async function applyOrderingSheetQtyEdit(row, colId, newDisplayedQty){
                    const oldQty = row.bySection[colId];
                    if(!oldQty || oldQty<=0 || !(newDisplayedQty>=0)) return;
                    const ratio = newDisplayedQty/oldQty;
                    const dishNames = (row.usedInBySection && row.usedInBySection[colId]) || [];
                    const skipped = [];
                    for(const dishName of dishNames){
                      const info = dishYieldInfo[dishName];
                      if(!info) continue;
                      if(info.useSections){
                        if(isCombinedMode){ skipped.push(dishName); continue; }
                        for(const sec of info.sections){
                          const newRaw = Math.round((sec.effKgSec*ratio/(info.mult||1))*100)/100;
                          await saveYield(dishName, newRaw, info.rowCtx, sec.name);
                        }
                      } else {
                        const newRaw = Math.round((info.effKg*ratio/(info.mult||1))*100)/100;
                        await saveYield(dishName, newRaw, info.rowCtx);
                      }
                    }
                    if(skipped.length) askAlert({ tone:"warn", icon:"alert", title:T2("Some dishes were skipped"), message:T2("Sectioned recipe — switch to its own function's tab to adjust: ")+skipped.join(", ") });
                  }
                  // Clears whatever target-yield override is pinned on every dish
                  // contributing to this section cell, reverting each back to its
                  // auto-computed yield — undoes applyOrderingSheetQtyEdit (or any
                  // other manual pin on these dishes) in one click. Confirms first:
                  // a pin is a deliberate chef decision and must only ever go away
                  // from an explicit action, never a silent side effect of this
                  // button — same safety bar as the bulk "Clear overrides" button
                  // elsewhere in Planning, which asks before clearing anything too.
                  async function resetOrderingSheetQty(row, colId){
                    const dishNames = (row.usedInBySection && row.usedInBySection[colId]) || [];
                    const pinnedNames = dishNames.filter(n=>{
                      const info = dishYieldInfo[n];
                      return info && (info.useSections ? info.sections.some(s=>s.isOverride) : info.isOverride);
                    });
                    if(pinnedNames.length>0 && !(await askConfirm({ tone:"danger", icon:"undo", title:T2("Reset to original?"), message:T2("This will also clear the pinned yield on: ")+pinnedNames.join(", ")+T2(". Continue?"), confirmLabel:T2("Reset"), confirmIcon:"undo" }))) return;
                    const skipped = [];
                    for(const dishName of dishNames){
                      const info = dishYieldInfo[dishName];
                      if(!info) continue;
                      if(info.useSections){
                        if(isCombinedMode){ skipped.push(dishName); continue; }
                        for(const sec of info.sections){
                          await saveYield(dishName, "", info.rowCtx, sec.name);
                        }
                      } else {
                        await saveYield(dishName, "", info.rowCtx);
                      }
                    }
                    if(skipped.length) askAlert({ tone:"warn", icon:"alert", title:T2("Some dishes were skipped"), message:T2("Sectioned recipe — switch to its own function's tab to reset: ")+skipped.join(", ") });
                  }
                  return(
                    <div className="kh-os" style={{position:"fixed",top:0,left:0,right:0,bottom:0,zIndex:9999,background:"rgba(0,0,0,.5)",display:"flex",alignItems:"center",justifyContent:"center",padding:16}} onClick={()=>{setShowOrderingSheet(false);}}>
                      <div className="kh-os-panel" style={{background:C.surface,borderRadius:16,width:"100%",maxWidth:960,maxHeight:"90vh",overflow:"hidden",display:"flex",flexDirection:"column",boxShadow:"0 8px 32px rgba(0,0,0,.2)"}} onClick={e=>e.stopPropagation()}>
                        <div className="kh-os-head" style={{padding:"16px 20px",borderBottom:`1px solid ${C.border}`}}>
                          <div style={{fontSize:15,fontWeight:700,color:C.text}}>📋 {T2("Ingredient Ordering Sheet")}</div>
                          <div style={{fontSize:12,color:C.muted,marginTop:2}}>{selEv.guest||T2("Function")} · {fmtDate(selEv.date)} · {selEv.pax} {T2("pax")}</div>
                        </div>
                        <div className="kh-os-yield" style={{padding:"12px 20px",borderBottom:`1px solid ${C.border}`,background:C.purpleBg,flexShrink:0,
                          opacity:canEditPlanning?1:0.65,pointerEvents:canEditPlanning?undefined:"none"}}>
                          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap",marginBottom:8}}>
                            <div className="kh-os-ylbl" style={{fontSize:11,fontWeight:700,color:C.purple,textTransform:"uppercase",letterSpacing:.5}}>⚖️ {T2("Live yield adjust")}</div>
                            <div className="kh-os-ynum" style={{display:"flex",alignItems:"baseline",gap:4}}>
                              <div style={{fontSize:20,fontWeight:800,color:C.purple,lineHeight:1}}>{yieldAdjustPct}</div>
                              <div style={{fontSize:12,fontWeight:700,color:C.purple}}>%</div>
                            </div>
                          </div>
                          <div className="kh-os-pills" style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:8}}>
                            {[90,100,110,120,130,150].map(p=>(
                              <button key={p} onClick={()=>setYieldAdjustPct(p)} className={"kh-os-pill"+(yieldAdjustPct===p?" is-on":"")}
                                style={{padding:"5px 10px",borderRadius:7,fontSize:11,fontWeight:yieldAdjustPct===p?800:500,cursor:"pointer",background:yieldAdjustPct===p?C.purple:"transparent",color:yieldAdjustPct===p?"#fff":C.purple,border:`1.5px solid ${C.purple}`}}>
                                {p}%
                              </button>
                            ))}
                          </div>
                          <input type="range" min={50} max={200} step={5} value={Math.min(200,Math.max(50,yieldAdjustPct))}
                            onChange={e=>setYieldAdjustPct(+e.target.value)}
                            className="kh-os-range" style={{width:"100%",accentColor:C.purple,height:6,cursor:"pointer",display:"block"}}/>
                          <div style={{position:"relative",height:6,marginTop:1}}>
                            {[50,100,150,200].map(v=>(
                              <div key={v} style={{position:"absolute",left:`${(v-50)/150*100}%`,top:0,width:1,height:5,background:C.border,transform:"translateX(-50%)"}}/>
                            ))}
                          </div>
                          <div style={{position:"relative",height:14,marginTop:2}}>
                            {[50,100,150,200].map(v=>{
                              const pos=(v-50)/150*100;
                              return (
                                <span key={v} style={{position:"absolute",left:`${pos}%`,transform:pos===0?"none":pos===100?"translateX(-100%)":"translateX(-50%)",fontSize:9,color:v===100?C.purple:C.faint,fontWeight:v===100?700:400,whiteSpace:"nowrap"}}>{v}%</span>
                              );
                            })}
                          </div>
                          <div style={{fontSize:9,color:C.faint,marginTop:4}}>{canEditPlanning?T2("Changes here apply to the Yield adjustment card too — click Apply there to save."):T2("View only — ask an Admin or Head Chef to change this.")}</div>
                        </div>
                        <div className="kh-os-body" style={{flex:1,overflow:"auto",padding:"0 20px"}}>
                          <OrderingSheetTable rows={rows} osGroups={osGroups} yieldAdjustPct={yieldAdjustPct} T2={T2} phone={isPhone}
                            ingrCatOverrides={ingrCatOverrides} onSaveCategory={canEditPlanning?saveIngrCategoryOverride:undefined}
                            onEditSectionQty={canEditPlanning?applyOrderingSheetQtyEdit:undefined} onResetSectionQty={canEditPlanning?resetOrderingSheetQty:undefined} />
                        </div>
                        <div className="kh-os-foot" style={{padding:"12px 20px",borderTop:`1px solid ${C.border}`}}>
                          <button onClick={()=>{setShowOrderingSheet(false);}} className="kh-os-close" style={{width:"100%",padding:"12px",borderRadius:10,background:C.wine,color:"#fff",border:"none",fontSize:13,fontWeight:700,cursor:"pointer"}}>{T2("Close")}</button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {dishes.length===0 && (
                  <div style={{padding:"24px",textAlign:"center",fontSize:12,color:C.faint,borderRadius:10,border:`1px dashed ${C.border}`}}>{T2("No menu confirmed for this event")}</div>
                )}

                {/* Unmapped bucket — surfaced ABOVE the category grid, not below it.
                    A chef scanning this screen for "what needs an SOP" shouldn't have
                    to scroll past every category tile first to find out there even
                    is one; this is the most actionable item on the page. */}
                {unmapped.length>0 && (()=>{
                  const dn = tone("danger");
                  return(
                  <div style={{marginBottom:14,borderRadius:16,backgroundColor:K.cardWarm,
                    border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,overflow:"hidden"}}>
                    {/* Folded by default — the header alone says how many and where to fix them; click to see the list. */}
                    <div onClick={()=>setPlanUnmappedOpen(o=>!o)} role="button" tabIndex={0} aria-expanded={planUnmappedOpen}
                      onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setPlanUnmappedOpen(o=>!o);}}}
                      style={{padding:"12px 18px",display:"flex",alignItems:"center",gap:12,cursor:"pointer"}}>
                      <span style={{width:32,height:32,borderRadius:10,flexShrink:0,background:dn.bg,border:`1px solid ${dn.border}`,
                        color:dn.fg,display:"flex",alignItems:"center",justifyContent:"center"}}>
                        <Icon name="alert" size={16} strokeWidth={1.9}/>
                      </span>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{display:"flex",alignItems:"center",gap:8}}>
                          <span style={{...type.cardTitle,fontSize:14.5,color:K.hdrTitle}}>{T2("Unmapped")}</span>
                          <span style={{padding:"1px 8px",borderRadius:999,fontFamily:K.fontBody,fontSize:11,fontWeight:700,
                            background:dn.bg,color:dn.fg,border:`1px solid ${dn.border}`,fontVariantNumeric:"tabular-nums"}}>{unmapped.length}</span>
                        </div>
                        <div style={{fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta,marginTop:1}}>
                          {T2("No recipe yet — fix via Dish Map")}
                        </div>
                      </div>
                      <span style={{color:K.textFaint,display:"flex",transform:planUnmappedOpen?"rotate(180deg)":"none",transition:"transform .15s ease"}}>
                        <Icon name="chevronD" size={16} strokeWidth={2.1}/>
                      </span>
                    </div>
                    {planUnmappedOpen&&(
                      <div style={{display:"flex",flexWrap:"wrap",gap:8,padding:"4px 18px 16px"}}>
                        {unmapped.map((it,i)=>(
                          <span key={i} style={{display:"inline-flex",alignItems:"center",gap:7,padding:"6px 12px",borderRadius:999,
                            background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,fontFamily:K.fontBody,fontSize:12.5,
                            fontWeight:500,color:K.textBody}}>
                            <span style={{width:6,height:6,borderRadius:"50%",background:dn.fg,flexShrink:0}}/>
                            {it.dish}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>);
                })()}

                {/* Grouped sections — tiles, four to a row (.kh-plangrid in theme.js). A tile
                    opens that section's dish table in PlanSectionModal; editing there works
                    exactly as it did inline. */}
                <div className="kh-plangrid">
                {orderedGroups.map(g=>{
                  const overrideInGroup = g.items.filter(it=>isRealOverride(it.dish)).length;
                  // A recipe that exists but has no base_yield.kg set still lands in this
                  // tile (it has a catId), not in Unmapped — it was silently counted as
                  // "auto" even though there's no computed number behind it, so the tile
                  // never showed chefs it needed an SOP fix. Split it out as its own chip.
                  // Base gravies are the one exception: their auto number comes from
                  // summed menu demand (it.demandKg), never from the recipe's own
                  // base_yield.kg, so st.baseYield being unset there doesn't mean
                  // anything is actually missing — checking it anyway was flagging
                  // perfectly fine, correctly-"Auto" gravy rows as "no yield" in the
                  // tile's chip with nothing on any row to show for it.
                  const noYieldInGroup = g.items.filter(it=>!isRealOverride(it.dish) && (it.isBaseGravy ? !(it.demandKg>0) : !it.st.baseYield)).length;
                  const autoInGroup = g.items.length - overrideInGroup - noYieldInGroup;
                  const chips = (<>
                          {autoInGroup>0 && <span style={{padding:"4px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,
                            background:K.okBg,color:K.ok,border:`1px solid ${K.okBorder}`}}>{autoInGroup} {T2("auto")}</span>}
                          {overrideInGroup>0 && <span style={{padding:"4px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,
                            background:K.brandBg,color:K.brandText,border:`1px solid ${K.brandBorder}`}}>{overrideInGroup} {T2("pinned")}</span>}
                          {noYieldInGroup>0 && <span style={{padding:"4px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,
                            background:K.warnBg,color:K.warn,border:`1px solid ${K.warnBorder}`}}>⚠ {noYieldInGroup} {T2("no yield")}</span>}
                  </>);
                  return(
                    <div key={g.cat.id} className="kh-pltile" style={{borderRadius:18,border:`1px solid ${K.cardWarmLine}`,
                      backgroundColor:K.cardWarm,overflow:"hidden",boxShadow:K.shadowCard}}>
                      <div onClick={()=>setPlanSecModal(g.cat.id)} role="button" tabIndex={0} className="kh-secrow"
                        onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setPlanSecModal(g.cat.id);}}}
                        style={{padding:"14px 16px",display:"flex",flexDirection:"column",alignItems:"stretch",gap:12,height:"100%",cursor:"pointer"}}>
                        <div className="kh-pltile-h" style={{display:"flex",alignItems:"center",gap:11,minWidth:0}}>
                          <span className="kh-pltile-i" style={{width:34,height:34,borderRadius:11,flexShrink:0,background:K.sageBg,
                            border:`1px solid ${K.sageBorder}`,fontSize:16,lineHeight:1,
                            display:"flex",alignItems:"center",justifyContent:"center"}}>{g.cat.icon}</span>
                          <span className="kh-pltile-n" style={{...type.sectionHead,fontSize:17,color:K.hdrTitle}}>{g.cat.name}</span>
                          <span className="kh-pltile-c" style={{fontFamily:K.fontBody,fontSize:13,color:K.textFaint,fontVariantNumeric:"tabular-nums"}}>({g.items.length})</span>
                        </div>
                        <div className="kh-pltile-chips" style={{display:"flex",gap:7,flexWrap:"wrap",marginTop:"auto"}}>{chips}</div>
                        {/* Phone list row: how much of this section is ready - the same
                            counts as the chips (auto + pinned vs no yield), as a bar. */}
                        {isPhone && g.items.length>0 && (
                          <span className="kh-pltile-bar" aria-hidden="true">
                            <i style={{width:((autoInGroup+overrideInGroup)/g.items.length*100)+"%",background:K.ok}}/>
                            <i style={{width:(noYieldInGroup/g.items.length*100)+"%",background:K.warn}}/>
                          </span>
                        )}
                      </div>
                      <PlanSectionModal open={planSecModal===g.cat.id} onClose={()=>setPlanSecModal(null)}
                        icon={g.cat.icon} title={<>{g.cat.name} <span style={{fontFamily:K.fontBody,fontSize:14,color:K.textFaint}}>({g.items.length})</span></>} meta={chips}>
                      {/* Column heads. The rows already carried a name, a
                          number, a unit and a status; nothing said which was
                          which, so every row had to be decoded on its own. */}
                      <div className="kh-planhead" style={{background:"#F4F2EC",
                        borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`,
                        padding:"9px 18px",...type.label,fontSize:10.5,color:K.hdrMeta}}>
                        <span>{T2("Dish")}</span>
                        <span style={{textAlign:"right"}}>{T2("Planned quantity")}</span>
                        <span>{T2("Unit")}</span>
                        <span>{T2("Status")}</span>
                      </div>
                      <div>
                        {g.items.flatMap((it,i)=>{
                          const st = it.st;
                          const mappedName = st.recipe && st.recipe.n && st.recipe.n.toLowerCase()!==(it.dish||"").toLowerCase().trim() ? st.recipe.n : null;
                          const rowCtx = {...ctx, recipe:st.recipe};
                          const basePax = st.recipe?.ingredients?.base_pax || 300;
                          const recSections = (st.recipe?.ingredients?.items||[]).filter(x=>x.isSection && x.yield?.kg>0);
                          const useSections = recSections.length>0;
                          // The grid itself lives in .kh-planrow, which shares
                          // its template with .kh-planhead — one definition, so
                          // the columns cannot drift apart from their headings.
                          const rowStyle = (isLast)=>({padding:"11px 18px",borderBottom:!isLast?`1px solid ${K.lineSoft}`:"none"});
                          const isLastGroupRow = i===g.items.length-1;
                          const secMult = yieldAdjustPct/100;
                          // V74: click dish name on any section row → one combined ingredient modal for all sections
                          let sectionFactors = null, sectionsTotalKg = 0, anySectionOverridden = false;
                          if(useSections){
                            sectionFactors = {};
                            recSections.forEach(sec=>{
                              const secAutoRaw = Math.round(daySectionAutoKg(it.dish,basePax,sec.yield.kg) * 10)/10;
                              const secAutoScaled = Math.round(secAutoRaw * secMult * 10)/10;
                              const savedVal = isCombinedMode ? null : viewPlanRows[it.dish]?.section_yields?.[sec.name];
                              const isSecOverride = savedVal!=null && savedVal!=="";
                              const effKgSec = isSecOverride ? Number(savedVal) : secAutoScaled;
                              sectionsTotalKg += (effKgSec || 0);
                              if(isSecOverride) anySectionOverridden = true;
                              sectionFactors[sec.name] = sec.yield.kg > 0 ? (effKgSec / sec.yield.kg) : 0;
                            });
                            sectionsTotalKg = Math.round(sectionsTotalKg * 10) / 10;
                          }
                          const canOpenSectioned = useSections && st.recipe && !!st.recipe?.ingredients?.items?.length;
                          const openIngrSectioned = () => { if(canOpenSectioned) setPlanIngrModal({dish: it.dish, effKg: sectionsTotalKg, mult: secMult, isOverride: anySectionOverridden, yieldAdjustPct: yieldAdjustPct, pax: selEv.pax, sectionFactors: sectionFactors}); };
                          if(useSections){
                            // Expand into N sub-rows, one per section. Same auto/pinned model as single-row.
                            // Combined mode shows the day-aware auto number per section but the input is
                            // read-only there — saveYield refuses a section write with no single event_id
                            // to fan out against, so don't offer an edit that would silently no-op.
                            return recSections.map((sec,si)=>{
                              const secAutoRaw = Math.round(daySectionAutoKg(it.dish,basePax,sec.yield.kg) * 10)/10;
                              const secAutoScaled = Math.round(secAutoRaw * secMult * 10)/10;
                              const draftKey = it.dish+"|"+sec.name;
                              const savedVal = isCombinedMode ? null : viewPlanRows[it.dish]?.section_yields?.[sec.name];
                              const isSecOverride = savedVal!=null && savedVal!=="";
                              const currentVal = planDrafts[draftKey] ?? (isSecOverride ? String(savedVal) : "");
                              const isSaving = planSaving.has(draftKey);
                              const isLast = isLastGroupRow && si===recSections.length-1;
                              const revertSecToAuto = ()=>{ setPlanDrafts(p=>{const c={...p};delete c[draftKey];return c;}); savePlanYield(it.dish, "", rowCtx, sec.name); };
                              return(
                                <div key={i+"-"+si} className={"kh-planrow"+(isSecOverride?" is-pin":"")} style={{...rowStyle(isLast),background:isSecOverride?K.brandBg:"transparent"}}>
                                  <div onClick={openIngrSectioned} title={canOpenSectioned ? T2("View scaled ingredients") : undefined} style={{minWidth:0,cursor:canOpenSectioned?"pointer":"default"}}>
                                    <div style={{fontFamily:K.fontBody,fontSize:13.5,color:K.hdrTitle,fontWeight:600}}><span style={{textDecoration:canOpenSectioned?"underline":"none",textDecorationColor:canOpenSectioned?K.textFaint:"transparent",textDecorationStyle:"dotted",textUnderlineOffset:3}}>{it.dish}</span> <span style={{color:K.sageText}}>→ {sec.name}</span></div>
                                    <div style={{fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta,marginTop:3,display:"flex",gap:9,flexWrap:"wrap"}}>
                                      {mappedName && si===0 && <span>{mappedName}</span>}
                                      {isSecOverride && <span style={{color:K.brandText}}>{T2("pinned — slider ignored")} · {T2("auto was")} {secAutoScaled} kg</span>}
                                      {!isSecOverride && <span>{isCombinedMode ? contributingEvsForDish(it.dish,false).reduce((s,e)=>s+(+e.pax||0),0) : selEv.pax} pax{secMult!==1?` · ${yieldAdjustPct}%`:""}</span>}
                                      {isCombinedMode && <span style={{color:K.textFaint,fontStyle:"italic"}}>{T2("switch to one function to pin a section")}</span>}
                                    </div>
                                  </div>
                                  <input type="number" step="any" inputMode="decimal" min="0"
                                    className="kh-planinput"
                                    value={currentVal}
                                    onChange={e=>setPlanDrafts(p=>({...p,[draftKey]:e.target.value}))}
                                    onBlur={()=>{const d=planDrafts[draftKey];if(d===undefined)return;const ds=String(d).trim();const ss=String(savedVal??"");if(ds===ss)return;if(!isSecOverride && ds!=="" && ds===String(secAutoScaled)){setPlanDrafts(p=>{const c={...p};delete c[draftKey];return c;});return;}saveYield(it.dish, d, rowCtx, sec.name);}}
                                    onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
                                    placeholder={String(secAutoScaled)}
                                    disabled={isSaving||isCombinedMode||!canEditPlanning}
                                    title={isCombinedMode ? T2("Switch to one function to pin a section") : undefined}
                                    style={{width:"100%",padding:"8px 11px",borderRadius:10,border:`1px solid ${isSecOverride?K.brandBorder:K.cardWarmLine}`,fontFamily:K.fontBody,fontSize:13,fontWeight:isSecOverride?700:500,fontVariantNumeric:"tabular-nums",textAlign:"right",background:"#FFFFFF",color:K.hdrTitle,opacity:(isSaving||isCombinedMode)?0.6:1}} />
                                  <span style={{fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>kg</span>
                                  <div>
                                    {isSaving ? (
                                      <span style={{fontFamily:K.fontBody,fontSize:11.5,color:K.textFaint,fontStyle:"italic"}}>{T2("Saving")}…</span>
                                    ) : isSecOverride ? ( canEditPlanning ? (
                                      <button onClick={revertSecToAuto} title={T2("Revert to auto")} style={{padding:"5px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,color:K.brandText,background:K.brandBg,border:`1px solid ${K.brandBorder}`,whiteSpace:"nowrap",cursor:"pointer",display:"inline-flex",alignItems:"center",gap:5}}>{T2("Pinned")} <span style={{fontSize:13,lineHeight:1}}>×</span></button>
                                    ) : (
                                      <span style={{padding:"5px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,color:K.brandText,background:K.brandBg,border:`1px solid ${K.brandBorder}`,whiteSpace:"nowrap",display:"inline-block"}}>{T2("Pinned")}</span>
                                    )) : (
                                      <span style={{padding:"5px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,color:K.ok,background:K.okBg,border:`1px solid ${K.okBorder}`,whiteSpace:"nowrap",display:"inline-block"}}>{T2("Auto")}</span>
                                    )}
                                  </div>
                                </div>
                              );
                            });
                          }
                          // Single row: input is empty by default; placeholder shows auto suggestion (scaled by yield slider). Typing pins as override.
                          const mult = yieldAdjustPct/100;
                          const suggestedRaw = it.isBaseGravy ? Math.round(it.demandKg * 10)/10 : (st.baseYield ? daySuggested(it.dish, selEv.pax/basePax * st.baseYield) : null);
                          const suggested = suggestedRaw!=null ? Math.round(suggestedRaw * mult * 10)/10 : null;
                          const isOverride = isRealOverride(it.dish);
                          const overrideKgRaw = isOverride ? viewPlanRows[it.dish]?.target_yield_kg : null;
                          const overrideEff = overrideKgRaw!=null ? Math.round(overrideKgRaw * mult * 10)/10 : null;
                          const currentVal = planDrafts[it.dish] ?? (isOverride ? String(overrideKgRaw ?? "") : "");
                          const isSaving = planSaving.has(it.dish);
                          // Recipe yields that carry a pieces count alongside their kg (e.g. "10 kg ~ 400 pcs")
                          // have a fixed pcs-per-kg ratio at base_pax — reuse it both ways: show pieces next
                          // to kg, and let typing a piece count drive the kg value that's actually persisted.
                          const pcsPerKg = (st.baseYield && st.basePcs) ? st.basePcs/st.baseYield : null;
                          const suggestedPcs = (pcsPerKg!=null && suggested!=null) ? Math.round(suggested*pcsPerKg) : null;
                          const overridePcsRaw = (pcsPerKg!=null && overrideKgRaw!=null) ? Math.round(overrideKgRaw*pcsPerKg) : null;
                          const currentPcsVal = planPcsDrafts[it.dish] ?? (isOverride ? String(overridePcsRaw ?? "") : "");
                          const revertToAuto = ()=>{ setPlanDrafts(p=>{const c={...p};delete c[it.dish];return c;}); setPlanPcsDrafts(p=>{const c={...p};delete c[it.dish];return c;}); saveYield(it.dish, "", rowCtx); };
                          // V74: click dish name → open scaled ingredient modal
                          const effKg = isOverride ? overrideEff : suggested;
                          const canOpen = st.recipe && !!st.recipe?.ingredients?.items?.length && effKg != null;
                          const openIngr = () => { if (canOpen) setPlanIngrModal({dish: it.dish, effKg: effKg, mult: mult, isOverride: isOverride, yieldAdjustPct: yieldAdjustPct, pax: selEv.pax}); };
                          const rowPax = isCombinedMode ? contributingEvsForDish(it.dish, it.isBaseGravy).reduce((s,e)=>s+(+e.pax||0),0) : selEv.pax;
                          return [(
                            <div key={i} className={"kh-planrow"+(isOverride?" is-pin":"")+(!suggested?" is-noyield":"")} style={{...rowStyle(isLastGroupRow),background:isOverride?K.brandBg:"transparent"}}>
                              <div onClick={openIngr} title={canOpen ? T2("View scaled ingredients") : undefined} style={{minWidth:0,cursor:canOpen?"pointer":"default"}}>
                                <div style={{fontFamily:K.fontBody,fontSize:13.5,color:K.hdrTitle,fontWeight:600,textDecoration:canOpen?"underline":"none",textDecorationColor:canOpen?K.textFaint:"transparent",textDecorationStyle:"dotted",textUnderlineOffset:3}}>{it.dish}</div>
                                <div style={{fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta,marginTop:3,display:"flex",gap:9,flexWrap:"wrap"}}>
                                  {mappedName && <span>{mappedName}</span>}
                                  {isOverride && suggested!=null && <span style={{color:K.brandText}}>{T2("pinned — slider ignored")} · {T2("auto was")} {suggested} kg</span>}
                                  {!isOverride && suggested!=null && <span>{it.isBaseGravy ? T2("demand across this menu") : `${rowPax} ${T2("pax")}`}{isCombinedMode && !it.isBaseGravy?` (${T2("of this dish's functions")})`:""}{mult!==1?` · ${yieldAdjustPct}%`:""}</span>}
                                  {!suggested && <span style={{color:K.warn}}>⚠ {T2("no base yield in recipe")}</span>}
                                </div>
                              </div>
                              <input type="number" step="any" inputMode="decimal" min="0"
                                className="kh-planinput"
                                value={currentVal}
                                onChange={e=>{setPlanDrafts(p=>({...p,[it.dish]:e.target.value})); setPlanPcsDrafts(p=>{const c={...p};delete c[it.dish];return c;});}}
                                onBlur={()=>onYieldBlur(it.dish, rowCtx)}
                                onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
                                placeholder={suggested!=null?String(suggested):"—"}
                                disabled={isSaving||!canEditPlanning}
                                style={{width:"100%",padding:"8px 11px",borderRadius:10,border:`1px solid ${isOverride?K.brandBorder:K.cardWarmLine}`,fontFamily:K.fontBody,fontSize:13,fontWeight:isOverride?700:500,fontVariantNumeric:"tabular-nums",textAlign:"right",background:"#FFFFFF",color:K.hdrTitle,opacity:isSaving?0.6:1}} />
                              <span style={{fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>kg</span>
                              <div>
                                {isSaving ? (
                                  <span style={{fontFamily:K.fontBody,fontSize:11.5,color:K.textFaint,fontStyle:"italic"}}>{T2("Saving")}…</span>
                                ) : isOverride ? ( canEditPlanning ? (
                                  <button onClick={revertToAuto} title={T2("Revert to auto")} style={{padding:"5px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,color:K.brandText,background:K.brandBg,border:`1px solid ${K.brandBorder}`,whiteSpace:"nowrap",cursor:"pointer",display:"inline-flex",alignItems:"center",gap:5}}>{T2("Pinned")} <span style={{fontSize:13,lineHeight:1}}>×</span></button>
                                ) : (
                                  <span style={{padding:"5px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,color:K.brandText,background:K.brandBg,border:`1px solid ${K.brandBorder}`,whiteSpace:"nowrap",display:"inline-block"}}>{T2("Pinned")}</span>
                                )) : (
                                  <span style={{padding:"5px 11px",borderRadius:999,fontFamily:K.fontBody,fontSize:11.5,fontWeight:600,color:K.ok,background:K.okBg,border:`1px solid ${K.okBorder}`,whiteSpace:"nowrap",display:"inline-block"}}>{T2("Auto")}</span>
                                )}
                              </div>
                              {pcsPerKg!=null && (
                                // Same 4-column template as .kh-planrow/.kh-planhead (not an
                                // independent flex blob right-anchored to the whole row) so the
                                // pcs input lands directly under the kg input and "pcs" lands
                                // under "kg" instead of drifting to wherever the flex content's
                                // own width happens to push it.
                                <div style={{gridColumn:"1 / -1",display:"grid",gridTemplateColumns:"minmax(0,1fr) 112px 54px 126px",alignItems:"center",gap:12,marginTop:2}}>
                                  <span style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,textAlign:"right"}}>{T2("Pieces")}</span>
                                  <input type="number" step="1" inputMode="numeric" min="0"
                                    className="kh-planinput"
                                    value={currentPcsVal}
                                    onChange={e=>{
                                      const v = e.target.value;
                                      setPlanPcsDrafts(p=>({...p,[it.dish]:v}));
                                      const n = parseFloat(v);
                                      const kgVal = v.trim()==="" ? "" : (isNaN(n) ? (planDrafts[it.dish] ?? "") : String(Math.round((n/pcsPerKg) * 10)/10));
                                      setPlanDrafts(p=>({...p,[it.dish]:kgVal}));
                                    }}
                                    onBlur={()=>{onYieldBlur(it.dish, rowCtx); setPlanPcsDrafts(p=>{const c={...p};delete c[it.dish];return c;});}}
                                    onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
                                    placeholder={suggestedPcs!=null?String(suggestedPcs):"—"}
                                    disabled={isSaving||!canEditPlanning}
                                    style={{width:"100%",padding:"6px 9px",borderRadius:9,border:`1px solid ${isOverride?K.brandBorder:K.cardWarmLine}`,fontFamily:K.fontBody,fontSize:12.5,fontWeight:isOverride?700:500,fontVariantNumeric:"tabular-nums",textAlign:"right",background:"#FFFFFF",color:K.hdrTitle,opacity:isSaving?0.6:1}} />
                                  <span style={{fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>{T2("pcs")}</span>
                                  <span/>
                                </div>
                              )}
                            </div>
                          )];
                        })}
                      </div>
                      </PlanSectionModal>
                    </div>
                  );
                })}
                </div>{/* end .kh-plangrid */}
              </div>);
            })()}
            </div>{/* end .kh-an-below */}
            </div>{/* end .kh-an-row */}
            {showDaySheet && planSelDate && (
              <DayDishSheetPrint dateEvs={dateEvs} orderedGroups={dayOrderedGroups}
                contributingEvsForDish={dayContributingEvsForDish} dishGroupInfoFor={dayDishGroupInfoFor} loading={daySheetLoading}
                sectionTimingMap={daySheetSectionTimingMap} timingByEvent={daySheetTimingsByEvent}
                sectionParentByChildName={daySheetSectionParentNameByChildName}
                daySheetYieldFor={daySheetYieldFor}
                date={planSelDate} rangeEnd={effRangeEnd} isRange={isRange}
                anaGp={anaGp} onClose={()=>setShowDaySheet(false)} T2={T2} />
            )}
            {showManpowerPlan && planSelDate && (
              <ManpowerPlanEdit dateEvs={dateEvs}
                date={planSelDate} rangeEnd={effRangeEnd} isRange={isRange}
                onClose={()=>setShowManpowerPlan(false)} T2={T2} />
            )}
          </div>
        );
      })()}

      {tab==="analytics"&&(()=>{
        // historicalKt only ever fills in event ids the boot-scoped `kt`
        // doesn't already have (see fetchHistoricalKt above), so a plain
        // merge is safe — `kt` always wins for anything it actually holds.
        const ktA={...historicalKt,...kt};
        const allEvs=[...todayEvs,...tomorrowEvs,...evList.filter(e=>e.date!==TODAY&&e.date!==TOMORROW)];
        const uniqueDates=[...new Set(allEvs.map(e=>e.date))].sort().reverse();
        // Default to today (or the most recent past date), never the
        // farthest-out future booking — picking the max date here once
        // defaulted Analytics open onto a function years away with no
        // cooking data yet (see the historicalKt comment above this tab).
        const pastOrToday=uniqueDates.filter(d=>d<=TODAY);
        const selDate=analyticsDate||pastOrToday[0]||uniqueDates[uniqueDates.length-1]||TODAY;
        const combKey="__combined_"+selDate;
        const hasCombined=ktA[combKey]&&Object.keys(ktA[combKey]).length>0;
        const dateEvs=allEvs.filter(e=>e.date===selDate);
        const selId=analyticsEvId||(dateEvs[0]?.id||null);
        function buildPerf(dishName,d2s){
          const allSt=getStepsForDish(dishName);const d1St=allSt.filter(s=>s.d1);
          const steps=d1St.length>0?d1St:allSt;
          const catId=getCatIdForDish(dishName);const cat=getCatForDish(dishName);
          const hasData=Object.keys(d2s).length>0;
          const storeT=d2s.storeEnd&&d2s.storeStart?Math.floor((d2s.storeEnd-d2s.storeStart)/1000):null;
          const totalT=d2s.dishCompletedAt&&d2s.dishStartedAt?Math.floor((d2s.dishCompletedAt-d2s.dishStartedAt)/1000):null;
          let expT=0,actT=0,overC=0,underC=0,stepsTotal=0,stepsLogged=0;
          const sPerfs=steps.map((step,si)=>{
            const sk="step_"+si;const hs=Array.isArray(step.subs)&&step.subs.length>0;
            if(hs){
              const subs=step.subs.map((sb,sbi)=>{
                const sbk=sk+"_sub_"+sbi;const exp=sb.tm||0;const act=d2s.doneElapsed?.[sbk];
                const done=!!(d2s.manual?.[sbk]);const delta=act!=null&&exp?act-exp:null;
                if(exp)expT+=exp;if(act!=null)actT+=act;
                stepsTotal++;if(act!=null)stepsLogged++;
                if(delta!=null){if(delta>0)overC++;if(delta<0)underC++;}
                return{l:sb.t,exp,act,done,delta};
              });
              return{l:step.t,hs:true,subs,done:subs.every(s=>s.done)};
            }
            const exp=step.tm||0;const act=d2s.doneElapsed?.[sk];
            const done=!!(d2s.manual?.[sk]);const delta=act!=null&&exp?act-exp:null;
            if(exp)expT+=exp;if(act!=null)actT+=act;
            stepsTotal++;if(act!=null)stepsLogged++;
            if(delta!=null){if(delta>0)overC++;if(delta<0)underC++;}
            return{l:step.t,hs:false,exp,act,done,delta};
          });
          const status=d2s.mesaDone?"done":hasData?"in_progress":"not_started";
          return{name:dishName,catId,catName:cat.name||"",catIcon:cat.icon||"🍽",catColor:cat.color||C.muted,isDone:status==="done",status,hasData,storeT,totalT,expT,actT,overC,underC,stepsTotal,stepsLogged,delta:hasData?actT-expT:0,sPerfs};
        }
        const perfs=[];const seen=new Set();
        if(selId==="__combined"){
          Object.entries(ktA[combKey]||{}).forEach(([k,d2s])=>{if(k.startsWith("dish|")){const n=k.slice(5);perfs.push(buildPerf(n,d2s));seen.add(n);}});
          allEvs.forEach(ev=>{menuArr(ev).forEach(name=>{if(!seen.has(name)){perfs.push(buildPerf(name,{}));seen.add(name);}});});
        } else if(selId){
          const ev=allEvs.find(e=>e.id===selId);
          if(ev)menuArr(ev).forEach((name,idx)=>{if(!seen.has(name)){const d2s=ktA[combKey]?.["dish|"+name]||ktA[selId]?.[selId+"|"+idx]||{};perfs.push(buildPerf(name,d2s));seen.add(name);}});
        }
        const done=perfs.filter(p=>p.isDone);const started=perfs.filter(p=>!p.isDone&&p.actT>0);
        const byS={};perfs.forEach(p=>{if(!byS[p.catId])byS[p.catId]={n:p.catName,ic:p.catIcon,co:p.catColor,ds:[]};byS[p.catId].ds.push(p);});
        const avgDelta=done.length?Math.round(done.reduce((s,p)=>s+p.delta,0)/done.length):0;
        const avgStoreArr=done.filter(p=>p.storeT!=null);const avgStoreT=avgStoreArr.length?Math.round(avgStoreArr.reduce((s,p)=>s+p.storeT,0)/avgStoreArr.length):null;
        const totalOver=done.reduce((s,p)=>s+p.overC,0);const totalUnder=done.reduce((s,p)=>s+p.underC,0);
        const fS=s=>{if(s==null)return"—";const m=Math.floor(Math.abs(s)/60);const sc=Math.abs(s)%60;return m+"m"+(sc>0?" "+sc+"s":"");};
        const dC=d=>d==null?C.faint:d>5?C.red:d<-5?C.green:C.muted;
        const dBadge=d=>d==null?"—":d>0?"+"+fS(d):d<0?fS(Math.abs(d))+" under":"on time";
        // Per-ingredient usage logged at "Save & Done" (ingredient_usage_log)
        // -- scaled vs actual -- reduced to a variance count/avg/worst so a
        // dish's row can say which ingredient(s) actually drove it off plan
        // without opening every ingredient individually.
        function usageStatsFor(usageLog){
          if(!usageLog) return null;
          const ings=usageLog.ingredients||[];
          const varIngs=ings.filter(i=>i.actual_qty!=null&&i.scaled_qty!=null&&Math.abs(i.actual_qty-i.scaled_qty)>0.01)
            .map(i=>({name:i.name,pct:i.scaled_qty>0?Math.round((i.actual_qty-i.scaled_qty)/i.scaled_qty*100):0}));
          const avgAbs=varIngs.length?Math.round(varIngs.reduce((s,x)=>s+Math.abs(x.pct),0)/varIngs.length):0;
          const worst=varIngs.reduce((w,x)=>!w||Math.abs(x.pct)>Math.abs(w.pct)?x:w,null);
          return{total:ings.length,varIngs,avgAbs,worst,yieldQty:usageLog.yield_qty,yieldUnit:usageLog.yield_unit};
        }
        
        const selEv=selId&&selId!=="__combined"?allEvs.find(e=>e.id===selId):null;
        return(
          <div className="kh-an">
            {/* —— Calendar Date Picker ——
                Same two-column shape as Planning: the calendar on the left and
                the picked day's functions in a rail beside it. Full-bleed, the
                seven columns came out around 230px each and the tracked days
                stretched into slabs — the same styling read as a different
                control purely because of its proportions. */}
            <div className="kh-an-row">
              <div className="kh-an-cal" style={{minWidth:0}}>
              {(()=>{
                const pad2=n=>String(n).padStart(2,"0");
                const MO_N=["January","February","March","April","May","June","July","August","September","October","November","December"];
                const DY=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
                const first=new Date(calYr,calMo,1).getDay();
                const dim=new Date(calYr,calMo+1,0).getDate();
                const prevDim=new Date(calYr,calMo,0).getDate();
                const cells2=[];
                for(let i=first-1;i>=0;i--) cells2.push({d:prevDim-i,c:false});
                for(let i=1;i<=dim;i++) cells2.push({d:i,c:true});
                while(cells2.length<42) cells2.push({d:cells2.length-first-dim+1,c:false});
                const cDate=cell=>cell.c?`${calYr}-${pad2(calMo+1)}-${pad2(cell.d)}`:null;
                const eod2=d=>allEvs.filter(e=>e.date===d);
                const prevMo=()=>{if(calMo===0){setCalMo(11);setCalYr(y=>y-1);}else setCalMo(m=>m-1);};
                const nextMo=()=>{if(calMo===11){setCalMo(0);setCalYr(y=>y+1);}else setCalMo(m=>m+1);};
                const todayS=TODAY;
                return(
                <div className="kh-ancal" style={{borderRadius:20,border:`1px solid ${K.cardWarmLine}`,backgroundColor:K.cardWarm,
                  boxShadow:K.shadowCard,overflow:"hidden",marginBottom:14}}>
                  {/* Same chrome as the Planning calendar — two pickers that do
                      the same job should not be two different controls. The
                      legend sits above the grid it is the key to. */}
                  <div className="kh-ancal-head" style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:16,
                    padding:"16px 20px",flexWrap:"wrap"}}>
                    <div className="kh-ancal-nav" style={{display:"flex",alignItems:"center",gap:10}}>
                      <button onClick={prevMo} className="kh-calnav kh-tapmin kh-ancal-prev" aria-label={T2("Previous month")}
                        style={{width:32,height:32,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
                          cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center"}}>
                        <Icon name="chevronL" size={15} strokeWidth={2.1}/>
                      </button>
                      <div className="kh-ancal-t" style={{...type.sectionHead,fontSize:21,color:K.hdrTitle,minWidth:168,textAlign:"center"}}>
                        <KStableLabel align="center" labels={MO_N.map(m=>T2(m)+" "+calYr)}>{T2(MO_N[calMo])} {calYr}</KStableLabel>
                      </div>
                      <button onClick={nextMo} className="kh-calnav kh-tapmin kh-ancal-next" aria-label={T2("Next month")}
                        style={{width:32,height:32,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
                          cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center"}}>
                        <Icon name="chevronR" size={15} strokeWidth={2.1}/>
                      </button>
                      <button onClick={()=>{setCalYr(new Date().getFullYear());setCalMo(new Date().getMonth());setAnalyticsDate(todayS);setAnalyticsEvId(null);setAnalyticsExp(new Set());}}
                        className="kh-calnav kh-ancal-today"
                        style={{marginLeft:8,padding:"7px 18px",borderRadius:999,background:"#FFFFFF",
                          border:`1px solid ${K.cardWarmLine}`,color:K.textBody,fontFamily:K.fontBody,
                          fontSize:13,fontWeight:600,cursor:"pointer"}}>{T2("Today")}</button>
                    </div>
                    <div className="kh-ancal-leg" style={{display:"flex",gap:14,flexWrap:"wrap",alignItems:"center"}}>
                      {Object.entries(ANA_VP).map(([v,p])=>(
                        <div key={v} style={{display:"flex",alignItems:"center",gap:6}}>
                          <div style={{width:8,height:8,borderRadius:"50%",background:p.c,flexShrink:0}}/>
                          <span style={{fontFamily:K.fontBody,fontSize:12,fontWeight:600,color:K.hdrMeta}}>{p.code}</span>
                        </div>
                      ))}
                      <div style={{display:"flex",alignItems:"center",gap:6}}>
                        {/* Tracked was a superscript em dash on the date — an
                            artefact, not a mark. A filled swatch says it. */}
                        <div style={{width:13,height:13,borderRadius:4,background:K.okBg,border:`1px solid ${K.okBorder}`,flexShrink:0}}/>
                        <span style={{fontFamily:K.fontBody,fontSize:12,fontWeight:600,color:K.hdrMeta}}>{T2("Tracked")}</span>
                      </div>
                    </div>
                  </div>
                  {/* minmax(0,1fr), not a bare 1fr — a bare 1fr track's min
                      size defaults to its content's min-content width, so
                      the last (Saturday) column was growing past its share
                      and clipping off the right edge whenever a day's own
                      content (the day-name header, or a row of dot tracker
                      swatches) was wider than one-seventh of the available
                      width. Every other calendar in this codebase already
                      uses minmax(0,1fr) for this reason. */}
                  <div className="kh-ancal-wd" style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",background:"#F4F2EC",
                    borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`}}>
                    {DY.map(d=><div key={d} style={{textAlign:"center",fontFamily:K.fontBody,fontSize:12,
                      fontWeight:600,color:K.hdrMeta,padding:"9px 0"}}>{T2(d)}</div>)}
                  </div>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))"}}>
                    {cells2.map((cell,i)=>{const dt=cDate(cell);const evs2=dt?eod2(dt):[];const isT=dt===todayS;const isS=dt===selDate;
                      const vCols=[...new Set(evs2.map(e=>anaGp(e.venue).c))];
                      const hasTracked=evs2.some(e=>Object.keys(ktA[e.id]||{}).filter(k=>!k.startsWith("__")).length>0);
                      return(
                        <div key={i} onClick={()=>{if(!dt)return;setAnalyticsDate(dt);setAnalyticsEvId(null);setAnalyticsExp(new Set());}}
                          className={dt?"kh-calcell kh-ancal-cell":"kh-ancal-cell"}
                          style={{height:58,padding:4,cursor:dt?"pointer":"default",minWidth:0,overflow:"hidden",
                            borderBottom:`1px solid ${K.lineSoft}`,borderRight:(i%7)<6?`1px solid ${K.lineSoft}`:"none",
                            opacity:cell.c?1:.28}}>
                          {/* Inset tile, not a flooded cell: tracked days run in
                              blocks, and edge-to-edge they merged across the
                              hairlines into one green slab. */}
                          <div className="kh-ancal-tile" style={{height:"100%",borderRadius:10,padding:"5px 8px",overflow:"hidden",
                            background:isS?K.sageSel:isT?"#F6EFDD":hasTracked?K.okBg:"transparent",
                            border:`1px solid ${isT&&!isS?K.goldSoft:hasTracked&&!isS?K.okBorder:"transparent"}`}}>
                            <div style={{fontFamily:K.fontBody,fontSize:14,fontVariantNumeric:"tabular-nums",
                              fontWeight:isT||isS?700:500,
                              color:isS?K.sageText:isT?K.gold:hasTracked?K.ok:K.textBody}}>{cell.d}</div>
                            {vCols.length>0&&<div className="kh-ancal-dots" style={{display:"flex",gap:3,marginTop:4}}>{vCols.slice(0,4).map((col,ci)=><div key={ci} style={{width:6,height:6,borderRadius:"50%",background:col}}/>)}</div>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>);
              })()}
              </div>{/* end calendar column */}

              {/* —— The picked day's functions, in a rail beside the calendar —— */}
              {(()=>{
                const dp=String(selDate||"").split("-");
                const dObj=dp.length===3?new Date(+dp[0],(+dp[1])-1,+dp[2]):null;
                const WD=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
                const MO_L=["January","February","March","April","May","June","July","August","September","October","November","December"];
                const nEv=dateEvs.length;
                return(
                <div className="kh-an-rail" style={{minWidth:0,display:"flex",flexDirection:"column",gap:14}}>
                  {dObj&&(
                    <div className="kh-andate" style={{padding:"18px 22px",borderRadius:18,backgroundColor:K.cardWarm,
                      border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard}}>
                      <div className="kh-andate-wd" style={{fontFamily:K.fontBody,fontSize:13,fontWeight:600,color:K.hdrMeta}}>{T2(WD[dObj.getDay()])}</div>
                      <div className="kh-andate-t" style={{...type.sectionHead,fontSize:25,color:K.hdrTitle,marginTop:3}}>
                        {dObj.getDate()} {T2(MO_L[dObj.getMonth()])} {dObj.getFullYear()}
                      </div>
                      <div className="kh-andate-m" style={{display:"flex",alignItems:"center",gap:8,marginTop:9,color:K.hdrMeta}}>
                        <Icon name="calendar" size={15} strokeWidth={1.9}/>
                        <span style={{fontFamily:K.fontBody,fontSize:13}}>
                          {nEv} {nEv===1?T2("function"):T2("functions")}
                        </span>
                      </div>
                    </div>
                  )}
                  {nEv===0&&(
                    <div style={{padding:"18px 20px",borderRadius:18,border:`1px dashed ${K.cardWarmLine}`,
                      background:"rgba(251,250,245,.72)",textAlign:"center",
                      fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta}}>
                      {T2("No events on this date")}
                    </div>
                  )}
                  <div style={{display:"flex",flexDirection:"column",gap:10}}>
                    {hasCombined&&(
                      <button onClick={()=>{setAnalyticsEvId("__combined");setAnalyticsExp(new Set());}}
                        className="kh-rip kh-ancomb" onPointerDown={ripple}
                        style={{display:"flex",alignItems:"center",gap:10,width:"100%",padding:"14px 18px",borderRadius:16,
                          cursor:"pointer",textAlign:"left",background:K.brand,color:"#FFFFFF",boxShadow:K.shadowCard,
                          border:`2px solid ${selId==="__combined"?K.gold:"transparent"}`}}>
                        <Icon name="layers" size={18} strokeWidth={1.9}/>
                        <span style={{fontFamily:K.fontBody,fontSize:14.5,fontWeight:700}}>{T2("Combined — all functions")}</span>
                      </button>
                    )}
                    <div className="kh-plfnlist kh-anfnlist" style={{display:"flex",flexDirection:"column",gap:10}}>
                    {dateEvs.map(ev=>{const isSel=selId===ev.id;const tracked=Object.keys(ktA[ev.id]||{}).filter(k=>!k.startsWith("__")).length;const mc=menuArr(ev).length;const vc=anaGp(ev.venue);return(
                      <button key={ev.id} onClick={()=>{setAnalyticsEvId(ev.id);setAnalyticsExp(new Set());if(isPhone)setAnFnSheet(ev.id);}}
                        className={"kh-fncard kh-rip kh-plfn"+(isSel?" is-sel":"")} onPointerDown={ripple}
                        style={{display:"flex",alignItems:"center",gap:12,width:"100%",padding:"14px 16px 14px 0",
                          borderRadius:14,cursor:"pointer",textAlign:"left",overflow:"hidden",
                          background:isSel?K.sageSel:"#FFFFFF",color:K.textBody,
                          border:`1px solid ${isSel?K.sageBorder:K.cardWarmLine}`}}>
                        <span className="kh-plfn-sp" style={{width:5,alignSelf:"stretch",background:vc.c,flexShrink:0}}/>
                        <div className="kh-plfn-b" style={{minWidth:0,flex:1,paddingLeft:4}}>
                          <div className="kh-plfn-n" style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.hdrTitle,
                            overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest||T2("Function")}</div>
                          <div className="kh-plfn-m" style={{display:"flex",gap:14,flexWrap:"wrap",marginTop:6,
                            fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>
                            <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="users" size={13} strokeWidth={1.9}/>{ev.pax} {T2("pax")}</span>
                            <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="plate" size={13} strokeWidth={1.9}/>{mc} {T2("dishes")}</span>
                          </div>
                          {/* How much of this function has data is the whole
                              point of the Analytics picker, so it gets its own
                              line rather than a tail on the dish count. */}
                          <div className="kh-anfn-t" style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginTop:5}}>
                            {tracked>0
                              ? <span style={{padding:"3px 9px",borderRadius:999,fontFamily:K.fontBody,fontSize:11,fontWeight:600,
                                  background:K.okBg,color:K.ok,border:`1px solid ${K.okBorder}`}}>{tracked} {T2("tracked")}</span>
                              : <span style={{fontFamily:K.fontBody,fontSize:11.5,color:K.textFaint}}>{T2("nothing tracked yet")}</span>}
                            <span style={{display:"inline-flex",alignItems:"center",gap:5,
                              fontFamily:K.fontBody,fontSize:11.5,color:K.textFaint}}>
                              <Icon name="building" size={12} strokeWidth={1.9}/>{ev.venue||"—"}
                            </span>
                          </div>
                        </div>
                        <span className="kh-plfn-c" style={{flexShrink:0,padding:"4px 10px",borderRadius:8,fontFamily:K.fontBody,
                          fontSize:10.5,fontWeight:700,letterSpacing:.4,background:vc.c+"1A",color:vc.c}}>{vc.code}</span>
                        <span className="kh-plfn-x" style={{flexShrink:0,color:K.textFaint,display:"flex"}}><Icon name="chevronR" size={15} strokeWidth={2.1}/></span>
                      </button>
                    );})}
                    </div>
                    {/* Phone: a tapped function opens in a sheet (the row still selects
                        it, so everything under the list follows as before). Its
                        numbers are the same perfs the summary card below is built from. */}
                    {isPhone && anFnSheet && selId===anFnSheet && (()=>{
                      const ev = dateEvs.find(e=>e.id===anFnSheet);
                      if(!ev) return null;
                      const vc = anaGp(ev.venue);
                      const evDishes = menuArr(ev);
                      const tracked = Object.keys(ktA[ev.id]||{}).filter(k=>!k.startsWith("__")).length;
                      const notStarted = perfs.filter(p=>p.status==="not_started").length;
                      const donePct = perfs.length>0 ? Math.round(done.length/perfs.length*100) : 0;
                      const dLbl = (()=>{ try { return new Date(ev.date+"T00:00").toLocaleDateString("en-IN",{day:"numeric",month:"short",weekday:"short"}); } catch { return ev.date; } })();
                      const timing = [];
                      if(done.length>0) timing.push({n:(avgDelta>0?"+":"")+fS(avgDelta),l:T2("Avg step delta"),t:avgDelta>0?"danger":"ok",i:"clock"});
                      if(totalOver>0||totalUnder>0) timing.push({n:totalUnder+" / "+totalOver,l:T2("Under / over"),t:"brand",i:"sliders"});
                      if(avgStoreT!=null) timing.push({n:fS(avgStoreT),l:T2("Avg store collection"),t:"idle",i:"box"});
                      const closeSheet = ()=>setAnFnSheet(null);
                      const secHead = (t)=>(<div style={{fontFamily:K.fontBody,fontSize:11,fontWeight:700,letterSpacing:.6,
                        textTransform:"uppercase",color:K.hdrMeta,margin:"0 0 9px"}}>{t}</div>);
                      return(
                        <KSheet phone onClose={closeSheet} closeLabel={T2("Close")}
                          media={<span style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                            background:vc.c+"1A",color:vc.c}}><Icon name="chart" size={21} strokeWidth={1.9}/></span>}
                          title={ev.guest||T2("Function")}
                          sub={dLbl}
                          right={<span style={{padding:"3px 9px",borderRadius:7,fontFamily:K.fontBody,fontSize:10.5,fontWeight:700,
                            letterSpacing:.4,background:vc.c+"1A",color:vc.c}}>{vc.code}</span>}>
                          <div className="kh-anfm" style={{padding:"14px 16px 0",display:"flex",flexDirection:"column",gap:18,fontFamily:K.fontBody}}>
                            <div style={{display:"grid",gridTemplateColumns:"repeat(3, minmax(0,1fr))",gap:8}}>
                              {[{i:"users",n:(+ev.pax||0).toLocaleString(),l:T2("pax")},
                                {i:"plate",n:evDishes.length,l:T2("dishes")},
                                {i:"check",n:tracked,l:T2("tracked")}].map(f=>(
                                <div key={f.i} style={{minWidth:0,padding:"11px 12px",borderRadius:14,background:K.cardWarm,
                                  border:`1px solid ${K.cardWarmLine}`}}>
                                  <span style={{color:K.textFaint,display:"flex"}}><Icon name={f.i} size={15} strokeWidth={1.9}/></span>
                                  <div style={{fontSize:19,fontWeight:700,color:K.hdrTitle,lineHeight:1.1,marginTop:7,
                                    fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{f.n}</div>
                                  <div style={{fontSize:11.5,color:K.hdrMeta,marginTop:2}}>{f.l}</div>
                                </div>
                              ))}
                            </div>
                            <div style={{display:"flex",alignItems:"center",gap:10,padding:"10px 12px",borderRadius:14,
                              background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,borderLeft:`4px solid ${vc.c}`}}>
                              <span style={{color:vc.c,display:"flex",flexShrink:0}}><Icon name="building" size={16} strokeWidth={1.9}/></span>
                              <div style={{minWidth:0}}>
                                <div style={{fontSize:11,color:K.hdrMeta}}>{T2("Venue")}</div>
                                <div style={{fontSize:13.5,fontWeight:600,color:K.hdrTitle,overflowWrap:"anywhere"}}>{ev.venue||"—"}</div>
                              </div>
                            </div>
                            {perfs.length===0 ? (
                              <div style={{padding:"18px 14px",borderRadius:14,border:`1px dashed ${K.cardWarmLine}`,background:K.cardWarm,
                                textAlign:"center",fontSize:12.5,color:K.hdrMeta,lineHeight:1.45}}>
                                {T2("Select an event above. Complete dishes in Prep Day or Event Day to see full analytics.")}
                              </div>
                            ) : (<>
                            {/* Same counts as the summary card under the list. */}
                            <div>
                              {secHead(T2("Kitchen progress"))}
                              <div style={{padding:"12px 14px",borderRadius:14,background:K.cardWarm,border:`1px solid ${K.cardWarmLine}`}}>
                                <div style={{display:"flex",alignItems:"baseline",gap:7}}>
                                  <span style={{fontSize:24,fontWeight:700,lineHeight:1,color:K.hdrTitle,fontVariantNumeric:"tabular-nums"}}>{done.length}</span>
                                  <span style={{fontSize:13,color:K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>/ {perfs.length} {T2("Dishes done")}</span>
                                  <span style={{marginLeft:"auto",fontSize:12.5,fontWeight:700,color:K.brand,fontVariantNumeric:"tabular-nums"}}>{donePct}%</span>
                                </div>
                                <div style={{display:"flex",height:6,borderRadius:99,background:K.cardWarmLine,marginTop:9,overflow:"hidden"}}>
                                  <span style={{width:(perfs.length?done.length/perfs.length*100:0)+"%",background:K.ok}}/>
                                  <span style={{width:(perfs.length?started.length/perfs.length*100:0)+"%",background:K.warn}}/>
                                </div>
                                <div style={{display:"flex",gap:12,flexWrap:"wrap",marginTop:8,fontSize:11.5,color:K.hdrMeta}}>
                                  <span><b style={{color:K.ok}}>{done.length}</b> {T2("done")}</span>
                                  <span><b style={{color:K.warn}}>{started.length}</b> {T2("in progress")}</span>
                                  <span><b style={{color:K.hdrTitle}}>{notStarted}</b> {T2("not started")}</span>
                                </div>
                              </div>
                            </div>
                            {timing.length>0 && (
                              <div>
                                {secHead(T2("Timing"))}
                                <div style={{display:"grid",gridAutoFlow:"column",gridAutoColumns:"minmax(0,1fr)",gap:8}}>
                                  {timing.map(s=>{const tn=tone(s.t);return(
                                    <div key={s.l} style={{position:"relative",minWidth:0,padding:"10px 10px 9px",borderRadius:13,background:tn.bg,border:`1px solid ${tn.border}`}}>
                                      <span style={{position:"absolute",top:9,right:9,color:tn.fg,display:"flex"}}><Icon name={s.i} size={13} strokeWidth={1.9}/></span>
                                      <div style={{fontSize:16,fontWeight:700,lineHeight:1.1,color:tn.fg,fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",paddingRight:14}}>{s.n}</div>
                                      <div style={{fontSize:10.5,color:K.hdrMeta,marginTop:3,lineHeight:1.2}}>{s.l}</div>
                                    </div>);})}
                                </div>
                              </div>
                            )}
                            {/* Each section opens its own dish sheet (the same KModal the
                                section list below opens), on top of this one. */}
                            <div>
                              {secHead(T2("Dishes by Section"))}
                              <div style={{borderRadius:14,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",overflow:"hidden"}}>
                                {Object.entries(byS).map(([cid,sec],si,arr)=>{
                                  const dn=sec.ds.filter(d=>d.isDone).length;
                                  const pr=sec.ds.filter(d=>d.status==="in_progress").length;
                                  return(
                                    <button key={cid} type="button" onClick={()=>setAnSecModal(cid)}
                                      style={{display:"grid",gridTemplateColumns:"30px minmax(0,1fr) auto 14px",alignItems:"center",columnGap:10,rowGap:6,
                                        width:"100%",padding:"10px 12px",background:"transparent",border:"none",textAlign:"left",cursor:"pointer",
                                        borderBottom:si<arr.length-1?`1px solid ${K.lineSoft}`:"none",fontFamily:K.fontBody}}>
                                      <span style={{width:30,height:30,borderRadius:9,background:K.sageBg,border:`1px solid ${K.sageBorder}`,
                                        display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,lineHeight:1}}>{sec.ic}</span>
                                      <span style={{minWidth:0,fontSize:13.5,fontWeight:600,color:K.hdrTitle,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{sec.n}</span>
                                      <span style={{fontSize:12,fontWeight:600,color:K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>{dn}/{sec.ds.length}</span>
                                      <span style={{color:K.textFaint,display:"flex"}}><Icon name="chevronR" size={14} strokeWidth={2.1}/></span>
                                      <span style={{gridColumn:"2 / 4",display:"flex",height:4,borderRadius:99,overflow:"hidden",background:K.lineSoft}}>
                                        {dn>0&&<span style={{width:(dn/sec.ds.length*100)+"%",background:K.ok}}/>}
                                        {pr>0&&<span style={{width:(pr/sec.ds.length*100)+"%",background:K.warn}}/>}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            </>)}
                            <div style={{position:"sticky",bottom:0,margin:"0 -16px",padding:"12px 16px 14px",background:K.surface,
                              borderTop:`1px solid ${K.lineSoft}`,display:"grid",gridTemplateColumns:"minmax(0,1fr) auto",gap:8}}>
                              <button type="button" className="kh-rip" onPointerDown={ripple}
                                onClick={()=>{ closeSheet(); requestAnimationFrame(()=>{ const el=document.querySelector(".kh-an-below"); if(el) el.scrollIntoView({behavior:"smooth",block:"start"}); }); }}
                                style={{minHeight:48,display:"flex",alignItems:"center",justifyContent:"center",gap:8,
                                  borderRadius:14,background:K.brand,color:"#FFFFFF",border:"none",cursor:"pointer",
                                  fontFamily:K.fontBody,fontSize:14,fontWeight:700}}>
                                {T2("View full analytics")}<Icon name="chevronR" size={15} strokeWidth={2.2}/>
                              </button>
                              <button type="button" className="kh-rip" onPointerDown={ripple} onClick={closeSheet}
                                style={{minHeight:48,padding:"0 18px",display:"flex",alignItems:"center",justifyContent:"center",gap:7,borderRadius:14,
                                  background:"#FFFFFF",color:K.hdrTitle,border:`1px solid ${K.cardWarmLine}`,cursor:"pointer",
                                  fontFamily:K.fontBody,fontSize:13,fontWeight:600}}>
                                {T2("Close")}
                              </button>
                            </div>
                          </div>
                        </KSheet>
                      );
                    })()}
                  </div>
                </div>);
              })()}
            {/* Third cell of .kh-an-row: under the calendar, beside the functions rail (see theme.js). */}
            <div className="kh-an-below">
            {perfs.length===0&&<div className="kh-anempty" style={{padding:"40px 20px",textAlign:"center",borderRadius:14,border:`1.5px solid ${C.border}`,background:C.surface}}><div style={{fontSize:40,marginBottom:12}}>📊</div><div style={{fontSize:14,color:C.muted}}>{T2("Select an event above. Complete dishes in Prep Day or Event Day to see full analytics.")}</div></div>}
            {perfs.length>0&&(<>
            {/* —— Summary Cards —— */}
            {/* One warm card: the headline (dishes done, with a progress bar) on the
                left, the timing stats as tiles on the right. It was a bare white
                box holding a single number across the whole width. */}
            {(()=>{
              const notStarted = perfs.filter(p=>p.status==="not_started").length;
              const donePct = perfs.length>0 ? Math.round(done.length/perfs.length*100) : 0;
              const tiles = [];
              if(done.length>0) tiles.push({n:(avgDelta>0?"+":"")+fS(avgDelta),l:"Avg step delta",t:avgDelta>0?"danger":"ok",i:"clock"});
              if(totalOver>0||totalUnder>0) tiles.push({n:totalUnder+" / "+totalOver,l:"Under / over",t:"brand",i:"sliders"});
              if(avgStoreT!=null) tiles.push({n:fS(avgStoreT),l:"Avg store collection",t:"idle",i:"box"});
              return(
              <div className="kh-ansum" style={{padding:"16px 20px",borderRadius:18,backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,
                boxShadow:K.shadowCard,marginBottom:20,display:"flex",alignItems:"center",gap:20,flexWrap:"wrap"}}>
                <span style={{width:46,height:46,borderRadius:14,flexShrink:0,background:K.brand,color:K.hdrBadgeIcon,
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="check" size={21} strokeWidth={1.9}/>
                </span>
                <div className="kh-ansum-txt" style={{flex:"1 1 260px",minWidth:220}}>
                  <div style={{display:"flex",alignItems:"baseline",gap:8}}>
                    <span style={{fontFamily:K.fontBody,fontSize:26,fontWeight:700,lineHeight:1,color:K.hdrTitle,fontVariantNumeric:"tabular-nums"}}>{done.length}</span>
                    <span style={{fontFamily:K.fontBody,fontSize:14,color:K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>/ {perfs.length} {T2("Dishes done")}</span>
                  </div>
                  <div style={{height:6,borderRadius:99,background:K.cardWarmLine,marginTop:10,overflow:"hidden"}}>
                    <div style={{width:donePct+"%",height:"100%",borderRadius:99,background:K.brand,transition:"width .3s ease"}}/>
                  </div>
                  <div style={{display:"flex",gap:12,flexWrap:"wrap",marginTop:7,fontFamily:K.fontBody,fontSize:11.5,color:K.textFaint}}>
                    {started.length>0&&<span style={{color:C.amber,fontWeight:600}}>{started.length} in progress</span>}
                    {notStarted>0&&<span>{notStarted} not started</span>}
                  </div>
                </div>
                {tiles.length>0&&(
                  <div className="kh-ansum-stats" style={{display:"flex",gap:10,flexWrap:"wrap"}}>
                    {tiles.map(s=>{const tn=tone(s.t);return(
                      <div key={s.l} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 14px",borderRadius:13,
                        background:tn.bg,border:`1px solid ${tn.border}`}}>
                        <span style={{color:tn.fg,display:"flex",flexShrink:0}}><Icon name={s.i} size={16} strokeWidth={1.9}/></span>
                        <div>
                          <div style={{fontFamily:K.fontBody,fontSize:18,fontWeight:700,lineHeight:1.1,fontVariantNumeric:"tabular-nums",color:tn.fg}}>{s.n}</div>
                          <div style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,marginTop:1,whiteSpace:"nowrap"}}>{s.l}</div>
                        </div>
                      </div>);})}
                  </div>
                )}
              </div>);
            })()}
            {/* —— Section Breakdown —— */}
            <div className="kh-anlbl" style={{...type.label,fontSize:11,color:K.hdrMeta,marginBottom:10,letterSpacing:.7}}>{T2("Dishes by Section")}</div>
            {/* Section tiles, four to a row (.kh-secgrid in theme.js); a tile opens its dishes in a modal. */}
            <div className="kh-secgrid kh-ansecgrid" style={{marginBottom:20}}>
              {Object.entries(byS).map(([cid,sec])=>{
                const dn=sec.ds.filter(d=>d.isDone).length;
                const pr=sec.ds.filter(d=>d.status==="in_progress").length;
                const idl=sec.ds.length-dn-pr;
                const ov=sec.ds.reduce((s,d)=>s+d.overC,0);const un=sec.ds.reduce((s,d)=>s+d.underC,0);const secOpen=anSecModal===cid;return(
                <div key={cid} className="kh-ansec" style={{borderRadius:16,border:`1px solid ${K.cardWarmLine}`,
                  backgroundColor:K.cardWarm,boxShadow:K.shadowCard,overflow:"hidden"}}>
                  <div onClick={()=>setAnSecModal(cid)} role="button" tabIndex={0}
                    onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setAnSecModal(cid);}}}
                    className="kh-secrow kh-ansec-row"
                    style={{padding:"14px 16px",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"stretch",gap:12,height:"100%"}}>
                    <div className="kh-ansec-h" style={{display:"flex",alignItems:"center",gap:12,minWidth:0}}>
                      <span className="kh-ansec-i" style={{width:36,height:36,borderRadius:11,flexShrink:0,background:K.sageBg,
                        border:`1px solid ${K.sageBorder}`,fontSize:17,lineHeight:1,
                        display:"flex",alignItems:"center",justifyContent:"center"}}>{sec.ic}</span>
                      <div style={{minWidth:0}}>
                        {/* The section's own tint went on the NAME, which made
                            ten headings in ten different colours and no way to
                            tell which mattered. It belongs on the progress bar,
                            where it labels a quantity. */}
                        <div className="kh-ansec-n" style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.hdrTitle}}>{sec.n}</div>
                        {/* Done/in-progress/not-started as three numbers, not
                            one bare "X/Y done" -- a section mid-prep with real
                            overruns piling up used to look identical to one
                            nobody has touched yet (both just read "0%"). */}
                        <div className="kh-ansec-ct" style={{fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta,marginTop:2,fontVariantNumeric:"tabular-nums"}}>
                          <b style={{color:K.ok}}>{dn}</b> {T2("done")} · <b style={{color:K.warn}}>{pr}</b> {T2("in progress")} · <b>{idl}</b> {T2("not started")}
                        </div>
                      </div>
                    </div>
                    <div className="kh-ansec-f" style={{display:"flex",flexDirection:"column",gap:8,marginTop:"auto"}}>
                      {/* Three-segment bar replaces the single done-only fill. */}
                      <div className="kh-ansec-bar" style={{display:"flex",height:7,borderRadius:999,overflow:"hidden",background:K.lineSoft}}>
                        {dn>0&&<span style={{width:(dn/sec.ds.length*100)+"%",background:K.ok}}/>}
                        {pr>0&&<span style={{width:(pr/sec.ds.length*100)+"%",background:K.warn}}/>}
                      </div>
                      {/* The step tally is a count of STEPS with a logged time
                          across every dish, not a count of dishes -- labelled
                          and only shown once something has actually been
                          logged, instead of a dead "—0 —0" on an idle section. */}
                      {(ov>0||un>0)
                        ? <div className="kh-ansec-tm" style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,background:K.warnBg,border:`1px solid ${K.warnBorder}`,borderRadius:8,padding:"4px 9px"}}>
                            ⏱ <b style={{color:K.hdrTitle}}>{ov+un}</b> {T2("steps timed")} — <b style={{color:K.danger}}>{ov} {T2("over")}</b> · <b style={{color:K.ok}}>{un} {T2("under")}</b>
                          </div>
                        : <div className="kh-ansec-tm0" style={{fontFamily:K.fontBody,fontSize:10.5,color:K.hdrMeta,fontStyle:"italic"}}>{T2("No timing logged yet")}</div>}
                    </div>
                  </div>
                  <KModal open={secOpen} onClose={()=>setAnSecModal(null)} toneName="brand" iconTone="brand" icon="chart" className="kh-anm"
                    width={680} confirmLabel={T2("Close")} title={<span>{sec.ic} {sec.n}</span>}
                    subhead={<span style={{fontFamily:K.fontBody,fontSize:13,color:K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>
                      {dn} {T2("done")} · {pr} {T2("in progress")} · {idl} {T2("not started")}
                      {(ov>0||un>0)&&<> · {ov+un} {T2("steps timed")} (<span style={{color:K.danger,fontWeight:700}}>{ov} {T2("over")}</span> · <span style={{color:K.ok,fontWeight:700}}>{un} {T2("under")}</span>)</>}
                    </span>}
                    body={<div className="kh-anm-body" style={{maxHeight:"62vh",overflowY:"auto",whiteSpace:"normal",paddingBottom:4}}>
                    {sec.ds.sort((a,b)=>{const o={done:0,in_progress:1,not_started:2};return o[a.status]-o[b.status];}).map(p=>{
                      const isOpen=analyticsExp.has(p.name);
                      const usageLog=(usageLogs||[]).find(l=>l.dish_name===p.name);
                      const us=usageStatsFor(usageLog);
                      const stLabel=p.status==="done"?"✅":p.status==="in_progress"?"⏳":"⏸";
                      return(
                      // Full strength in the modal: dimming not-started rows (opacity .6 + faint text) left them unreadable on its pale plate; the ⏸/⏳/✅ mark already says the status.
                      <div key={p.name} className={"kh-anm-row is-"+p.status+(isOpen?" is-open":"")} style={{marginTop:6,borderRadius:8,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF"}}>
                        <div className="kh-anm-rh" onClick={()=>{if(p.hasData)toggleAnalyticsDish(p.name);}} style={{padding:"10px 12px",cursor:p.hasData?"pointer":"default",display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}}>
                          <div style={{minWidth:0,flex:1}}>
                            <div className="kh-anm-n" style={{fontSize:12,fontWeight:600,color:K.hdrTitle}}>{stLabel} {p.name}</div>
                            {/* Steps-logged count shown even mid-prep, not only
                                once a dish is fully Done -- a half-logged dish
                                used to show nothing here beyond its icon. */}
                            <div className="kh-anm-m" style={{fontSize:11,color:K.hdrMeta,marginTop:2}}>
                              {p.hasData?`${p.stepsLogged}/${p.stepsTotal} ${T2("steps logged")} · `:""}{p.isDone&&p.totalT!=null?T2("Total")+": "+fS(p.totalT)+" · ":""}{T2("Expected")}: {fS(p.expT)||"—"}
                            </div>
                            {/* Qty made + ingredient-usage variance, logged once
                                at completion (ingredient_usage_log) -- plain
                                words now, replacing the "📊 3/6 +—" / "-+ yield"
                                shorthand this used to show unlabelled. */}
                            {us&&(us.varIngs.length>0||us.yieldQty!=null)&&(
                              <div className="kh-anm-us" style={{fontSize:10.5,color:C.muted,marginTop:4,background:C.bg,border:`1px solid ${C.border}`,borderRadius:7,padding:"4px 8px",display:"flex",gap:10,flexWrap:"wrap"}}>
                                {us.yieldQty!=null&&<span>⚖️ {T2("Made")} <b style={{color:C.text}}>{us.yieldQty} {us.yieldUnit||""}</b></span>}
                                {us.varIngs.length>0
                                  ? <span>🥘 <b style={{color:C.amber}}>{us.varIngs.length}/{us.total}</b> {T2("ingredients off target")} ({T2("avg")} {us.avgAbs}%{us.worst?` · ${T2("worst")} ${us.worst.name} ${us.worst.pct>0?"+":""}${us.worst.pct}%`:""})</span>
                                  : us.total>0?<span style={{color:C.green}}>✅ {T2("on target")}</span>:null}
                              </div>
                            )}
                          </div>
                          <div className="kh-anm-r" style={{display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
                            {p.status==="not_started"
                              ? <span style={{padding:"2px 8px",borderRadius:6,fontSize:9.5,fontWeight:700,color:C.muted,background:C.bg,border:`1px solid ${C.border}`,whiteSpace:"nowrap"}}>{T2("not started")}</span>
                              : p.hasData&&<div style={{padding:"3px 8px",borderRadius:6,fontSize:10,fontWeight:700,whiteSpace:"nowrap",background:p.delta>5?C.redBg:p.delta<-5?C.greenBg:C.surface,border:`1px solid ${p.delta>5?C.redBorder:p.delta<-5?C.greenBorder:C.border}`,color:p.delta>5?C.red:p.delta<-5?C.green:C.muted}}>{p.delta>0?"+":""}{fS(p.delta)}</div>}
                            {p.hasData&&<span className="kh-anm-tog" style={{fontSize:12,color:C.faint}}>{isOpen?"+":"—"}</span>}
                          </div>
                        </div>
                        {isOpen&&<div className="kh-anm-x" style={{padding:"0 12px 10px",borderTop:`1px solid ${C.borderLight}`}}>
                          {p.storeT!=null&&<div style={{padding:"6px 0",fontSize:11,color:C.muted}}>⏱ Store: <b style={{color:C.gold}}>{fS(p.storeT)}</b></div>}
                          {p.sPerfs.map((sp,si)=>{
                            if(sp.hs){return(
                              <div key={si} style={{padding:"4px 0",borderBottom:`1px solid ${C.borderLight}`}}>
                                <div style={{fontSize:11,fontWeight:600,color:sp.done?C.green:C.text,marginBottom:3}}>{si+1}. {sp.l} {sp.done&&"—"}</div>
                                <div style={{marginLeft:14}}>
                                  {sp.subs.map((sub,sbi)=>{const dc=sub.delta!=null?(sub.delta>0?C.red:sub.delta<0?C.green:C.muted):C.faint;return(
                                    <div key={sbi} style={{display:"flex",justifyContent:"space-between",padding:"2px 0",fontSize:10}}>
                                      <span style={{color:sub.done?C.green:C.text}}>{si+1}{String.fromCharCode(97+sbi)}. {sub.l}</span>
                                      <div style={{display:"flex",gap:6,flexShrink:0}}>
                                        <span style={{color:C.muted}}>SOP {sub.exp?fS(sub.exp):"—"}</span>
                                        {/* A logged actual time is real data and
                                            must read clearly even before the
                                            step's own manual-done checkbox is
                                            ticked -- this used to fall back to
                                            C.faint (near-invisible) whenever
                                            `done` was false, hiding an actual
                                            value that was sitting right there. */}
                                        <span style={{fontWeight:600,color:sub.act!=null?(sub.delta!=null?dc:C.text):C.faint}}>{sub.act!=null?fS(sub.act):"—"}</span>
                                        {sub.delta!=null&&<span style={{fontWeight:700,color:dc,fontSize:9}}>{sub.delta>0?"+":""}{fS(Math.abs(sub.delta))}</span>}
                                      </div>
                                    </div>
                                  );})}
                                </div>
                              </div>
                            );}
                            const dc=sp.delta!=null?(sp.delta>0?C.red:sp.delta<0?C.green:C.muted):C.faint;
                            return(
                              <div key={si} style={{display:"flex",justifyContent:"space-between",padding:"4px 0",borderBottom:`1px solid ${C.borderLight}`,fontSize:11}}>
                                <span style={{color:sp.done?C.green:C.text}}>{si+1}. {sp.l} {sp.done&&"—"}</span>
                                <div style={{display:"flex",gap:8,flexShrink:0}}>
                                  <span style={{color:C.muted,fontSize:10}}>SOP {sp.exp?fS(sp.exp):"—"}</span>
                                  <span style={{fontWeight:600,color:sp.act!=null?(sp.delta!=null?dc:C.text):C.faint,fontSize:10}}>{sp.act!=null?fS(sp.act):"—"}</span>
                                  {sp.delta!=null&&<span style={{fontSize:9,fontWeight:700,color:dc,padding:"1px 4px",borderRadius:4,background:sp.delta>0?C.redBg:C.greenBg}}>{sp.delta>0?"+":""}{fS(sp.delta)}</span>}
                                </div>
                              </div>
                            );
                          })}
                          {us&&us.total>0&&(
                            <div style={{marginTop:8,padding:"8px 10px",borderRadius:6,background:C.bg,border:`1px solid ${C.border}`}}>
                              <div style={{fontSize:10,fontWeight:700,color:C.gold,marginBottom:4}}>🥘 {T2("Ingredients")}</div>
                              {usageLog.ingredients.filter(i=>i.actual_qty!=null).map((ing,ii,arr)=>{const diff=ing.actual_qty-ing.scaled_qty;const pct=ing.scaled_qty>0?Math.round(diff/ing.scaled_qty*100):0;const varied=Math.abs(diff)>0.01;return(
                                <div key={ii} style={{display:"flex",justifyContent:"space-between",padding:"2px 0",fontSize:10,borderBottom:ii<arr.length-1?`1px solid ${C.borderLight}`:"none"}}>
                                  <span style={{color:C.text}}>{ing.name}</span>
                                  <span><span style={{color:C.muted}}>{ing.scaled_qty}{ing.unit}</span> — <b style={{color:C.text}}>{ing.actual_qty}{ing.unit}</b> {varied?<span style={{fontWeight:700,color:diff>0?C.red:C.green}}>{diff>0?"+":""}{pct}%</span>:<span style={{color:C.muted}}>{T2("on target")}</span>}</span>
                                </div>
                              );})}
                            </div>
                          )}
                        </div>}
                      </div>
                    );})}
                  </div>} />
                </div>
              );})}
            </div>
            {/* —— Dish Performance —— */}
            
            {false&&perfs.sort((a,b)=>{if(a.status!==b.status){const o={done:0,in_progress:1,not_started:2};return o[a.status]-o[b.status];}if(a.isDone&&b.isDone)return b.delta-a.delta;return 0;}).map(p=>{const isOpen=analyticsExp.has(p.name);const usageLog=(usageLogs||[]).find(l=>l.dish_name===p.name);const stColor=p.status==="done"?C.green:p.status==="in_progress"?C.amber:C.faint;const stLabel=p.status==="done"?"— Done":p.status==="in_progress"?"⏳ In progress":"— Not started";return(
              <div key={p.name} style={{marginBottom:6,borderRadius:10,border:`1px solid ${p.status==="not_started"?C.borderLight:C.border}`,background:p.status==="not_started"?C.bg:C.surface,opacity:p.status==="not_started"?.7:1}}>
                <div onClick={()=>{if(p.hasData)toggleAnalyticsDish(p.name);}} style={{padding:"12px 16px",cursor:p.hasData?"pointer":"default",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    <span style={{fontSize:14}}>{p.catIcon}</span>
                    <div>
                      <div style={{fontSize:13,fontWeight:600,color:p.status==="not_started"?C.faint:C.text}}>{p.name}<span style={{marginLeft:8,fontSize:10,color:stColor,fontWeight:500}}>{stLabel}</span></div>
                      <div style={{fontSize:11,color:C.muted}}>{p.isDone&&p.totalT!=null?"Total: "+fS(p.totalT)+" · ":""}Expected: {fS(p.expT)||"—"}</div>
                    </div>
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    {p.isDone&&p.hasData&&<div style={{padding:"4px 10px",borderRadius:8,fontSize:11,fontWeight:700,background:p.delta>5?C.redBg:p.delta<-5?C.greenBg:C.surface,border:`1px solid ${p.delta>5?C.redBorder:p.delta<-5?C.greenBorder:C.border}`,color:p.delta>5?C.red:p.delta<-5?C.green:C.muted}}>{p.delta>0?"+":""}{fS(p.delta)}</div>}
                    {p.hasData&&<span style={{fontSize:14,color:C.faint}}>{isOpen?"+":"—"}</span>}
                  </div>
                </div>
                {isOpen&&<div style={{padding:"0 16px 14px",borderTop:`1px solid ${C.borderLight}`}}>
                  {p.storeT!=null&&<div style={{padding:"8px 0",fontSize:12,color:C.muted}}>⏱ Store collection: <b style={{color:C.gold}}>{fS(p.storeT)}</b></div>}
                  {p.sPerfs.map((sp,si)=>{
                    if(sp.hs){return(
                      <div key={si} style={{padding:"6px 0",borderBottom:`1px solid ${C.borderLight}`}}>
                        <div style={{fontSize:12,fontWeight:600,color:sp.done?C.green:C.text,marginBottom:4}}>{si+1}. {sp.l} {sp.done&&"—"}</div>
                        <div style={{marginLeft:16}}>
                          {sp.subs.map((sub,sbi)=>{const dc=sub.delta!=null?(sub.delta>0?C.red:sub.delta<0?C.green:C.muted):C.faint;return(
                            <div key={sbi} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"3px 0",fontSize:11}}>
                              <span style={{color:sub.done?C.green:C.text}}>{si+1}{String.fromCharCode(97+sbi)}. {sub.l}</span>
                              <div style={{display:"flex",gap:8,flexShrink:0}}>
                                <span style={{color:C.faint}}>{sub.exp?fS(sub.exp):"—"}</span>
                                <span style={{fontWeight:600,color:sub.done?dc:C.faint}}>{sub.act!=null?fS(sub.act):"—"}</span>
                                {sub.delta!=null&&<span style={{fontSize:10,fontWeight:700,color:dc,minWidth:50,textAlign:"right"}}>{sub.delta>0?"+":""}{fS(Math.abs(sub.delta))}</span>}
                              </div>
                            </div>
                          );})}
                        </div>
                      </div>
                    );}
                    const dc=sp.delta!=null?(sp.delta>0?C.red:sp.delta<0?C.green:C.muted):C.faint;
                    return(
                      <div key={si} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 0",borderBottom:`1px solid ${C.borderLight}`,fontSize:12}}>
                        <span style={{color:sp.done?C.green:C.text,fontWeight:500}}>{si+1}. {sp.l} {sp.done&&"—"}</span>
                        <div style={{display:"flex",gap:10,flexShrink:0,alignItems:"center"}}>
                          <span style={{color:C.faint,fontSize:11}}>SOP: {sp.exp?fS(sp.exp):"—"}</span>
                          <span style={{fontWeight:600,color:sp.done?dc:C.faint,fontSize:11}}>Actual: {sp.act!=null?fS(sp.act):"—"}</span>
                          {sp.delta!=null&&<span style={{fontSize:10,fontWeight:700,color:dc,padding:"2px 6px",borderRadius:6,background:sp.delta>0?C.redBg:C.greenBg}}>{sp.delta>0?"+":" "}{fS(sp.delta)}</span>}
                        </div>
                      </div>
                    );
                  })}
                  {/* Ingredient deltas for this dish */}
                  {usageLog&&(()=>{const dts=(usageLog.ingredients||[]).filter(i=>i.actual_qty!=null);if(dts.length===0)return null;return(
                    <div style={{marginTop:10,padding:"10px 12px",borderRadius:8,background:C.bg,border:`1px solid ${C.border}`}}>
                      <div style={{fontSize:11,fontWeight:700,color:C.gold,marginBottom:6}}>📊 Ingredient Usage</div>
                      {dts.map((ing,ii)=>{const diff=ing.actual_qty-ing.scaled_qty;const pct=ing.scaled_qty>0?Math.round(diff/ing.scaled_qty*100):0;const isOver=diff>0.01;const isUnder=diff<-0.01;return(
                        <div key={ii} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"3px 0",fontSize:11,borderBottom:ii<dts.length-1?`1px solid ${C.borderLight}`:"none"}}>
                          <span style={{color:C.text}}>{ing.name}</span>
                          <div style={{display:"flex",gap:8,alignItems:"center"}}>
                            <span style={{color:C.faint}}>{ing.scaled_qty} {ing.unit}</span>
                            <span style={{color:C.text,fontWeight:600}}>— {ing.actual_qty} {ing.unit}</span>
                            {(isOver||isUnder)&&<span style={{fontSize:10,fontWeight:700,color:isOver?C.red:C.green,padding:"1px 6px",borderRadius:4,background:isOver?C.redBg:C.greenBg}}>{isOver?"+":""}{pct}%</span>}
                            {!isOver&&!isUnder&&<span style={{fontSize:10,color:C.green}}>—</span>}
                          </div>
                        </div>
                      );})}
                    </div>
                  );})()}
                </div>}
              </div>
            );})}
            
            </>)}
            </div>{/* end .kh-an-below */}
            </div>{/* end .kh-an-row */}
          </div>
        );
      })()}

      {/* --- DISH NAME MAPPING MODAL --- */}
      {showDishMap&&currentUser?.role==='admin'&&(()=>{
        // Collect all unique LMS dish names from today + tomorrow events
        const allEvs = [...todayEvs, ...tomorrowEvs];
        const lmsNames = [...new Set(allEvs.flatMap(ev=>menuArr(ev)))].sort();
        const allRecipes = RECIPE_DB.cats.flatMap(cat=>(RECIPE_DB.recipes[cat.id]||[]).map(r=>({n:r.n,cat:cat.name,catId:cat.id})));
        // For each LMS name, determine status
        const rows = lmsNames.map(lms=>{
          const mapped = DISH_NAME_MAP[lms];
          if(mapped){
            const rec = allRecipes.find(r=>r.n===mapped||r.n.toLowerCase().trim()===mapped.toLowerCase().trim());
            return {lms, status:"mapped", sopName:mapped, cat:rec?.cat||""};
          }
          const auto = findRecipeForDish(lms);
          if(auto) return {lms, status:"auto", sopName:auto.n, cat:auto.cat?.name||""};
          return {lms, status:"unlinked", sopName:null, cat:""};
        });
        const unlinked = rows.filter(r=>r.status==="unlinked");
        const mapped = rows.filter(r=>r.status==="mapped");
        const auto = rows.filter(r=>r.status==="auto");
        const dq = dishMapSearch.trim().toLowerCase();
        const filteredRows = rows.filter(r=>{
          if(dishMapFilter!=="all" && r.status!==dishMapFilter) return false;
          if(!dq) return true;
          return r.lms.toLowerCase().includes(dq) || (r.sopName||"").toLowerCase().includes(dq);
        });
        // "__none__" is the sentinel for "deliberately has no SOP" — it is not a
        // real recipe name, so it must never be shown as if it were one.
        const isNoneSop = n => !n || String(n).trim().toLowerCase()==="__none__";

        async function saveMappings(){
          const entries = Object.entries(dishMapSel).filter(([k,v])=>v);
          if(entries.length===0) return;
          setDishMapSaving(true);
          try{
            const sb = supabase; if(!sb){setDishMapSaving(false);return;}
            for(const [lmsName, recipeName] of entries){
              const {error} = await sb.from('dish_name_map').upsert({lms_name:lmsName, recipe_dish_name:recipeName},{onConflict:'lms_name'});
              if(error) console.error('Map save error:', lmsName, error);
              else DISH_NAME_MAP[lmsName] = recipeName;
            }
            setDishMapSel({});
            // resetModal is this screen's generic notice dialog — reused here so
            // the mapping flow gets the app's own framing instead of window.alert.
            setResetModal({tone:"ok",icon:"check",title:T2("Mappings saved"),
              body:`${entries.length} ${entries.length===1?T2("mapping"):T2("mappings")} ${T2("saved")}.`,
              confirmLabel:T2("Done")});
          }catch(e){
            console.error('Map save error:',e);
            setResetModal({tone:"danger",icon:"alert",title:T2("Could not save"),
              body:String(e?.message||e),confirmLabel:T2("Close")});
          }
          setDishMapSaving(false);
        }

        function askRemoveMapping(lmsName){
          setResetModal({tone:"danger",icon:"trash",title:T2("Remove this mapping?"),
            body:`"${lmsName}" ${T2("will no longer be linked to a SOP recipe.")}`,
            confirmLabel:T2("Remove"),
            onConfirm:()=>{setResetModal(null);removeMapping(lmsName);}});
        }

        async function removeMapping(lmsName){
          try{
            const sb = supabase; if(!sb)return;
            const {error} = await sb.from('dish_name_map').delete().eq('lms_name',lmsName);
            if(error) throw error;
            delete DISH_NAME_MAP[lmsName];
            setDishMapSel(p=>{const n={...p};delete n[lmsName];return n;});
          }catch(e){
            console.error(e);
            alert('Could not remove mapping: '+(e.message||e));
          }
        }

        const pendingCount = Object.values(dishMapSel).filter(Boolean).length;

        return(
        // Only the row list scrolls. The overlay used to scroll too, so reaching
        // the end of the list chained the scroll outward and dragged the whole
        // dialog up until the title was clipped off the top of the window.
        <div style={{position:"fixed",inset:0,zIndex:9999,background:K.modalScrim,display:"flex",alignItems:"center",justifyContent:"center",padding:20,overflow:"hidden"}} onClick={e=>{if(e.target===e.currentTarget)setShowDishMap(false);}}>
          <div className="kh-modal-card" style={{background:K.modalBg,border:`1px solid ${K.modalLine}`,borderRadius:K.modalRadius,width:"min(96vw,760px)",maxHeight:"calc(100vh - 40px)",display:"flex",flexDirection:"column",boxShadow:K.shadowLift,overflow:"hidden"}}>
            {/* Header */}
            <div style={{position:"relative",padding:"22px 24px 16px",borderBottom:`1px solid ${K.modalLine}`,flexShrink:0}}>
              <button onClick={()=>setShowDishMap(false)} onPointerDown={ripple} aria-label={T2("Close")} className="kh-modal-x kh-rip"
                style={{position:"absolute",top:16,right:16,width:34,height:34,borderRadius:K.rPill,background:K.surface,border:`1px solid ${K.modalLine}`,color:K.textMuted,display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",padding:0}}>
                <Icon name="close" size={16} strokeWidth={2.1}/>
              </button>
              <div style={{display:"flex",gap:14,alignItems:"center",paddingRight:44}}>
                <span style={{width:46,height:46,borderRadius:15,flexShrink:0,background:K.brandBg,color:K.brand,border:`1px solid ${K.brandBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="link" size={22} strokeWidth={1.85}/>
                </span>
                <div style={{minWidth:0}}>
                  <div style={{...type.sectionHead,fontSize:21,color:K.hdrTitle}}>{T2("Dish Name Mapping")}</div>
                  <div style={{display:"flex",alignItems:"center",gap:6,fontSize:12.5,color:K.hdrMeta,marginTop:2}}>
                    {T2("Link LMS menu items")}<Icon name="chevronR" size={13} strokeWidth={2.2}/>{T2("SOP recipes")}
                    <span style={{color:K.textFaint}}>· {lmsNames.length} {T2("dishes")}</span>
                  </div>
                </div>
              </div>
              {/* Status chips are filters, not just counters. Selected chip fills
                  in its own tone; the rest stay outline so the active one reads
                  at a glance. */}
              <div style={{display:"flex",gap:8,marginTop:14,flexWrap:"wrap"}}>
                {[
                  {k:"all",      n:rows.length,      l:T2("all"),          ic:"layers", t:tone("brand")},
                  {k:"unlinked", n:unlinked.length,  l:T2("unlinked"),     ic:"alert",  t:tone("danger")},
                  {k:"mapped",   n:mapped.length,    l:T2("mapped"),       ic:"link",   t:tone("brand")},
                  {k:"auto",     n:auto.length,      l:T2("auto-matched"), ic:"check",  t:tone("ok")},
                ].map(c=>{
                  const on = dishMapFilter===c.k;
                  return (
                    <button key={c.k} type="button" className="kh-rip kh-chipfilter" onPointerDown={ripple}
                      onClick={()=>setDishMapFilter(on?"all":c.k)} aria-pressed={on}
                      style={{display:"inline-flex",alignItems:"center",gap:6,padding:"6px 12px",borderRadius:K.rPill,
                        cursor:"pointer",fontSize:12,fontWeight:600,lineHeight:1.4,whiteSpace:"nowrap",fontFamily:K.fontBody,
                        background:on?c.t.fg:c.t.bg, color:on?"#fff":c.t.fg,
                        border:`1px solid ${on?"transparent":c.t.border}`}}>
                      <Icon name={c.ic} size={12} strokeWidth={2}/>{c.n} {c.l}
                    </button>
                  );
                })}
              </div>
              {/* Search */}
              <div className="ash-search" style={{display:"flex",alignItems:"center",gap:9,marginTop:12,padding:"9px 13px",borderRadius:K.rMd,background:K.surface,border:`1px solid ${K.modalLine}`}}>
                <Icon name="search" size={15} color={K.textFaint}/>
                <input value={dishMapSearch} onChange={e=>setDishMapSearch(e.target.value)} placeholder={T2("Search dishes...")}
                  style={{flex:1,minWidth:0,border:"none",outline:"none",background:"transparent",fontSize:13,color:K.text,fontFamily:K.fontBody}}/>
                {dishMapSearch&&(
                  <button onClick={()=>setDishMapSearch("")} aria-label={T2("Clear")}
                    style={{border:"none",background:"transparent",color:K.textFaint,cursor:"pointer",display:"flex",padding:0}}>
                    <Icon name="close" size={14} strokeWidth={2.2}/>
                  </button>
                )}
              </div>
            </div>
            {/* Body — overscrollBehavior stops the scroll chaining that clipped the header */}
            <div className="kh-mapbody" style={{overflowY:"auto",overscrollBehavior:"contain",flex:1,padding:"10px 14px"}}>
              {dishMapDrop&&<div style={{position:"fixed",inset:0,zIndex:15}} onClick={()=>setDishMapDrop(null)}/>}
              {filteredRows.map((row,ri)=>{
                const sel = dishMapSel[row.lms];
                const isUnlinked = row.status==="unlinked"&&!sel;
                // One tone per row state drives the rail, the marker and the
                // sub-line, so the three never drift apart.
                const rt = sel ? tone("warn")
                         : row.status==="unlinked" ? tone("danger")
                         : row.status==="mapped"   ? tone("brand")
                         : tone("ok");
                const noneSop = !sel && row.status==="mapped" && isNoneSop(row.sopName);
                return(
                // A grid, not a flex row: the SOP controls have to sit in a true
                // column. As flex they took their width from each dish name, so
                // no two lined up and the list looked ragged.
                <div key={ri} className="kh-maprow" style={{position:"relative",padding:"11px 13px 11px 15px",
                  background:isUnlinked?"rgba(217,70,63,.05)":"transparent",
                  borderBottom:`1px solid ${K.lineSoft}`,borderRadius:K.rSm,marginBottom:1}}>
                  {/* Left rail — replaces the full red fill that used to swallow
                      whole rows and made the list unreadable. */}
                  <span style={{position:"absolute",left:0,top:7,bottom:7,width:3,borderRadius:"0 3px 3px 0",
                    background:isUnlinked||sel?rt.fg:"transparent"}}/>
                  {/* Status marker */}
                  <span style={{width:24,height:24,borderRadius:8,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",
                    background:rt.bg,color:rt.fg,border:`1px solid ${rt.border}`}}>
                    <Icon name={sel?"undo":row.status==="unlinked"?"alert":row.status==="mapped"?"link":"check"} size={13} strokeWidth={2}/>
                  </span>
                  {/* LMS name */}
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:13.5,fontWeight:600,color:K.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{row.lms}</div>
                    {/* The arrow is an icon, not a glyph — the "→" that used to sit
                        here had been mangled into a literal "?" in the source. */}
                    {sel
                      ? <div style={{display:"flex",alignItems:"center",gap:3,fontSize:11,color:K.warn,marginTop:2,minWidth:0}}><Icon name="chevronR" size={11} strokeWidth={2.4}/><span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{sel.split("/")[0].trim()} · {T2("unsaved")}</span></div>
                      : noneSop
                        ? <div style={{fontSize:11,color:K.textFaint,marginTop:2,fontStyle:"italic"}}>{T2("marked as having no SOP")}</div>
                        : row.status==="unlinked"
                          ? <div style={{fontSize:11,color:K.danger,marginTop:2}}>{T2("no SOP recipe linked")}</div>
                          : <div style={{display:"flex",alignItems:"center",gap:3,fontSize:11,color:row.status==="auto"?K.ok:K.brandText,marginTop:2,minWidth:0}}>
                              <span>{row.status==="auto"?T2("auto"):T2("mapped")}</span>
                              <Icon name="chevronR" size={11} strokeWidth={2.4}/>
                              <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{row.sopName}</span>
                              {row.cat&&<span style={{color:K.textFaint,flexShrink:0}}>· {row.cat}</span>}
                            </div>}
                  </div>
                  {/* Dropdown / status */}
                  {(()=>{
                    const isOpen = dishMapDrop===row.lms;
                    const display = sel || (row.status!=="unlinked"?row.sopName:null);
                    const q = dishMapDropQ.toLowerCase();
                    const filtered = isOpen ? allRecipes.filter(r=>!q||r.n.toLowerCase().includes(q)||r.cat.toLowerCase().includes(q)) : [];
                    const grouped = {};
                    filtered.forEach(r=>{if(!grouped[r.cat])grouped[r.cat]=[];grouped[r.cat].push(r);});
                    return(
                    <>
                      <div style={{position:"relative",minWidth:0}}>
                        {/* Chevron inside makes it read as a dropdown. Without it
                            a filled control looks like a static label and nobody
                            realises a mapping can be changed. */}
                        <button onClick={()=>{if(isOpen){setDishMapDrop(null);}else{setDishMapDrop(row.lms);setDishMapDropQ("");}}} onPointerDown={ripple} className="kh-rip kh-mapsel"
                          title={display||T2("Select SOP...")}
                          style={{width:"100%",display:"flex",alignItems:"center",gap:8,padding:"8px 10px 8px 12px",borderRadius:K.rSm,
                            border:isUnlinked&&!display?`1px dashed ${K.danger}`:`1px solid ${display?K.brandBorder:K.line}`,
                            fontSize:12,fontWeight:display?600:400,color:display?K.text:K.textFaint,
                            background:display?K.brandBg:K.surface,cursor:"pointer",textAlign:"left",minHeight:34,fontFamily:K.fontBody}}>
                          <span style={{flex:1,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{display||T2("Select SOP...")}</span>
                          <Icon name="chevronD" size={13} strokeWidth={2} style={{flexShrink:0,opacity:.55,transform:isOpen?"rotate(180deg)":"none",transition:"transform .16s"}}/>
                        </button>
                      {isOpen&&(
                        <div style={{position:"absolute",top:"100%",right:0,zIndex:20,width:280,maxHeight:260,background:K.surface,border:`1px solid ${K.brandBorder}`,borderRadius:K.rMd,boxShadow:K.shadowLift,marginTop:4,display:"flex",flexDirection:"column",overflow:"hidden"}}>
                          <div style={{padding:"8px",borderBottom:`1px solid ${K.lineSoft}`,flexShrink:0}}>
                            <input autoFocus value={dishMapDropQ} onChange={e=>setDishMapDropQ(e.target.value)} placeholder={T2("Type to search recipes...")} style={{width:"100%",padding:"7px 10px",borderRadius:K.rSm,border:`1px solid ${K.line}`,fontSize:12,color:K.text,background:K.surfaceAlt,boxSizing:"border-box",fontFamily:K.fontBody}}/>
                          </div>
                          <div style={{overflowY:"auto",overscrollBehavior:"contain",flex:1}}>
                            {Object.keys(grouped).length===0&&<div style={{padding:16,textAlign:"center",fontSize:11.5,color:K.textFaint}}>{T2("No recipes match")}</div>}
                            {Object.entries(grouped).map(([catName,recs])=>(
                              <div key={catName}>
                                <div style={{...type.label,fontSize:10,padding:"7px 11px 4px",color:K.brandText,background:K.brandBg,position:"sticky",top:0}}>{catName}</div>
                                {recs.map((r,i)=>(
                                  <div key={i} onMouseDown={e=>{e.preventDefault();setDishMapSel(p=>({...p,[row.lms]:r.n}));setDishMapDrop(null);}} style={{padding:"7px 12px",fontSize:12.5,color:K.text,cursor:"pointer",borderBottom:`1px solid ${K.lineSoft}`,background:(display===r.n)?K.brandBg:"transparent"}} onMouseEnter={e=>e.currentTarget.style.background=K.brandSoft} onMouseLeave={e=>e.currentTarget.style.background=(display===r.n)?K.brandBg:"transparent"}>
                                    {(()=>{if(!q)return r.n;const idx=r.n.toLowerCase().indexOf(q);if(idx<0)return r.n;return <>{r.n.slice(0,idx)}<b style={{color:K.brand}}>{r.n.slice(idx,idx+q.length)}</b>{r.n.slice(idx+q.length)}</>;})()}
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      </div>
                      {/* The action slot is ALWAYS rendered, empty when there is
                          nothing to do. Rendering it conditionally shifted the
                          SOP column by 30px between rows, which is what made the
                          whole list look misaligned. */}
                      <span style={{display:"flex",justifyContent:"center"}}>
                        {sel
                          ? <button onClick={()=>setDishMapSel(p=>({...p,[row.lms]:null}))} className="kh-maprow-del" title={T2("Undo")} aria-label={T2("Undo")} style={{width:30,height:30,borderRadius:K.rSm,background:"transparent",border:`1px solid ${K.line}`,color:K.textFaint,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}><Icon name="undo" size={14} strokeWidth={2}/></button>
                          : row.status==="mapped"
                            ? <button onClick={()=>askRemoveMapping(row.lms)} className="kh-maprow-del" title={T2("Remove mapping")} aria-label={T2("Remove mapping")} style={{width:30,height:30,borderRadius:K.rSm,background:"transparent",border:`1px solid ${K.line}`,color:K.textFaint,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}><Icon name="trash" size={14} strokeWidth={1.9}/></button>
                            : null}
                      </span>
                    </>
                    );
                  })()}
                </div>
              );})}
              {filteredRows.length===0&&(
                <div style={{textAlign:"center",padding:"44px 20px"}}>
                  <span style={{width:52,height:52,borderRadius:16,margin:"0 auto 12px",background:K.brandBg,color:K.brand,border:`1px solid ${K.brandBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                    <Icon name="search" size={24} strokeWidth={1.7}/>
                  </span>
                  <div style={{fontSize:14,fontWeight:600,color:K.text}}>{T2("Nothing here")}</div>
                  <div style={{fontSize:12.5,color:K.textMuted,marginTop:3}}>
                    {dishMapFilter!=="all"&&dq ? T2("No dish matches this search in this filter.")
                      : dishMapFilter!=="all" ? T2("No dish has this status.")
                      : T2("No dishes match search")}
                  </div>
                  {(dishMapFilter!=="all"||dq)&&(
                    <div style={{marginTop:14,display:"flex",justifyContent:"center"}}>
                      <KButton variant="ghost" icon="undo" onClick={()=>{setDishMapFilter("all");setDishMapSearch("");}}>{T2("Clear filters")}</KButton>
                    </div>
                  )}
                </div>
              )}
            </div>
            {/* Result count — with a filter on, you need to know how much of the
                163 you are actually looking at. */}
            {filteredRows.length>0&&(dishMapFilter!=="all"||dq)&&(
              <div style={{flexShrink:0,padding:"8px 24px",borderTop:`1px solid ${K.lineSoft}`,...type.label,fontSize:10.5,color:K.textFaint}}>
                {T2("Showing")} {filteredRows.length} {T2("of")} {rows.length}
              </div>
            )}
            {/* Footer */}
            {pendingCount>0&&(
              <div style={{padding:"14px 20px",borderTop:`1px solid ${K.modalLine}`,display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexShrink:0,flexWrap:"wrap"}}>
                <span style={{display:"inline-flex",alignItems:"center",gap:7,fontSize:12.5,color:K.warn,fontWeight:600}}>
                  <Icon name="alert" size={14} strokeWidth={2}/>
                  {pendingCount} {pendingCount===1?T2("unsaved mapping"):T2("unsaved mappings")}
                </span>
                <KButton variant="brand" icon="check" disabled={dishMapSaving} onClick={saveMappings}
                  style={{padding:"11px 22px",borderRadius:14}}>
                  {dishMapSaving?T2("Saving..."):T2("Save Mappings")}
                </KButton>
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {/* --- MENU TAB --- */}
      

      {/* --- Ingredient Usage Modal --- */}
      {yieldModal && (
        // Tapping the backdrop used to silently discard whatever quantity
        // was already typed (it called onConfirm() directly, bypassing
        // proceedToIngredientUsage() and its yieldQty read entirely) — a
        // real data-loss trap for a stray tap outside the modal on a tablet.
        // Routing it through the same path "Next" uses keeps whatever's
        // typed (or proceeds empty, same as before, if nothing was typed).
        <div style={{position:"fixed",inset:0,zIndex:9999,background:K.modalScrim,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={proceedToIngredientUsage}>
          <div className="kh-modal-card kh-cardart" style={{backgroundColor:K.surface,border:`1px solid ${K.modalLine}`,borderRadius:K.modalRadius,width:"100%",maxWidth:430,boxShadow:K.shadowLift,overflow:"hidden"}} onClick={e=>e.stopPropagation()}>
            <div style={{position:"relative",padding:"22px 24px 16px",borderBottom:`1px solid ${K.modalLine}`}}>
              <div style={{display:"flex",gap:13,alignItems:"center"}}>
                <span style={{width:44,height:44,borderRadius:14,flexShrink:0,background:K.brandBg,color:K.brand,border:`1px solid ${K.brandBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="box" size={21} strokeWidth={1.85}/>
                </span>
                <div style={{minWidth:0}}>
                  <div style={{...type.sectionHead,fontSize:20,color:K.hdrTitle}}>{T2("Yield / Weight")}</div>
                  <div style={{fontSize:12.5,color:K.hdrMeta,marginTop:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{yieldModal.dish.name} · {yieldModal.pax} pax</div>
                </div>
              </div>
            </div>
            <div style={{padding:"20px 24px 4px"}}>
              <div style={{fontSize:15,fontWeight:700,color:K.hdrTitle}}>{T2("How much quantity was made?")}</div>
              <div style={{fontSize:13.5,color:K.hdrMeta,marginTop:2,marginBottom:16}}>कितनी मात्रा बनी?</div>
              <div style={{display:"flex",gap:10,alignItems:"flex-end"}}>
                <div style={{flex:2,minWidth:0}}>
                  <div style={{...type.label,fontSize:10,color:K.textMuted,marginBottom:6}}>Quantity / मात्रा</div>
                  {/* Big, centred, tabular — this is punched in on a tablet with
                      wet hands, so the target is deliberately oversized. */}
                  <input type="number" step="any" inputMode="decimal" autoFocus
                    value={yieldQty}
                    onChange={e=>setYieldQty(e.target.value)}
                    placeholder="0"
                    className="kh-yieldinput"
                    style={{width:"100%",padding:"14px 16px",borderRadius:K.rMd,border:`1.5px solid ${yieldQty?K.brandBorder:K.line}`,fontSize:24,fontWeight:700,textAlign:"center",color:K.text,background:yieldQty?K.brandBg:K.surfaceAlt,boxSizing:"border-box",fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums",outline:"none"}} />
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{...type.label,fontSize:10,color:K.textMuted,marginBottom:6}}>Unit / इकाई</div>
                  <select value={yieldUnit} onChange={e=>setYieldUnit(e.target.value)}
                    style={{width:"100%",padding:"16px 8px",borderRadius:K.rMd,border:`1.5px solid ${K.line}`,fontSize:15,fontWeight:600,color:K.text,background:K.surfaceAlt,cursor:"pointer",boxSizing:"border-box",fontFamily:K.fontBody}}>
                    <option value="kg">kg</option>
                    <option value="L">L (litre)</option>
                    <option value="gm">gm</option>
                    <option value="ml">ml</option>
                    <option value="pcs">pcs / पीस</option>
                    <option value="plates">plates</option>
                    <option value="bowls">bowls</option>
                    <option value="trays">trays</option>
                  </select>
                </div>
              </div>
            </div>
            <div style={{padding:"18px 24px 22px",display:"flex",gap:10}}>
              <KButton variant="ghost" onClick={()=>{setYieldQty("");proceedToIngredientUsage();}} style={{flex:1,justifyContent:"center",padding:"12px",borderRadius:14}}>{T2("Skip")}</KButton>
              <KButton variant="brand" icon="chevronR" disabled={!yieldQty} onClick={yieldQty?proceedToIngredientUsage:undefined}
                style={{flex:2,justifyContent:"center",padding:"12px",borderRadius:14,flexDirection:"row-reverse"}}>{T2("Next")}</KButton>
            </div>
          </div>
        </div>
      )}

      {/* V74 — Planning tab: scaled-ingredient preview modal (read-only). Reuses usageModal styling. */}
      {planIngrModal && (function(){
        const ingr = getIngrForYield(planIngrModal.dish, planIngrModal.effKg, planIngrModal.sectionFactors);
        const roundQ = (q) => {
          if (q == null) return "";
          if (q >= 10) return Math.round(q * 10) / 10;
          if (q >= 1)  return Math.round(q * 100) / 100;
          return Math.round(q * 1000) / 1000;
        };
        // Portaled to <body>, same fix as the notification bell / Used In
        // popovers this session: this modal can be opened from a row inside
        // PlanSectionModal, which is ITSELF portaled to <body> — an
        // un-portaled z-index:9999 here only wins against local siblings, not
        // against another element that already escaped to <body> at a lower
        // z-index, so it rendered behind it. Portaling plus a z-index above
        // PlanSectionModal's 9000 fixes both the stacking-context trap and
        // the ordering.
        return createPortal(
          <div style={{position:"fixed",top:0,left:0,right:0,bottom:0,zIndex:9500,background:"rgba(0,0,0,.5)",display:"flex",alignItems:"center",justifyContent:"center",padding:16}} onClick={()=>setPlanIngrModal(null)}>
            <div style={{background:C.surface,borderRadius:16,width:"100%",maxWidth:520,maxHeight:"85vh",overflow:"hidden",display:"flex",flexDirection:"column",boxShadow:"0 8px 32px rgba(0,0,0,.2)"}} onClick={e=>e.stopPropagation()}>
              <div style={{padding:"16px 20px",borderBottom:"1px solid "+C.border}}>
                <div style={{fontSize:15,fontWeight:700,color:C.text}}>📋 {T2("Ingredients")}</div>
                <div style={{fontSize:12,color:C.muted,marginTop:2,display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
                  <span style={{color:C.text,fontWeight:600}}>{planIngrModal.dish}</span>
                  <span>·</span>
                  {planIngrModal.sectionFactors ? (
                    <span>{Object.keys(planIngrModal.sectionFactors).length} {T2("sections")} · <span style={{color:C.text,fontWeight:600}}>{planIngrModal.effKg} kg {T2("total")}</span></span>
                  ) : (
                    <span>{T2("scaled for")} <span style={{color:C.text,fontWeight:600}}>{planIngrModal.effKg} kg</span></span>
                  )}
                  {planIngrModal.isOverride && <span style={{color:C.purple,fontWeight:600}}>({T2("pinned")})</span>}
                  {!planIngrModal.isOverride && planIngrModal.mult !== 1 && <span>({planIngrModal.yieldAdjustPct}%)</span>}
                  <span>·</span>
                  <span>{planIngrModal.pax} pax</span>
                </div>
              </div>
              <div style={{flex:1,minHeight:0,overflowY:"auto",padding:"0 20px"}}>
                <div style={{display:"flex",padding:"10px 0 6px",borderBottom:"2px solid "+C.border,fontSize:10,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:.5}}>
                  <div style={{flex:2}}>{T2("Ingredient")}</div>
                  <div style={{flex:1,textAlign:"right"}}>{T2("Quantity")}</div>
                </div>
                {(!ingr || ingr.length === 0) ? (
                  <div style={{padding:"20px 0",fontSize:12,color:C.muted,fontStyle:"italic",textAlign:"center"}}>
                    {T2("No ingredient list on recipe")}
                  </div>
                ) : (
                  ingr.map((ing, i) => {
                    if (ing._isSection) {
                      return (
                        <div key={i} style={{padding:"12px 0 4px",fontSize:10,fontWeight:700,color:C.text,textTransform:"uppercase",letterSpacing:.5,borderBottom:"1px solid "+C.border,marginTop:i>0?4:0}}>
                          {ing.n}
                        </div>
                      );
                    }
                    return (
                      <div key={i} style={{display:"flex",alignItems:"center",padding:"8px 0",borderBottom:"1px solid "+C.borderLight,fontSize:12}}>
                        <div style={{flex:2}}>
                          <div style={{color:C.text,fontWeight:500,display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
                            <span>{ing.n}</span>
                            {ing._type === "inv" && <span style={{fontSize:9,padding:"1px 5px",borderRadius:3,background:"#E1F5EE",color:"#0F6E56",fontWeight:700,letterSpacing:0.3}}>INV</span>}
                          </div>
                          {ing.h && <div style={{fontSize:10,color:C.muted,marginTop:1}}>{ing.h}</div>}
                        </div>
                        <div style={{flex:1,textAlign:"right",color:C.text,fontSize:12,fontWeight:600}}>
                          {roundQ(ing.q)} <span style={{color:C.muted,fontWeight:400}}>{ing.u || ""}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              <div style={{padding:"12px 20px",borderTop:"1px solid "+C.border}}>
                <button onClick={()=>setPlanIngrModal(null)} style={{width:"100%",padding:"12px",borderRadius:10,background:C.wine,color:"#fff",border:"none",fontSize:13,fontWeight:700,cursor:"pointer"}}>{T2("Close")}</button>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {usageModal && (
        // Same fix as yieldModal above: the backdrop used to call
        // onConfirm() bare, skipping saveUsageAndDone() entirely — losing
        // any typed actual-usage numbers AND the yield quantity already
        // captured in the previous modal (saveUsageAndDone is what actually
        // passes usageModal.made through). Routing through saveUsageAndDone
        // instead means a stray backdrop tap behaves like Save, not Skip.
        <div style={{position:"fixed",inset:0,zIndex:9999,background:K.modalScrim,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={saveUsageAndDone}>
          <div className="kh-modal-card kh-cardart" style={{backgroundColor:K.surface,border:`1px solid ${K.modalLine}`,borderRadius:K.modalRadius,width:"100%",maxWidth:560,maxHeight:"85vh",overflow:"hidden",display:"flex",flexDirection:"column",boxShadow:K.shadowLift}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:"22px 24px 16px",borderBottom:`1px solid ${K.modalLine}`,flexShrink:0}}>
              <div style={{display:"flex",gap:13,alignItems:"center"}}>
                <span style={{width:44,height:44,borderRadius:14,flexShrink:0,background:K.brandBg,color:K.brand,border:`1px solid ${K.brandBorder}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="chart" size={21} strokeWidth={1.85}/>
                </span>
                <div style={{minWidth:0}}>
                  <div style={{...type.sectionHead,fontSize:20,color:K.hdrTitle}}>{T2("Ingredient Usage")}</div>
                  <div style={{fontSize:12.5,color:K.hdrMeta,marginTop:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                    {usageModal.dishName} · {usageModal.pax} pax · {usageModal.isPrepDay?T2("Prep Day"):T2("Event Day")}
                  </div>
                </div>
              </div>
            </div>
            {/* A grid, so the two number columns line up regardless of how long
                an ingredient name runs. */}
            <div style={{flex:1,minHeight:0,overflowY:"auto",overscrollBehavior:"contain",padding:"0 24px"}}>
              <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) 92px 96px",gap:12,alignItems:"center",
                padding:"12px 0 8px",borderBottom:`1px solid ${K.lineStrong}`,position:"sticky",top:0,background:K.surface,zIndex:1}}>
                <div style={{...type.label,fontSize:10,color:K.textMuted}}>{T2("Ingredient")}</div>
                <div style={{...type.label,fontSize:10,color:K.textMuted,textAlign:"right"}}>{T2("Scaled")}</div>
                <div style={{...type.label,fontSize:10,color:K.textMuted,textAlign:"right"}}>{T2("Actual")}</div>
              </div>
              {usageModal.ingredients.map((ing,i) => {
                const scaled = Math.round(ing.q*100)/100;
                const edited = (usageActuals[ing.n]||"") !== "";
                return (
                <div key={i} style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) 92px 96px",gap:12,alignItems:"center",
                  padding:"10px 0",borderBottom:`1px solid ${K.lineSoft}`}}>
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:13.5,fontWeight:600,color:K.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ing.n}</div>
                    {ing.h && <div style={{fontSize:11.5,color:K.textMuted,marginTop:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ing.h}</div>}
                  </div>
                  <div style={{textAlign:"right",color:K.hdrMeta,fontSize:12.5,fontVariantNumeric:"tabular-nums"}}>{scaled} {ing.u}</div>
                  <div style={{display:"flex",alignItems:"center",gap:6,justifyContent:"flex-end"}}>
                    {/* Tints when a value is entered, so an overridden row is
                        obvious without reading the numbers. */}
                    <input type="number" step="any" inputMode="decimal"
                      placeholder={String(scaled)}
                      value={usageActuals[ing.n]||""}
                      onChange={e=>{const v=e.target.value;setUsageActuals(p=>({...p,[ing.n]:v}));}}
                      className="kh-yieldinput"
                      style={{width:62,padding:"7px 8px",borderRadius:K.rSm,border:`1.5px solid ${edited?K.brandBorder:K.line}`,fontSize:13,fontWeight:edited?700:400,textAlign:"right",background:edited?K.brandBg:K.surfaceAlt,color:K.text,boxSizing:"border-box",fontFamily:K.fontBody,fontVariantNumeric:"tabular-nums",outline:"none"}} />
                    <span style={{fontSize:11,color:K.textFaint,width:26,flexShrink:0}}>{ing.u}</span>
                  </div>
                </div>
                );
              })}
              <div style={{display:"flex",alignItems:"center",gap:7,padding:"12px 0 4px",fontSize:12,color:K.textMuted}}>
                <Icon name="note" size={13} strokeWidth={1.9}/>{T2("Leave blank if the scaled quantity was correct")}
              </div>
            </div>
            <div style={{padding:"16px 24px 20px",borderTop:`1px solid ${K.modalLine}`,display:"flex",gap:10,justifyContent:"flex-end",flexShrink:0}}>
              <KButton variant="ghost" disabled={savingUsage} onClick={()=>{usageModal.onConfirm();setUsageModal(null);}} style={{padding:"11px 22px",borderRadius:14}}>{T2("Skip")}</KButton>
              <KButton variant="brand" icon="check" disabled={savingUsage} onClick={saveUsageAndDone} style={{padding:"11px 22px",borderRadius:14}}>{savingUsage?T2("Saving…"):T2("Save & Done")}</KButton>
            </div>
          </div>
        </div>
      )}

      </div>
    </div>
  );
}

export { KitchenHub };
