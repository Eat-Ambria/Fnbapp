// Ambria FnB — Department View / Selector
import React, { useState, useRef, useEffect, Suspense } from "react";
import { C, ALL_DEPARTMENTS, SECTION_META, AMBRIA_VENUES, VEHICLES, COLD_ITEMS } from '../data/constants.js';
import { T } from '../data/translations.js';
import { TODAY, TODAY_LABEL, safeArr, safeNum, safePct, safeObj, TOMORROW, fmtQty, unitFamily, unitToBase, categorizeIngredient, INGR_CATEGORY_ORDER, storeItemKey, markAllCollected, mergeDishState, stepDone } from '../utils/helpers.js';
import { kitchenDishState, isKitchenDishReady, kitchenTrackableDishes, isExcludedFromKitchenTracking } from '../lib/kitchenDishKey.js';
import { GROOMING_CHECKS } from '../data/staffData.js';
import { MENU_PACKAGES, describeEventMenu } from '../data/menuPackages.js';
import { Avatar, DonutChart, Card, Btn, Chip, STag } from './SharedUI.jsx';
import { canAccessScreen, getScreenAccess } from '../data/permissions.js';
import { dbUpsert } from '../lib/db.js';
import { supabase } from '../lib/supabase.js';
import { RECIPE_DB } from '../data/recipeData.js';
import { FruitSelectionPicker } from './FruitSelectionPicker.jsx';
// Used by the ODC "Kitchen Tasks" tab further down. Lazy, not a static
// import — KitchenHub.jsx is 8,000+ lines, App.jsx already lazy-loads it as
// its own chunk, and a static import here pulled the whole thing back into
// the main bundle for every session regardless, since DeptView itself is
// imported eagerly from App.jsx. KitchenHub does not import DeptView, so
// there is no cycle here.
const KitchenHub = React.lazy(() => import('./KitchenHub.jsx').then(function(m){ return { default: m.KitchenHub }; }));
import { getExplicitCatIdForDish, isFruitSelectionDish, fmtT, getFullSteps, getStepsForDish, getIngrForDish } from '../data/recipeData.js';
import { getEventItemsByDept } from '../lib/eventItems.js';
import { SERVICE_MANPOWER_ROLES, SERVICE_MANPOWER_PROFILES, resolveServiceManpowerProfile, computeServiceManpowerPlan, applyManpowerOverrides } from '../lib/serviceManpowerPlan.js';
import { K, tone } from '../utils/theme.js';
import { useIsMobile } from '../utils/useIsMobile.js';
import { venueTone } from '../data/venuePalette.js';
import { KPanel, KPill, KBanner, Icon, KStableLabel } from './KitchenUI.jsx';
import { MenuSectionChecklistModal } from './MenuSectionChecklistModal.jsx';
import { MenuSectionChecklistPrint } from './MenuSectionChecklistPrint.jsx';

// Dish→department membership used to fall back to guessSectionForDish() — a
// pure regex match on the dish NAME — for any dish with no explicit SOP tag.
// ~140 real dishes in the library (Fruit Cream, Namak Pare, Hakka Noodles...)
// have never been explicitly tagged at all, and the fuzzy guess routed them
// into whichever department's regex happened to match the name — e.g. "Fruit
// Cream" tripped Beverages' `fruits` clause and showed up in Beverages Ops
// despite never being tagged Beverages by anyone. An untagged dish now
// surfaces as its own visible "Uncategorized" bucket instead of being
// silently guessed into a department — Kitchen Tasks/Menu show it so staff
// know it still needs a tag in Dish Library, rather than it landing on the
// wrong Ops screen.
//
// "3+3 Fruits" / "4 Indian Fruits" style dishes are the one deliberate
// exception — there's no fixed recipe or inventory item to TAG them to (the
// specific fruits vary per function), so instead of asking anyone to
// maintain a dish_categories tag for these, they're recognized by NAME
// PATTERN (parseFruitSpec/isFruitSelectionDish) and always route to Fruits
// Ops automatically.
function sectionForDish(name) {
  var explicit = getExplicitCatIdForDish(name);
  if (explicit) {
    var cat = (RECIPE_DB.cats || []).find(function(c) { return c.id === explicit; });
    if (cat) return cat.name;
  }
  if (isFruitSelectionDish(name)) return 'Fruits';
  return 'Uncategorized';
}

// Combined "collect from store" ingredient list for one function's beverage
// dishes — same unit-family merge (kg<->gm, L<->ml) as Kitchen Hub's
// aggSecIngredientsD1, just scoped to a flat dish list and the simpler
// pax-ratio scaler (getIngrForDish) since Beverages has no yield-override
// planning state of its own.
function aggBevIngredients(pax, dishNames) {
  const bucket = {};
  dishNames.forEach(function(dishName){
    (getIngrForDish(dishName, pax) || []).filter(i => i.q > 0).forEach(function(i){
      const fam = unitFamily(i.u);
      const k = (i.n || "").toLowerCase().trim() + "|" + fam;
      if (!bucket[k]) bucket[k] = { n: i.n, h: i.h || "", fam: fam, _base: 0, u: i.u, q: 0 };
      else if (!bucket[k].h && i.h) bucket[k].h = i.h;
      bucket[k]._base += unitToBase(i.q, i.u);
    });
  });
  Object.values(bucket).forEach(function(b){
    if (b.fam === 'w') { if (b._base >= 1000) { b.q = b._base / 1000; b.u = 'kg'; } else { b.q = b._base; b.u = 'gm'; } }
    else if (b.fam === 'v') { if (b._base >= 1000) { b.q = b._base / 1000; b.u = 'L'; } else { b.q = b._base; b.u = 'ml'; } }
    else b.q = b._base;
  });
  return Object.values(bucket).sort((a, b) => (a.n || "").localeCompare(b.n || ""));
}

function calcDispatch(time){
  if(!time) return "TBD";
  const parts=time.split(":");const h=parseInt(parts[0])||0;const m=parseInt(parts[1])||0;
  const dH=h-2;
  return `${String(dH<0?dH+24:dH).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
}

var CAL_MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
var CAL_WEEKDAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

// Service/Crockery/Beverages/Fruits Ops' date picker — a real month calendar
// with a per-day function-count preview, same layout as Kitchen Hub's own
// Planning tab calendar (KitchenHub.jsx), just simplified to single-day
// select (this screen has no use for Kitchen Hub's date-RANGE picking) and
// restyled with this file's own C tokens instead of Kitchen Hub's K theme,
// since DeptView doesn't share that design system. Module-level, not nested
// inside DeptView's render body — a component defined inside another
// component's render body gets a fresh function identity every render, so
// React remounts it (not just re-renders it) on every DeptView re-render,
// which would reset this calendar's own month-navigation state constantly
// (same reasoning ManpowerPlanEdit.jsx's header comment gives for its own
// module-level Field/CounterCell/AdjCell).
function DeptDatePicker({selDate, onSelectDate, events, deptColor, T2}) {
  const sp = selDate.split("-");
  const [viewYr, setViewYr] = useState(+sp[0]);
  const [viewMo, setViewMo] = useState((+sp[1])-1);

  const prevMo = () => { if(viewMo===0){ setViewMo(11); setViewYr(y=>y-1); } else setViewMo(m=>m-1); };
  const nextMo = () => { if(viewMo===11){ setViewMo(0); setViewYr(y=>y+1); } else setViewMo(m=>m+1); };
  const goToday = () => { const t=new Date(); setViewYr(t.getFullYear()); setViewMo(t.getMonth()); onSelectDate(TODAY); };

  const pad = n => String(n).padStart(2,"0");
  const first = new Date(viewYr,viewMo,1).getDay();
  const dim = new Date(viewYr,viewMo+1,0).getDate();
  const prevDim = new Date(viewYr,viewMo,0).getDate();
  const cells = [];
  for(let i=first-1;i>=0;i--) cells.push({d:prevDim-i,c:false});
  for(let i=1;i<=dim;i++) cells.push({d:i,c:true});
  while(cells.length<42) cells.push({d:cells.length-first-dim+1,c:false});
  const cellDate = cell => cell.c ? `${viewYr}-${pad(viewMo+1)}-${pad(cell.d)}` : null;
  const evsOnDate = dt => safeArr(events).filter(e=>e.date===dt);

  return (
    <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:16,overflow:"hidden",marginBottom:14}}>
      <div style={{display:"flex",alignItems:"center",gap:8,padding:"12px 14px",flexWrap:"wrap"}}>
        <span style={{width:34,height:34,borderRadius:10,flexShrink:0,background:deptColor+"15",color:deptColor,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16}}>📅</span>
        <div style={{fontSize:16,fontWeight:700,color:C.text,fontFamily:"var(--font-display)",marginRight:4}}>{T2(CAL_MONTHS[viewMo])} {viewYr}</div>
        <button onClick={prevMo} aria-label={T2("Previous month")} style={{width:28,height:28,borderRadius:999,border:`1px solid ${C.border}`,background:C.bg,cursor:"pointer",color:C.muted,fontSize:13}}>‹</button>
        <button onClick={nextMo} aria-label={T2("Next month")} style={{width:28,height:28,borderRadius:999,border:`1px solid ${C.border}`,background:C.bg,cursor:"pointer",color:C.muted,fontSize:13}}>›</button>
        <button onClick={goToday} style={{marginLeft:4,padding:"6px 14px",borderRadius:999,border:`1px solid ${C.border}`,background:C.bg,color:C.text,fontSize:12,fontWeight:700,cursor:"pointer"}}>{T2("Today")}</button>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",background:C.bg,borderTop:`1px solid ${C.border}`,borderBottom:`1px solid ${C.border}`}}>
        {CAL_WEEKDAYS.map(d=>(
          <div key={d} style={{textAlign:"center",fontSize:11,fontWeight:700,color:C.muted,padding:"7px 0"}}>{T2(d)}</div>
        ))}
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))"}}>
        {cells.map((cell,i)=>{
          const dt = cellDate(cell);
          const evsHere = dt ? evsOnDate(dt) : [];
          const isToday = dt===TODAY;
          const isSel = dt===selDate;
          const shown = evsHere.slice(0,1);
          return (
            <div key={i} onClick={()=>{ if(dt) onSelectDate(dt); }}
              style={{minHeight:56,padding:3,cursor:dt?"pointer":"default",minWidth:0,
                borderBottom:`1px solid ${C.borderLight}`,borderRight:(i%7)<6?`1px solid ${C.borderLight}`:"none",
                opacity:cell.c?1:.32}}>
              <div style={{height:"100%",borderRadius:9,padding:"3px 4px",overflow:"hidden",boxSizing:"border-box",
                background:isSel?deptColor:isToday?deptColor+"15":"transparent",
                border:`1px solid ${isToday&&!isSel?deptColor+"60":"transparent"}`}}>
                <span style={{display:"inline-flex",minWidth:18,height:18,padding:"0 4px",borderRadius:999,boxSizing:"border-box",
                  alignItems:"center",justifyContent:"center",fontSize:11.5,fontWeight:isToday||isSel?700:500,
                  color:isSel?"#fff":isToday?deptColor:C.text}}>{cell.d}</span>
                <div style={{display:"flex",flexDirection:"column",gap:2,marginTop:2}}>
                  {shown.map(ev=>(
                    <div key={ev.id} title={`${ev.guest||""} · ${ev.time||""}`}
                      style={{fontSize:9.5,fontWeight:600,padding:"1px 4px",borderRadius:5,minWidth:0,boxSizing:"border-box",
                        background:isSel?"rgba(255,255,255,.25)":deptColor+"15",
                        color:isSel?"#fff":deptColor,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                      {ev.guest||T2("Function")}
                    </div>
                  ))}
                  {evsHere.length>shown.length&&(
                    <span style={{fontSize:9,fontWeight:700,color:isSel?"rgba(255,255,255,.85)":C.muted}}>
                      +{evsHere.length-shown.length} {T2("more")}
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Service Ops' own K-themed calendar — month grid picker visually matching
// Kitchen Hub's Planning calendar (KitchenHub.jsx's .kh-an-cal block) instead
// of DeptDatePicker's C-themed one above: Service Ops was restyled to the
// app's warm K design system on its own, while Crockery/Beverages/Fruits
// keep the original C-themed picker unchanged. Module-level for the same
// remount-avoidance reason DeptDatePicker is.
function ServiceKCalendar({selDate, onSelectDate, events, T2}) {
  // Same look as the Dashboard calendar (function names in each day, tinted by
  // venue, Month / Week / List). Picking a day, or a function inside it, only
  // ever selects that date — the rail and the Manpower Plan below follow it.
  const isMobile = useIsMobile();
  const sp = selDate.split("-");
  const [viewYr, setViewYr] = useState(+sp[0]);
  const [viewMo, setViewMo] = useState((+sp[1])-1);
  const [calView, setCalView] = useState("month");
  const [weekAnchor, setWeekAnchor] = useState(selDate);

  const pad = n => String(n).padStart(2,"0");
  const dStr = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  const prevMo = () => { if(viewMo===0){ setViewMo(11); setViewYr(y=>y-1); } else setViewMo(m=>m-1); };
  const nextMo = () => { if(viewMo===11){ setViewMo(0); setViewYr(y=>y+1); } else setViewMo(m=>m+1); };
  const goToday = () => { const t=new Date(); setViewYr(t.getFullYear()); setViewMo(t.getMonth()); setWeekAnchor(TODAY); onSelectDate(TODAY); };

  const wkStart = new Date(weekAnchor+"T00:00"); wkStart.setDate(wkStart.getDate()-wkStart.getDay());
  const wkDays = Array.from({length:7},(_,i)=>{ const d=new Date(wkStart); d.setDate(d.getDate()+i); return d; });
  const wkPrev = () => { const d=new Date(wkStart); d.setDate(d.getDate()-7); setWeekAnchor(dStr(d)); };
  const wkNext = () => { const d=new Date(wkStart); d.setDate(d.getDate()+7); setWeekAnchor(dStr(d)); };
  const wkTitle = `${wkDays[0].getDate()} ${T2(CAL_MONTHS[wkDays[0].getMonth()]).slice(0,3)} – ${wkDays[6].getDate()} ${T2(CAL_MONTHS[wkDays[6].getMonth()]).slice(0,3)} ${wkDays[6].getFullYear()}`;

  const first = new Date(viewYr,viewMo,1).getDay();
  const dim = new Date(viewYr,viewMo+1,0).getDate();
  const prevDim = new Date(viewYr,viewMo,0).getDate();
  const cells = [];
  for(let i=first-1;i>=0;i--) cells.push({d:prevDim-i,c:false});
  for(let i=1;i<=dim;i++) cells.push({d:i,c:true});
  while(cells.length<42) cells.push({d:cells.length-first-dim+1,c:false});
  const cellDate = cell => cell.c ? `${viewYr}-${pad(viewMo+1)}-${pad(cell.d)}` : null;
  const byTime = (a,b) => String(a.time||"").localeCompare(String(b.time||""));
  const evsOnDate = dt => safeArr(events).filter(e=>e.date===dt).sort(byTime);
  const monthPrefix = `${viewYr}-${pad(viewMo+1)}`;
  const monthList = safeArr(events).filter(e=>String(e.date||"").startsWith(monthPrefix)).sort((a,b)=>a.date.localeCompare(b.date)||byTime(a,b));

  const navBtn = {width:34,height:34,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0};
  const evChip = (ev, onSel) => {
    const vc = venueTone(ev.venue);
    return (
      <button key={ev.id} onClick={e=>{ e.stopPropagation(); onSel(); }}
        title={`${ev.guest||""} · ${ev.time||""}`}
        style={{display:"flex",alignItems:"center",gap:isMobile?4:6,width:"100%",padding:isMobile?"2px 4px":"3px 7px",borderRadius:7,
          border:"none",background:vc.bg,cursor:"pointer",textAlign:"left",minWidth:0,
          fontFamily:K.fontBody,fontSize:isMobile?9.5:11.5,fontWeight:600,color:K.hdrTitle}}>
        <span style={{width:6,height:6,borderRadius:"50%",background:vc.c,flexShrink:0}}/>
        <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest||T2("Function")}</span>
      </button>
    );
  };
  const dateTile = (dateStr, p) => {
    const d = new Date(dateStr+"T00:00");
    return (
      <div style={{width:50,height:50,borderRadius:13,background:p.bg,flexShrink:0,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center"}}>
        <div style={{fontFamily:K.fontBody,fontSize:18,fontWeight:700,color:p.c,lineHeight:1,fontVariantNumeric:"tabular-nums"}}>{d.getDate()}</div>
        <div style={{fontFamily:K.fontBody,fontSize:9.5,fontWeight:700,color:p.c,textTransform:"uppercase",letterSpacing:.5,marginTop:2}}>{d.toLocaleString("en",{month:"short"})}</div>
      </div>
    );
  };

  return (
    <div style={{backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:K.rXl,overflow:"hidden",boxShadow:K.shadowCard}}>
      <div style={{display:"flex",alignItems:"center",gap:isMobile?6:10,padding:isMobile?"14px 14px 12px":"18px 22px 16px",flexWrap:"wrap"}}>
        <div style={{fontFamily:K.fontDisplay,fontSize:isMobile?22:27,fontWeight:700,color:K.hdrTitle,letterSpacing:"-0.4px",marginRight:isMobile?4:8}}>
          {calView==="week" ? wkTitle : <KStableLabel labels={CAL_MONTHS.map(m=>`${T2(m)} ${viewYr}`)}>{`${T2(CAL_MONTHS[viewMo])} ${viewYr}`}</KStableLabel>}
        </div>
        <button onClick={calView==="week"?wkPrev:prevMo} className="kh-calnav" aria-label={T2("Previous")} style={navBtn}><Icon name="chevronL" size={15} strokeWidth={2.1}/></button>
        <button onClick={calView==="week"?wkNext:nextMo} className="kh-calnav" aria-label={T2("Next")} style={navBtn}><Icon name="chevronR" size={15} strokeWidth={2.1}/></button>
        <button onClick={goToday} className="kh-calnav"
          style={{marginLeft:4,padding:"8px 18px",borderRadius:999,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.textBody,fontFamily:K.fontBody,fontSize:13,fontWeight:700,cursor:"pointer"}}>{T2("Today")}</button>
        {/* Month / Week / List */}
        <div style={{marginLeft:"auto",display:"inline-flex",padding:3,borderRadius:12,background:"#F0EEE7",border:`1px solid ${K.cardWarmLine}`}}>
          {[{k:"month",l:T2("Month")},{k:"week",l:T2("Week")},{k:"list",l:T2("List")}].map(o=>{
            const on = calView===o.k;
            return (
              <button key={o.k} onClick={()=>{ setCalView(o.k); if(o.k==="week") setWeekAnchor(selDate); }}
                style={{padding:isMobile?"6px 11px":"7px 16px",borderRadius:9,border:"none",cursor:"pointer",fontFamily:K.fontBody,
                  fontSize:13,fontWeight:on?700:500,background:on?"#FFFFFF":"transparent",
                  color:on?K.hdrTitle:K.hdrMeta,boxShadow:on?"0 1px 3px rgba(0,0,0,.08)":"none"}}>{o.l}</button>
            );
          })}
        </div>
      </div>

      {calView==="month"&&(<>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",background:"#F4F2EC",borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`}}>
          {CAL_WEEKDAYS.map(d=>(<div key={d} style={{textAlign:"center",fontFamily:K.fontBody,fontSize:11,letterSpacing:.8,textTransform:"uppercase",fontWeight:600,color:K.hdrMeta,padding:"10px 0"}}>{T2(d)}</div>))}
        </div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))"}}>
          {cells.map((cell,i)=>{
            const dt = cellDate(cell);
            const evsHere = dt ? evsOnDate(dt) : [];
            const isT = dt===TODAY;
            const isS = dt===selDate;
            const shown = evsHere.slice(0,1);
            return (
              <div key={i} onClick={()=>{ if(dt) onSelectDate(dt); }}
                className={dt?"kh-calcell":undefined}
                style={{minHeight:isMobile?62:86,padding:isMobile?"5px 3px 4px":"8px 8px 6px",cursor:dt?"pointer":"default",minWidth:0,overflow:"hidden",
                  borderBottom:`1px solid ${K.lineSoft}`,borderRight:(i%7)<6?`1px solid ${K.lineSoft}`:"none",
                  background:isS?K.sageSel:isT?"#F8F0DC":"transparent",
                  opacity:cell.c?1:.32}}>
                <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:isMobile?4:6,minHeight:22,minWidth:0}}>
                  <span style={{minWidth:22,height:22,padding:"0 5px",borderRadius:999,boxSizing:"border-box",flexShrink:0,
                    display:"inline-flex",alignItems:"center",justifyContent:"center",
                    fontFamily:K.fontBody,fontSize:13,fontVariantNumeric:"tabular-nums",fontWeight:isT||isS?700:500,
                    background:isT?K.brand:"transparent",color:isT?"#FFFFFF":isS?K.sageText:K.textBody}}>{cell.d}</span>
                  {isT&&!isMobile&&<span style={{fontFamily:K.fontBody,fontSize:10,fontWeight:700,letterSpacing:.7,color:K.gold,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{T2("TODAY")}</span>}
                </div>
                <div style={{display:"flex",flexDirection:"column",gap:4}}>
                  {shown.map(ev=>evChip(ev, ()=>onSelectDate(dt)))}
                  {evsHere.length>shown.length&&(
                    <span style={{fontFamily:K.fontBody,fontSize:isMobile?9.5:11,fontWeight:600,color:K.hdrMeta,paddingLeft:2,whiteSpace:"nowrap"}}>
                      +{evsHere.length-shown.length} {T2("more")}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </>)}

      {calView==="week"&&(
        <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",borderTop:`1px solid ${K.cardWarmLine}`}}>
          {wkDays.map((d,i)=>{
            const ds = dStr(d), evs2 = evsOnDate(ds), isT = ds===TODAY, isS = ds===selDate;
            return (
              <div key={ds} onClick={()=>onSelectDate(ds)} className="kh-calcell"
                style={{minHeight:isMobile?180:240,minWidth:0,padding:isMobile?"8px 3px":"10px 8px",cursor:"pointer",
                  background:isS?K.sageSel:isT?"#F8F0DC":"transparent",borderRight:i<6?`1px solid ${K.lineSoft}`:"none"}}>
                <div style={{textAlign:"center",marginBottom:10}}>
                  <div style={{fontFamily:K.fontBody,fontSize:11,letterSpacing:.8,textTransform:"uppercase",fontWeight:600,color:K.hdrMeta}}>{T2(CAL_WEEKDAYS[d.getDay()])}</div>
                  <div style={{display:"inline-flex",alignItems:"center",justifyContent:"center",minWidth:28,height:28,marginTop:4,borderRadius:999,
                    fontFamily:K.fontBody,fontSize:15,fontWeight:700,fontVariantNumeric:"tabular-nums",
                    background:isT?K.brand:"transparent",color:isT?"#FFFFFF":K.hdrTitle}}>{d.getDate()}</div>
                </div>
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  {evs2.map(ev=>{
                    const vc = venueTone(ev.venue);
                    return (
                      <button key={ev.id} onClick={e=>{ e.stopPropagation(); onSelectDate(ds); }}
                        style={{display:"flex",flexDirection:"column",gap:3,width:"100%",padding:isMobile?"5px 4px":"8px 9px",borderRadius:9,border:"none",
                          background:vc.bg,cursor:"pointer",textAlign:"left",minWidth:0,fontFamily:K.fontBody}}>
                        <span style={{display:"flex",alignItems:"center",gap:6,minWidth:0,fontSize:isMobile?10:12,fontWeight:700,color:K.hdrTitle}}>
                          <span style={{width:6,height:6,borderRadius:"50%",background:vc.c,flexShrink:0}}/>
                          <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest||T2("Function")}</span>
                        </span>
                        {!isMobile&&<span style={{fontSize:11,color:K.hdrMeta}}>{ev.time||"—"} · {ev.pax} {T2("pax")}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {calView==="list"&&(
        <div style={{borderTop:`1px solid ${K.cardWarmLine}`}}>
          {monthList.length===0&&(
            <div style={{padding:"28px 22px",textAlign:"center",fontFamily:K.fontBody,fontSize:13,color:K.hdrMeta}}>{T2("Nothing booked this month.")}</div>
          )}
          {monthList.map((ev,i)=>{
            const vc = venueTone(ev.venue);
            const isS = ev.date===selDate;
            return (
              <button key={ev.id} onClick={()=>onSelectDate(ev.date)} className="kh-calnav"
                style={{display:"flex",alignItems:"center",gap:14,width:"100%",padding:isMobile?"10px 14px":"11px 22px",background:isS?K.sageSel:"transparent",
                  border:"none",borderTop:i>0?`1px solid ${K.lineSoft}`:"none",cursor:"pointer",textAlign:"left",minWidth:0}}>
                {dateTile(ev.date, vc)}
                <div style={{minWidth:0,flex:1}}>
                  <div style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.hdrTitle,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest}</div>
                  <div style={{fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta,marginTop:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                    {ev.venue} · {ev.time} · {describeEventMenu(ev)}
                  </div>
                </div>
                <div style={{textAlign:"right",flexShrink:0,fontFamily:K.fontBody}}>
                  <div style={{fontSize:16,fontWeight:700,color:K.hdrTitle,fontVariantNumeric:"tabular-nums"}}>{ev.pax}</div>
                  <div style={{fontSize:11,color:K.hdrMeta}}>{T2("pax")}</div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// One click-to-edit Waiter/Captain cell in the Manpower Plan detail — a
// fixed-width flex item (not a <td>) now that the Planned breakdown is a
// div-based card matching ManpowerChecklist's own row chrome (see the
// "Planned breakdown" block below) rather than a <table>. Module-level
// (not nested inside DeptView's render) for the same fresh-identity/remount
// reason as ServiceKCalendar above — this one also carries its own
// per-cell useState, so nesting it would be an outright hooks-in-a-loop
// violation, not just a remount annoyance.
function ManpowerCell({value, computedValue, overridden, onCommit, onReset}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  if (!editing) {
    return (
      <div style={{width:54,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,position:"relative"}}>
        <span onClick={()=>{ setDraft(String(value)); setEditing(true); }}
          style={{display:"inline-flex",alignItems:"center",justifyContent:"center",minWidth:28,padding:"2px 7px",borderRadius:K.rSm,cursor:"pointer",
            fontFamily:K.fontBody,fontSize:12,fontWeight:overridden?700:500,
            color:overridden?K.gold:K.textMuted,
            background:overridden?"#F6EFDD":"transparent",
            border:overridden?`1px solid ${K.goldSoft}`:"1px solid transparent"}}>
          {value}
        </span>
        {overridden&&(
          <button onClick={(e)=>{ e.stopPropagation(); onReset(); }} title="Reset to computed value"
            style={{marginLeft:2,width:14,height:14,borderRadius:999,border:"none",background:"transparent",color:K.textMuted,cursor:"pointer",fontSize:10,verticalAlign:"middle",flexShrink:0}}>↺</button>
        )}
      </div>
    );
  }
  function commit(){
    const n = Math.max(0, Math.round(+draft) || 0);
    setEditing(false);
    if (n === computedValue) onReset();
    else onCommit(n);
  }
  return (
    <div style={{width:54,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
      <input type="number" autoFocus value={draft}
        onChange={e=>setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e=>{ if(e.key==="Enter") commit(); if(e.key==="Escape") setEditing(false); }}
        style={{width:40,padding:"3px 2px",textAlign:"center",fontFamily:K.fontBody,fontSize:12,fontWeight:600,
          color:K.text,border:`1.5px solid ${K.accent}`,borderRadius:K.rSm,outline:"none"}} />
    </div>
  );
}

// The Manpower Plan's "Record Actual" entry — pure manual entry (how many
// actually showed up), no computed default to fall back to and so no gold
// "corrected" styling: just "recorded" (accent-tinted number) vs. "not yet
// recorded" (a plain dash). A +/- stepper is the primary mobile input (big,
// thumb-sized tap targets, the recognizable "quantity picker" pattern) —
// tapping the number itself still opens a direct-entry input for a fast
// multi-digit value instead of N taps. Clearing the typed value (or
// decrementing below 0) deletes the row via onReset, same "no row = nothing
// recorded" invariant service_manpower_actuals' own migration documents.
function ManpowerActualStepper({label, value, onCommit, onReset}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value===undefined||value===null ? "" : String(value));
  const hasValue = value!==undefined && value!==null;
  const n = hasValue ? value : 0;
  function commitDraft(){
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed==="") { onReset(); return; }
    onCommit(Math.max(0, Math.round(+trimmed) || 0));
  }
  return (
    <div style={{display:"flex",alignItems:"center",gap:6}}>
      <span style={{fontFamily:K.fontBody,fontSize:10.5,fontWeight:700,color:K.textMuted,textTransform:"uppercase",letterSpacing:0.3,minWidth:44}}>{label}</span>
      <button type="button" onClick={()=>{ if(!hasValue||n<=0) return; if(n<=1) onReset(); else onCommit(n-1); }}
        disabled={!hasValue||n<=0} aria-label={`Decrease ${label}`}
        style={{width:34,height:34,borderRadius:K.rSm,border:`1px solid ${K.line}`,background:K.surface,
          color:hasValue&&n>0?K.text:K.textFaint,fontSize:17,fontWeight:700,cursor:hasValue&&n>0?"pointer":"default",flexShrink:0}}>−</button>
      {editing ? (
        <input type="number" autoFocus value={draft} placeholder="0"
          onChange={e=>setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={e=>{ if(e.key==="Enter") commitDraft(); if(e.key==="Escape") setEditing(false); }}
          style={{width:48,height:34,textAlign:"center",fontFamily:K.fontBody,fontSize:15,fontWeight:700,
            color:K.text,border:`1.5px solid ${K.accent}`,borderRadius:K.rSm,outline:"none",flexShrink:0}} />
      ) : (
        <span onClick={()=>{ setDraft(hasValue?String(value):""); setEditing(true); }}
          style={{width:48,height:34,display:"flex",alignItems:"center",justifyContent:"center",borderRadius:K.rSm,cursor:"pointer",flexShrink:0,
            fontFamily:K.fontBody,fontSize:15,fontWeight:700,color:hasValue?K.accent:K.textFaint,
            background:hasValue?K.accentSoft:K.surfaceAlt,border:`1px solid ${hasValue?K.accentBorder:K.line}`}}>
          {hasValue?value:"–"}
        </span>
      )}
      <button type="button" onClick={()=>onCommit(n+1)} aria-label={`Increase ${label}`}
        style={{width:34,height:34,borderRadius:K.rSm,border:`1px solid ${K.accentBorder}`,background:K.accentSoft,
          color:K.accent,fontSize:17,fontWeight:700,cursor:"pointer",flexShrink:0}}>+</button>
    </div>
  );
}

// A particular only NEEDS an actual for a role the plan actually called for —
// e.g. a particular planned at 5W·0C doesn't need a Captain entry to count as
// "recorded". Shared by the completion check and the collapsed-row summary.
function manpowerRowComplete(row, actual) {
  const a = actual || {};
  const needWaiter = row.waiter > 0;
  const needCaptain = row.captain > 0;
  if (!needWaiter && !needCaptain) return true;
  return (!needWaiter || (a.waiter !== undefined && a.waiter !== null))
      && (!needCaptain || (a.captain !== undefined && a.captain !== null));
}
function manpowerActualSummary(row, actual) {
  const a = actual || {};
  const parts = [];
  if (row.waiter > 0 || (a.waiter !== undefined && a.waiter !== null)) parts.push(`${a.waiter ?? 0}W`);
  if (row.captain > 0 || (a.captain !== undefined && a.captain !== null)) parts.push(`${a.captain ?? 0}C`);
  return parts.length ? parts.join(' · ') : '0';
}

// The "Record Actual Headcount" entry screen itself — a one-row-open-at-a-
// time checklist rather than every particular's steppers shown at once: a
// progress ring up top ("5 of 13 recorded"), each particular collapsed to a
// single tappable row (a filled pill once recorded, a dashed "Tap to enter"
// pill until then), and tapping one expands it in place into the Waiter/
// Captain steppers. Finishing the roles a particular's plan actually calls
// for auto-collapses it and opens the next unrecorded one, so working the
// list feels like a checklist rather than a form.
// `openKey` is local component state (not lifted into DeptView) specifically
// so a `key={selected.id}` at the call site resets it for free on function
// switch — the same fix the stepper cells themselves needed after the
// adversarial review caught stale state surviving a switch via a missing key.
function ManpowerChecklist({rows, actuals, totals, onCommitActual, onResetActual, T2}) {
  const firstIncomplete = rows.find(r => !manpowerRowComplete(r, actuals[r.key]));
  const [openKey, setOpenKey] = useState(firstIncomplete ? firstIncomplete.key : null);
  // The auto-advance below fires on a delay so the user sees the committed
  // number before the row collapses. If they manually tap a different row in
  // that window, the queued advance must not later override their choice —
  // every manual open/close goes through openRow(), which cancels it first.
  const advanceTimerRef = useRef(null);
  useEffect(() => () => { if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current); }, []);
  function openRow(key) {
    if (advanceTimerRef.current) { clearTimeout(advanceTimerRef.current); advanceTimerRef.current = null; }
    setOpenKey(key);
  }

  const doneCount = rows.filter(r => manpowerRowComplete(r, actuals[r.key])).length;
  const actualTotals = rows.reduce((acc, row) => {
    const a = actuals[row.key] || {};
    acc.waiter += (+a.waiter) || 0;
    acc.captain += (+a.captain) || 0;
    return acc;
  }, {waiter: 0, captain: 0});
  const frac = rows.length ? doneCount / rows.length : 0;
  const circumference = 69.1; // 2π·11, the ring's radius below
  const dashOffset = circumference * (1 - frac);

  function advanceAfterCommit(row, role, n) {
    onCommitActual(row.key, role, n);
    const updated = {...(actuals[row.key] || {}), [role]: n};
    if (!manpowerRowComplete(row, updated)) return;
    const idx = rows.findIndex(r => r.key === row.key);
    let nextKey = null;
    for (let i = 1; i <= rows.length; i++) {
      const cand = rows[(idx + i) % rows.length];
      if (cand.key === row.key) continue;
      if (!manpowerRowComplete(cand, actuals[cand.key])) { nextKey = cand.key; break; }
    }
    if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    advanceTimerRef.current = setTimeout(() => { advanceTimerRef.current = null; setOpenKey(nextKey); }, 450);
  }

  return (
    <div style={{border:`1px solid ${K.accentBorder}`,borderRadius:K.rLg,background:K.accentSoft+"40",overflow:"hidden"}}>
      <div style={{display:"flex",alignItems:"center",gap:9,padding:"9px 12px",background:K.surface,borderBottom:`1px solid ${K.lineSoft}`}}>
        <svg width={28} height={28} viewBox="0 0 28 28" style={{flexShrink:0,display:"block"}}>
          <circle cx={14} cy={14} r={11} fill="none" stroke={K.accentSoft} strokeWidth={4} />
          <circle cx={14} cy={14} r={11} fill="none" stroke={K.accent} strokeWidth={4}
            strokeDasharray={circumference} strokeDashoffset={dashOffset} strokeLinecap="round"
            transform="rotate(-90 14 14)" style={{transition:"stroke-dashoffset .3s ease"}} />
        </svg>
        <div style={{minWidth:0}}>
          <div style={{fontFamily:K.fontBody,fontSize:12.5,fontWeight:700,color:K.text}}>{doneCount} {T2("of")} {rows.length} {T2("recorded")}</div>
          <div style={{fontFamily:K.fontBody,fontSize:10,color:K.textMuted}}>
            {actualTotals.waiter}W · {actualTotals.captain}C {T2("so far")} · {T2("planned")} {totals.waiter}W · {totals.captain}C
          </div>
        </div>
      </div>

      <div>
        {rows.map((row, ri) => {
          const actual = actuals[row.key] || {};
          const complete = manpowerRowComplete(row, actual);
          const isOpen = openKey === row.key;
          if (!isOpen) {
            return (
              <div key={row.key} onClick={()=>openRow(row.key)} role="button" tabIndex={0}
                style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,cursor:"pointer",minHeight:30,
                  padding:"6px 12px",background:ri%2===1?"rgba(255,255,255,0.55)":"transparent",borderTop:ri?`1px solid ${K.surface}`:"none"}}>
                <div style={{fontFamily:K.fontBody,fontSize:12,color:K.text,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",minWidth:0}}>
                  <b>{T2(row.label)}</b> <span style={{fontSize:10.5,color:K.textFaint,fontWeight:500}}>{row.waiter}W · {row.captain}C</span>
                </div>
                {complete ? (
                  <span style={{display:"inline-flex",alignItems:"center",gap:3,fontSize:10.5,fontWeight:700,padding:"2px 8px",borderRadius:999,flexShrink:0,
                    background:K.accentSoft,color:K.accent,border:`1px solid ${K.accentBorder}`}}>{manpowerActualSummary(row, actual)} ✓</span>
                ) : (
                  <span style={{display:"inline-flex",alignItems:"center",gap:3,fontSize:10.5,fontWeight:700,padding:"2px 8px",borderRadius:999,flexShrink:0,
                    color:K.textFaint,border:`1.5px dashed ${K.lineStrong}`}}>{T2("Tap to enter")}</span>
                )}
              </div>
            );
          }
          return (
            <div key={row.key} style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",
              padding:"8px 12px",background:K.surface,borderTop:ri?`1px solid ${K.surface}`:"none"}}>
              <div style={{fontFamily:K.fontBody,fontSize:12,color:K.accent,whiteSpace:"nowrap",flexShrink:0}}>
                <b>{T2(row.label)}</b> <span style={{fontSize:10.5,color:K.textFaint,fontWeight:500}}>{row.waiter}W · {row.captain}C</span>
              </div>
              <div style={{display:"flex",gap:14,flexWrap:"wrap",flexShrink:0}}>
                <ManpowerActualStepper label={T2("Waiter")} value={actual.waiter}
                  onCommit={(n)=>advanceAfterCommit(row, 'waiter', n)}
                  onReset={()=>onResetActual(row.key, 'waiter')} />
                <ManpowerActualStepper label={T2("Captain")} value={actual.captain}
                  onCommit={(n)=>advanceAfterCommit(row, 'captain', n)}
                  onReset={()=>onResetActual(row.key, 'captain')} />
              </div>
              <button type="button" onClick={()=>openRow(null)} aria-label={T2("Collapse")}
                style={{width:24,height:24,borderRadius:999,border:`1px solid ${K.line}`,background:K.surfaceAlt,color:K.textMuted,fontSize:12,flexShrink:0,marginLeft:"auto"}}>✕</button>
            </div>
          );
        })}
      </div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"6px 12px",borderTop:`1px solid ${K.lineSoft}`,background:K.surface}}>
        <span style={{fontFamily:K.fontBody,fontSize:12,fontWeight:700,color:K.text}}>{T2("Total")}</span>
        <span style={{fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:K.accent}}>{actualTotals.waiter}W · {actualTotals.captain}C</span>
      </div>
    </div>
  );
}

// A typeable count field for the Vendor Requirement panel below — a real
// <input type="number"> at all times (no click-to-edit step first, unlike
// ManpowerActualStepper's own number field) so a larger headcount can just
// be typed instead of tapped out one "+" at a time, with the +/- buttons
// kept alongside for a quick single-step nudge. `toneColor`/`toneBorder`
// tint the input to match whichever Planned/Actual block it sits in.
function VendorCountInput({label, value, onCommit, onReset, toneColor, toneBorder}) {
  const hasValue = value!==undefined && value!==null;
  const syncedStr = hasValue ? String(value) : "";
  const [draft, setDraft] = useState(syncedStr);
  const [focused, setFocused] = useState(false);
  // Tracks the string `draft` was last synced from, so a blur with no real
  // edit is a no-op instead of a round-trip write -- otherwise focusing the
  // field, waiting (while a concurrent tablet commits a different value via
  // realtime, which this skips resyncing into `draft` while focused so it
  // doesn't clobber live typing), then blurring untouched would silently
  // commit the stale pre-focus number over whatever just landed. Caught by
  // adversarial review.
  const lastSyncedRef = useRef(syncedStr);
  useEffect(()=>{ if(!focused){ setDraft(syncedStr); lastSyncedRef.current = syncedStr; } }, [syncedStr, focused]);
  const n = hasValue ? value : 0;
  function commitDraft(raw){
    const trimmed = raw.trim();
    if (trimmed===lastSyncedRef.current) return;
    if (trimmed==="") { onReset(); return; }
    const parsed = Math.max(0, Math.round(+trimmed) || 0);
    onCommit(parsed);
    setDraft(String(parsed));
  }
  return (
    <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:3}}>
      <span style={{fontFamily:K.fontBody,fontSize:9,fontWeight:700,color:K.textMuted,textTransform:"uppercase",letterSpacing:0.3}}>{label}</span>
      <div style={{display:"flex",alignItems:"center",gap:5}}>
        <button type="button" onClick={()=>{ if(!hasValue||n<=0) return; if(n<=1) onReset(); else onCommit(n-1); }}
          disabled={!hasValue||n<=0} aria-label={`Decrease ${label}`}
          style={{width:22,height:22,borderRadius:6,border:`1px solid ${K.line}`,background:K.surface,
            color:hasValue&&n>0?K.textBody:K.textFaint,fontSize:13,fontWeight:700,cursor:hasValue&&n>0?"pointer":"default",flexShrink:0}}>−</button>
        <input type="number" inputMode="numeric" min={0} className="kh-numinput" value={draft} placeholder="0" aria-label={label}
          onFocus={()=>setFocused(true)}
          onChange={e=>setDraft(e.target.value)}
          onBlur={e=>{ setFocused(false); commitDraft(e.target.value); }}
          onKeyDown={e=>{ if(e.key==="Enter") e.currentTarget.blur(); }}
          style={{width:36,height:26,textAlign:"center",fontFamily:K.fontBody,fontSize:13.5,fontWeight:700,
            color:toneColor,border:`1px solid ${toneBorder}`,borderRadius:6,background:K.surface,outline:"none"}} />
        <button type="button" onClick={()=>onCommit(n+1)} aria-label={`Increase ${label}`}
          style={{width:22,height:22,borderRadius:6,border:`1px solid ${K.line}`,background:K.surface,
            color:K.textBody,fontSize:13,fontWeight:700,cursor:"pointer",flexShrink:0}}>+</button>
      </div>
    </div>
  );
}

// Service Manpower Plan's "Vendor Requirement" — every outside vendor in
// the master list (service_vendors, see Access Manager → Masters →
// Service Manpower Baselines → Vendors) shown as a standing row, Planned
// vs Actual Waiter/Captain per vendor. A vendor with no saved row for this
// event just reads as zero/blank — committing any field for it upserts a
// new row on the fly (see useVendorRequirementsTable's updateField), so
// there's no separate "add vendor" step: every vendor is always here,
// ready to fill in. Uses VendorCountInput (above) for every number
// (Planned included) — there's no computed baseline to fall back to for a
// vendor pick the way the particular-level plan has, so Planned is exactly
// as "pure manual, dash until set" as Actual already is.
//
// `onRemove` still matters even though every vendor is always shown: it's
// the only way to delete the underlying event_vendor_requirements row once
// one exists (event_vendor_requirements.vendor_id is `on delete restrict`
// against service_vendors — see that migration's own comment — so a vendor
// that's ever had a field committed on any event can otherwise never be
// deleted from the master list again). Only rendered once a row actually
// exists, so an untouched vendor (nothing to clear) doesn't show it.
function VendorRequirementPanel({vendors, reqsForEvent, onCommitField, onRemove, T2}) {
  const [search, setSearch] = useState("");
  const allRows = (vendors||[]).slice().sort((a,b)=>(a.name||"").localeCompare(b.name||"")).map(v=>({
    vendor: v,
    hasRow: !!((reqsForEvent||{})[v.id]),
    ...( (reqsForEvent||{})[v.id] || {planned_waiter:0, planned_captain:0, actual_waiter:null, actual_captain:null} ),
  }));
  const totals = allRows.reduce((acc,r)=>{
    acc.plannedWaiter += (+r.planned_waiter)||0;
    acc.plannedCaptain += (+r.planned_captain)||0;
    acc.actualWaiter += (+r.actual_waiter)||0;
    acc.actualCaptain += (+r.actual_captain)||0;
    return acc;
  }, {plannedWaiter:0, plannedCaptain:0, actualWaiter:0, actualCaptain:0});
  const term = search.trim().toLowerCase();
  const rows = term ? allRows.filter(r=>(r.vendor.name||"").toLowerCase().includes(term)) : allRows;

  return (
    <div style={{border:`1px solid ${K.line}`,borderRadius:K.rLg,background:K.surface,overflow:"hidden"}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"10px 14px",borderBottom:`1px solid ${K.lineSoft}`,background:K.surfaceAlt,flexWrap:"wrap"}}>
        <span style={{fontFamily:K.fontBody,fontSize:10.5,fontWeight:700,color:K.textFaint,textTransform:"uppercase",letterSpacing:0.4}}>{T2("Vendor")}</span>
        <span style={{fontFamily:K.fontBody,fontSize:11,color:K.textMuted}}>
          {T2("Planned")} <b style={{color:K.text,fontWeight:700}}>{totals.plannedWaiter}W · {totals.plannedCaptain}C</b> &nbsp;·&nbsp; {T2("Actual")} <b style={{color:K.text,fontWeight:700}}>{totals.actualWaiter}W · {totals.actualCaptain}C</b>
        </span>
      </div>
      <div style={{padding:"12px 12px 0"}}>
        <div style={{display:"flex",alignItems:"center",gap:8,background:K.surface,border:`1px solid ${K.line}`,borderRadius:K.rSm,padding:"8px 12px",marginBottom:12}}>
          <Icon name="search" size={15} color={K.textFaint}/>
          <input type="text" value={search} onChange={e=>setSearch(e.target.value)} placeholder={T2("Search vendor…")}
            style={{flex:1,minWidth:0,border:"none",outline:"none",background:"transparent",fontFamily:K.fontBody,fontSize:13,color:K.text}} />
        </div>
      </div>
      <div style={{padding:"0 12px 12px"}}>
        {rows.length===0&&(
          <div style={{padding:"20px 12px",textAlign:"center",fontFamily:K.fontBody,fontSize:12.5,color:K.textFaint,fontStyle:"italic"}}>
            {T2("No vendor matches")} “{search}”.
          </div>
        )}
        {rows.map((row)=>{
          const vendor = row.vendor;
          const initial = (vendor.name||"?").trim().charAt(0).toUpperCase();
          return (
            <div key={vendor.id} style={{border:`1px solid ${K.line}`,borderRadius:K.rMd,background:K.surface,padding:"12px 14px",marginBottom:10,boxShadow:"0 1px 2px rgba(17,28,51,.05)"}}>
              <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:12}}>
                <span style={{width:32,height:32,borderRadius:K.rSm,background:K.accentSoft,color:K.accent,display:"flex",alignItems:"center",justifyContent:"center",fontFamily:K.fontBody,fontWeight:700,fontSize:13.5,flexShrink:0}}>{initial}</span>
                <div style={{minWidth:0,flex:1}}>
                  <div style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.text}}>{vendor.name}</div>
                  {vendor.contact_number&&<div style={{fontFamily:K.fontBody,fontSize:11,color:K.textMuted,marginTop:1}}>📞 {vendor.contact_number}</div>}
                </div>
                {row.hasRow&&(
                  <button type="button" onClick={()=>onRemove(vendor.id)} title={T2("Clear this vendor's counts for this function")} className="kh-tapmin"
                    style={{border:`1px solid ${K.line}`,borderRadius:999,background:K.surfaceAlt,color:K.textMuted,fontSize:11,padding:"4px 9px",flexShrink:0,whiteSpace:"nowrap"}}>{T2("Clear")}</button>
                )}
              </div>
              <div style={{display:"flex",gap:0}}>
                <div style={{flex:1,borderRadius:K.rSm,background:K.accentSoft,padding:"9px 12px"}}>
                  <div style={{display:"flex",alignItems:"center",gap:5,fontFamily:K.fontBody,fontSize:10,fontWeight:700,color:K.accent,textTransform:"uppercase",letterSpacing:0.4,marginBottom:8}}>
                    <span style={{width:6,height:6,borderRadius:999,background:K.accent}}/>{T2("Planned")}
                  </div>
                  <div style={{display:"flex",gap:16}}>
                    <VendorCountInput label={T2("Waiter")} value={row.planned_waiter} toneColor={K.accent} toneBorder={K.accentBorder}
                      onCommit={(n)=>onCommitField(vendor.id,'planned_waiter',n)}
                      onReset={()=>onCommitField(vendor.id,'planned_waiter',0)} />
                    <VendorCountInput label={T2("Captain")} value={row.planned_captain} toneColor={K.accent} toneBorder={K.accentBorder}
                      onCommit={(n)=>onCommitField(vendor.id,'planned_captain',n)}
                      onReset={()=>onCommitField(vendor.id,'planned_captain',0)} />
                  </div>
                </div>
                <div style={{flex:1,borderRadius:K.rSm,background:K.tealBg,padding:"9px 12px",marginLeft:12}}>
                  <div style={{display:"flex",alignItems:"center",gap:5,fontFamily:K.fontBody,fontSize:10,fontWeight:700,color:K.teal,textTransform:"uppercase",letterSpacing:0.4,marginBottom:8}}>
                    <span style={{width:6,height:6,borderRadius:999,background:K.teal}}/>{T2("Actual")}
                  </div>
                  <div style={{display:"flex",gap:16}}>
                    <VendorCountInput label={T2("Waiter")} value={row.actual_waiter} toneColor={K.teal} toneBorder={K.tealBorder}
                      onCommit={(n)=>onCommitField(vendor.id,'actual_waiter',n)}
                      onReset={()=>onCommitField(vendor.id,'actual_waiter',null)} />
                    <VendorCountInput label={T2("Captain")} value={row.actual_captain} toneColor={K.teal} toneBorder={K.tealBorder}
                      onCommit={(n)=>onCommitField(vendor.id,'actual_captain',n)}
                      onReset={()=>onCommitField(vendor.id,'actual_captain',null)} />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Service Manpower Plan's "Planned" (service_manpower_overrides) and
// "Actual" (service_manpower_actuals) columns are two independent tables
// with the exact same shape and the exact same boot-load/merge/realtime/
// persist/reset behavior (one row per overridden-or-recorded event/
// particular/role cell, no row meaning "nothing recorded" — see either
// migration's own comment). Factored into one hook once a second table
// needed the same ~70 lines the first one already had, rather than
// copy-pasting them. `active` and `evIds` mirror dept_checks'/svcOverrides'
// own "only (re)fetch ids not already loaded, merge loaded under local"
// pattern elsewhere in this file.
function useManpowerCellTable({table, active, evIds, currentUser, loadFailMsg, saveFailMsg, resetFailMsg}) {
  const [data, setData] = useState({});
  const warnedRef = useRef(false);
  const loadedRef = useRef(new Set());
  useEffect(()=>{
    if(!active) return;
    const ids = evIds ? evIds.split(',') : [];
    const missing = ids.filter(id=>!loadedRef.current.has(id));
    if(missing.length===0) return;
    let cancelled = false;
    supabase.from(table).select('event_id, particular_key, role, value').in('event_id', missing)
      .then(({data: rows, error})=>{
        if(cancelled) return;
        if(error){
          console.error(`[DeptView] ${table} load failed:`, error);
          if(!warnedRef.current){ warnedRef.current = true; alert(loadFailMsg); }
          return;
        }
        missing.forEach(id=>loadedRef.current.add(id));
        const loaded = {};
        (rows||[]).forEach(r=>{
          if(!loaded[r.event_id]) loaded[r.event_id] = {};
          if(!loaded[r.event_id][r.particular_key]) loaded[r.event_id][r.particular_key] = {};
          loaded[r.event_id][r.particular_key][r.role] = r.value;
        });
        setData(p=>{
          const next = {...p};
          Object.keys(loaded).forEach(evId=>{ next[evId] = {...loaded[evId], ...(p[evId]||{})}; });
          return next;
        });
      });
    return ()=>{ cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, evIds]);
  useEffect(()=>{
    if(!supabase) return;
    const chan = supabase.channel(`${table.replace(/_/g,'-')}-rt`)
      .on('postgres_changes', { event: '*', schema: 'public', table }, (payload)=>{
        const row = payload.new && Object.keys(payload.new).length ? payload.new : payload.old;
        if(!row || !row.event_id || !row.particular_key || !row.role) return;
        setData(p=>{
          const next = {...p};
          const evOv = {...(next[row.event_id]||{})};
          const partOv = {...(evOv[row.particular_key]||{})};
          if(payload.eventType==='DELETE') delete partOv[row.role];
          else partOv[row.role] = payload.new.value;
          evOv[row.particular_key] = partOv;
          next[row.event_id] = evOv;
          return next;
        });
      })
      .subscribe();
    return ()=>{ supabase.removeChannel(chan); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);
  function persist(evId, particularKey, role, value){
    setData(p=>{
      const next = {...p};
      const evOv = {...(next[evId]||{})};
      evOv[particularKey] = {...(evOv[particularKey]||{}), [role]: value};
      next[evId] = evOv;
      return next;
    });
    dbUpsert(table, {
      event_id: evId, particular_key: particularKey, role, value,
      updated_by: currentUser?.staff_id || currentUser?.id || null,
      updated_at: new Date().toISOString(),
    }, 'event_id,particular_key,role').catch(e=>{
      console.error(`[DeptView] ${table} persist failed:`, particularKey, role, e);
      alert(saveFailMsg + ' ' + (e.message||e));
    });
  }
  function reset(evId, particularKey, role){
    setData(p=>{
      const next = {...p};
      if(!next[evId]) return p;
      const evOv = {...next[evId]};
      const partOv = {...(evOv[particularKey]||{})};
      delete partOv[role];
      evOv[particularKey] = partOv;
      next[evId] = evOv;
      return next;
    });
    supabase.from(table).delete()
      .eq('event_id', evId).eq('particular_key', particularKey).eq('role', role)
      .then(({error})=>{
        if(error){
          console.error(`[DeptView] ${table} reset failed:`, particularKey, role, error);
          alert(resetFailMsg + ' ' + (error.message||error));
        }
      });
  }
  return [data, persist, reset];
}

// Service Manpower Plan's "Vendor Requirement" — per-function, which
// outside vendors (service_vendors) are being asked to supply Waiters/
// Captains, how many were Planned from each, and how many Actually showed
// up. Unlike useManpowerCellTable above (one row per overridden/recorded
// particular+role CELL, because there are many particulars sharing one
// plan), a vendor requirement's natural grain is one row per (event,
// vendor) — Planned and Actual both live on that same row (see
// event_vendor_requirements' own migration comment for why). Keyed the
// same shape as useManpowerCellTable's `data` for consistency: event_id ->
// vendor_id -> row.
function useVendorRequirementsTable({active, evIds, currentUser, loadFailMsg, saveFailMsg}) {
  const [data, setData] = useState({});
  const warnedRef = useRef(false);
  const loadedRef = useRef(new Set());
  useEffect(()=>{
    if(!active) return;
    const ids = evIds ? evIds.split(',') : [];
    const missing = ids.filter(id=>!loadedRef.current.has(id));
    if(missing.length===0) return;
    let cancelled = false;
    supabase.from('event_vendor_requirements').select('*').in('event_id', missing)
      .then(({data: rows, error})=>{
        if(cancelled) return;
        if(error){
          console.error('[DeptView] event_vendor_requirements load failed:', error);
          if(!warnedRef.current){ warnedRef.current = true; alert(loadFailMsg); }
          return;
        }
        missing.forEach(id=>loadedRef.current.add(id));
        const loaded = {};
        (rows||[]).forEach(r=>{
          if(!loaded[r.event_id]) loaded[r.event_id] = {};
          loaded[r.event_id][r.vendor_id] = r;
        });
        setData(p=>{
          const next = {...p};
          Object.keys(loaded).forEach(evId=>{ next[evId] = {...loaded[evId], ...(p[evId]||{})}; });
          return next;
        });
      });
    return ()=>{ cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, evIds]);
  useEffect(()=>{
    if(!supabase) return;
    const chan = supabase.channel('event-vendor-requirements-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_vendor_requirements' }, (payload)=>{
        const row = payload.new && Object.keys(payload.new).length ? payload.new : payload.old;
        if(!row || !row.event_id || !row.vendor_id) return;
        setData(p=>{
          const next = {...p};
          const evRows = {...(next[row.event_id]||{})};
          if(payload.eventType==='DELETE') delete evRows[row.vendor_id];
          else evRows[row.vendor_id] = payload.new;
          next[row.event_id] = evRows;
          return next;
        });
      })
      .subscribe();
    return ()=>{ supabase.removeChannel(chan); };
  }, []);
  // Both of these upsert (never a plain insert/update) on the table's own
  // (event_id, vendor_id) unique constraint — addVendor's insert and a
  // Planned/Actual stepper tap can otherwise race (tap a stepper right
  // after adding a vendor, before the insert's own round-trip has
  // committed): a plain `.update().eq(...)` would match zero rows and
  // silently no-op, then get visibly overwritten back to 0 moments later
  // when the insert's response finally arrives. Upserting either way
  // self-heals regardless of which request actually lands first — and a
  // partial-column upsert (only the columns in the payload) only touches
  // what it's given, leaving every other column (and a concurrent peer
  // tablet's own in-flight field) alone. Caught by adversarial review.
  function addVendor(evId, vendorId){
    const row = { event_id: evId, vendor_id: vendorId, planned_waiter: 0, planned_captain: 0, actual_waiter: null, actual_captain: null };
    setData(p=>({...p, [evId]: {...(p[evId]||{}), [vendorId]: {...row, id: null}}}));
    supabase.from('event_vendor_requirements').upsert({
      event_id: evId, vendor_id: vendorId,
      updated_by: currentUser?.staff_id || currentUser?.id || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'event_id,vendor_id', ignoreDuplicates: false }).select().then(({data: rows, error})=>{
      if(error){
        console.error('[DeptView] event_vendor_requirements add failed:', error);
        alert(saveFailMsg + ' ' + (error.message||error));
        setData(p=>{ const next = {...p}; const evRows = {...(next[evId]||{})}; delete evRows[vendorId]; next[evId] = evRows; return next; });
        return;
      }
      const saved = rows && rows[0];
      if(saved) setData(p=>({...p, [evId]: {...(p[evId]||{}), [vendorId]: saved}}));
    });
  }
  function updateField(evId, vendorId, field, value){
    setData(p=>{
      const next = {...p};
      const evRows = {...(next[evId]||{})};
      evRows[vendorId] = {...(evRows[vendorId]||{}), [field]: value};
      next[evId] = evRows;
      return next;
    });
    supabase.from('event_vendor_requirements').upsert({
      event_id: evId, vendor_id: vendorId, [field]: value,
      updated_by: currentUser?.staff_id || currentUser?.id || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'event_id,vendor_id', ignoreDuplicates: false }).then(({error})=>{
      if(error){
        console.error('[DeptView] event_vendor_requirements update failed:', field, error);
        alert(saveFailMsg + ' ' + (error.message||error));
      }
    });
  }
  function removeVendor(evId, vendorId){
    setData(p=>{ const next = {...p}; const evRows = {...(next[evId]||{})}; delete evRows[vendorId]; next[evId] = evRows; return next; });
    supabase.from('event_vendor_requirements').delete().eq('event_id', evId).eq('vendor_id', vendorId).then(({error})=>{
      if(error){
        console.error('[DeptView] event_vendor_requirements remove failed:', error);
        alert(saveFailMsg + ' ' + (error.message||error));
      }
    });
  }
  return [data, addVendor, updateField, removeVendor];
}

function DeptView({events, kitchenTracking, setKitchenTracking, lang="en", setLang, onSelectDept, onLogout, currentUser, forceDept, empDb, setEmpDb, allocRules={}, setAllocRules}) {
  const T2 = s => T(s, lang);
  const [selDept, setSelDept] = useState(forceDept||null);
  const [deptTab, setDeptTab] = useState(null); // null = auto-pick first tab
  const isMobile = useIsMobile();
  const [time, setTime] = useState(new Date());
  const [crockChecks, setCrockChecks] = useState({});
  const [bevChecks, setBevChecks] = useState({});
  const [fruitChecks, setFruitChecks] = useState({});
  const [expandedDish, setExpandedDish] = useState(null);
  const [bevTick, setBevTick] = useState(0);
  const [vehStatus, setVehStatus] = useState({});
  const [loadChecks, setLoadChecks] = useState({});
  const [selOdcId, setSelOdcId] = useState(null);
  useEffect(()=>{const t2=setInterval(()=>setBevTick(k=>k+1),1000);return()=>clearInterval(t2);},[]);
  const [odcChecks, setOdcChecks] = useState({});
  // Every checklist above used to live only in useState — ticked items were
  // lost on refresh/logout and invisible to any other tablet. One row per
  // checked item in `dept_checks` (event_id, dept, item_key) means a toggle
  // is always a single-row upsert, never a whole-event JSON blob to
  // reconstruct (the whitelist/stale-overwrite bug class this app keeps
  // getting bitten by elsewhere). `timestamptz` here is a genuine moment in
  // time, not a date-only value, so toISOString() is the right call —
  // unlike the date-only strings CLAUDE.md's localDateStr() rule is about.
  const deptChecksWarnedRef = useRef(false);
  function persistCheck(evId, dept, itemKey, value) {
    dbUpsert('dept_checks', {
      event_id: evId, dept, item_key: itemKey, value,
      updated_by: currentUser?.staff_id || currentUser?.id || null,
      updated_at: new Date().toISOString(),
    }, 'event_id,dept,item_key').catch(e => {
      console.error('[DeptView] persistCheck failed:', dept, itemKey, e);
      if (!deptChecksWarnedRef.current) {
        deptChecksWarnedRef.current = true;
        alert(T2('Could not save that checklist item — check your connection.') + ' ' + (e.message || e));
      }
    });
  }
  // Service > Manpower Plan's baseline cache — profile_key -> the saved
  // { pax_breakpoints, values } row from service_manpower_baselines (see
  // ServiceManpowerBaselineConfig.jsx, the admin editor that writes it, and
  // src/lib/serviceManpowerPlan.js's computeServiceManpowerPlan, the pure
  // function that turns one of these rows + a function's pax into its
  // Waiter/Captain plan). null = not loaded yet, {} once loaded (even if
  // empty) — lifted to top level and gated on selDept only (not activeTab,
  // which isn't computed until after this component's early returns); a hook
  // can't live inside the per-tab block this feature renders from without
  // risking React's "rendered more/fewer hooks than previous render" crash
  // on a tab switch (the exact bug the old Staff Allocation tab this one
  // replaces used to hit — see its admin-rule-editor hooks, removed here).
  const [svcBaselines, setSvcBaselines] = useState(null);
  const [svcBaselinesErr, setSvcBaselinesErr] = useState("");
  const [expandedSvcEvId, setExpandedSvcEvId] = useState(null);
  useEffect(()=>{
    if(selDept!=="service") return;
    if(svcBaselines!==null) return;
    let cancelled = false;
    supabase.from('service_manpower_baselines').select('*').then(({data,error})=>{
      if(cancelled) return;
      if(error){ setSvcBaselinesErr(error.message||String(error)); setSvcBaselines({}); return; }
      const byProfile = {};
      (data||[]).forEach(r=>{ byProfile[r.profile_key] = r; });
      setSvcBaselines(byProfile);
    });
    return ()=>{ cancelled = true; };
  }, [selDept, svcBaselines]);

  // Hoisted up from its original spot further down (with todayEvs/selEvs)
  // because the svcOverrides block right below needs selDate in scope —
  // declaring it after that block is a TDZ ReferenceError on every render,
  // not just a hook-order smell: selEvIdsForOverrides calls safeArr(events)
  // .filter(e=>e.date===selDate) itself, immediately, on the same render
  // pass, so selDate must already be initialized by the time this line runs.
  const [selDate, setSelDate] = useState(TODAY);

  // Service Manpower Plan's two per-cell manual-entry tables — Planned
  // (overrides on top of the computed plan) and Actual (what really showed
  // up, pure manual entry with no computed default at all). Keyed by
  // event_id -> particular_key -> {waiter,captain}; see useManpowerCellTable
  // above and either table's own migration for why "no row" means "nothing
  // recorded" rather than a null/sentinel value.
  const selEvIdsForOverrides = safeArr(events).filter(e=>e.date===selDate).map(e=>e.id).join(',');
  const svcOverridesActive = selDept==="service";
  const [svcOverrides, persistManpowerOverride, resetManpowerOverride] = useManpowerCellTable({
    table: 'service_manpower_overrides', active: svcOverridesActive, evIds: selEvIdsForOverrides, currentUser,
    loadFailMsg: T2('Could not load saved manpower overrides — showing computed values only.'),
    saveFailMsg: T2('Could not save that manpower override — check your connection.'),
    resetFailMsg: T2('Could not reset that manpower override — check your connection.'),
  });
  const [svcActuals, persistManpowerActual, resetManpowerActual] = useManpowerCellTable({
    table: 'service_manpower_actuals', active: svcOverridesActive, evIds: selEvIdsForOverrides, currentUser,
    loadFailMsg: T2('Could not load saved manpower actuals — showing nothing recorded.'),
    saveFailMsg: T2('Could not save that manpower actual — check your connection.'),
    resetFailMsg: T2('Could not clear that manpower actual — check your connection.'),
  });
  // Vendor Requirement — the outside-vendor roster (service_vendors, see
  // Access Manager → Masters → Service Manpower Baselines → Vendors) a
  // function is drawing Waiters/Captains from, with its own Planned vs
  // Actual per vendor. Master list loaded once per Service tab visit
  // (mirrors svcBaselines' own load-once pattern above); per-event rows
  // via useVendorRequirementsTable, same evIds scope as the overrides/
  // actuals tables above.
  const [svcVendors, setSvcVendors] = useState(null);
  const [svcVendorsErr, setSvcVendorsErr] = useState("");
  useEffect(()=>{
    if(selDept!=="service") return;
    if(svcVendors!==null) return;
    let cancelled = false;
    supabase.from('service_vendors').select('*').order('name').then(({data,error})=>{
      if(cancelled) return;
      if(error){ setSvcVendorsErr(error.message||String(error)); setSvcVendors([]); return; }
      setSvcVendors(data||[]);
    });
    return ()=>{ cancelled = true; };
  }, [selDept, svcVendors]);
  const [vendorReqs, , updateVendorReqField, removeVendorReq] = useVendorRequirementsTable({
    active: svcOverridesActive, evIds: selEvIdsForOverrides, currentUser,
    loadFailMsg: T2('Could not load saved vendor requirements — check your connection.'),
    saveFailMsg: T2('Could not save that vendor requirement — check your connection.'),
  });
  // Which function's "Menu by Section" view is open, if any — null when
  // closed. Holding the event id (not just a bool) means switching the
  // selected function while the modal is open can't show stale data under
  // a new header; MenuSectionChecklistModal itself re-fetches on event.id
  // change, but closing on switch is simpler than relying on that alone.
  const [menuByCategoryEv, setMenuByCategoryEv] = useState(null);
  // The print overlay is a separate piece of state (not just "print the
  // currently-open modal") so it can be closed independently — printing
  // doesn't have to leave the on-screen modal open behind it.
  const [menuByCategoryPrintEv, setMenuByCategoryPrintEv] = useState(null);
  useEffect(()=>{const t=setInterval(()=>setTime(new Date()),30000);return()=>clearInterval(t);},[]);
  useEffect(()=>{if(forceDept){setSelDept(forceDept);setDeptTab(null);}},[forceDept]);

  const todayEvs = safeArr(events).filter(e=>e.date===TODAY);
  // Service/Crockery/Beverages/Fruits Ops: a real date picker replacing the
  // old hardcoded "today" assumption, so staff can check/prep for any day,
  // not just today. Kitchen/Transport/ODC are untouched — they keep reading
  // todayEvs directly. D-1 Store Req tabs keep their own wider "any upcoming
  // function" scope (upcomingEvs below), since picking a day doesn't change
  // what hasn't happened yet. (selDate itself is declared further up now —
  // see the comment there.)
  const selEvs = safeArr(events).filter(e=>e.date===selDate);
  // Switching the date always re-picks the Manpower Plan's selected function
  // — the old selection almost never belongs to the new date's list. Defaults
  // to the first function on the new date (so the detail panel below the
  // rail always has something to show) rather than closing to nothing.
  useEffect(()=>{
    const evsOnDate = safeArr(events).filter(e=>e.date===selDate);
    setExpandedSvcEvId(evsOnDate.length>0 ? evsOnDate[0].id : null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selDate]);
  // events.menu is a KITCHEN-only mirror of the real event_items table (see
  // EventMenuBuilderView.jsx's mirrorKitchenMenu) — Beverage/Bakery/Fruits
  // selections never land in it at all. Beverages Ops needs the same
  // per-dept resolution EventMenuBuilderView uses, fetched per today's
  // event and cached by event id (undefined = not loaded yet, so the empty
  // state below doesn't flash before the fetch resolves).
  const [bevItemsByEv, setBevItemsByEv] = useState({});
  const selEvIds = selEvs.map(e=>e.id).join(',');
  // Re-fetches every time this tab (re)opens or the picked date changes —
  // deliberately NOT cached past that, since event_items can be edited from
  // Booked Functions' Items tab in another screen/session at any point, and a
  // permanent per-event-id cache would keep showing the pre-edit list (e.g. a
  // dish just added there) until a full page reload.
  useEffect(()=>{
    if(selDept!=="beverages") return;
    let cancelled = false;
    setBevItemsByEv({});
    selEvs.forEach(ev=>{
      getEventItemsByDept(ev).then(byDept=>{
        if(cancelled) return;
        setBevItemsByEv(p=>({...p, [ev.id]: byDept.bev||[]}));
      });
    });
    return ()=>{ cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selDept, selEvIds]);
  const tomorrowEvs = safeArr(events).filter(e=>e.date===TOMORROW);
  // Fruits' D-1 Store Req needs to cover today (edit a pick made late) and any
  // future function, not just tomorrow — the fruits actually needed can be
  // decided whenever, not on a strict D-1 cadence like kitchen prep.
  const upcomingEvs = safeArr(events).filter(e=>e.date>=TODAY).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));

  // Boot-load every checklist above from dept_checks. `selEvs` covers whatever
  // date is picked for Service/Crockery/Beverages (including a past date
  // being reviewed); `upcomingEvs` covers Fruits/ODC/Transport-loading, which
  // always look at today-or-later. service/crockery/transport_load/odc are
  // nested event_id -> item_key; beverages/fruits store the already-composite
  // `bk` string (e.g. "bev_<evId>_<idx>") directly as item_key, so they load
  // back flat with no parsing. Loaded data is the base; any tap already made
  // THIS session (local state) wins over it, so a load that resolves after a
  // user has already started ticking doesn't stomp their taps.
  const deptChecksLoadedRef = useRef(new Set());
  const deptChecksLoadWarnedRef = useRef(false);
  const deptChecksEvIds = Array.from(new Set([...selEvs.map(e=>e.id), ...upcomingEvs.map(e=>e.id)])).join(',');
  // Single source of truth for "which setState owns this dept's checklist
  // data, and is it nested-by-event-id or flat" — the boot-load effect and
  // the realtime patch effect below both dispatch through this SAME table
  // instead of each hand-maintaining their own copy, so a future renamed or
  // added dept can't update one path while silently missing the other (the
  // same "one copy missed a fix" class KNOWN_ISSUES.md already documents
  // for menuArr()).
  const deptCheckSetters = {
    crockery: { setter: setCrockChecks, flat: false },
    transport_load: { setter: setLoadChecks, flat: false },
    odc: { setter: setOdcChecks, flat: false },
    beverages: { setter: setBevChecks, flat: true },
    fruits: { setter: setFruitChecks, flat: true },
  };
  function mergeDeptChecksRows(data){
    const nested = { crockery:{}, transport_load:{}, odc:{} };
    const flatBev = {}, flatFruit = {};
    (data||[]).forEach(r=>{
      if (r.dept==='beverages') { flatBev[r.item_key] = r.value; return; }
      if (r.dept==='fruits') { flatFruit[r.item_key] = r.value; return; }
      if (!nested[r.dept]) return;
      if (!nested[r.dept][r.event_id]) nested[r.dept][r.event_id] = {};
      nested[r.dept][r.event_id][r.item_key] = r.value;
    });
    return { nested, flatBev, flatFruit };
  }
  useEffect(()=>{
    const ids = deptChecksEvIds ? deptChecksEvIds.split(',') : [];
    const missing = ids.filter(id=>!deptChecksLoadedRef.current.has(id));
    if (missing.length===0) return;
    let cancelled = false;
    supabase.from('dept_checks').select('event_id, dept, item_key, value').in('event_id', missing)
      .then(({data, error})=>{
        if (cancelled) return;
        if (error) {
          // Marking these ids "loaded" here (as this used to, unconditionally)
          // meant a failed fetch was NEVER retried for the rest of the
          // session — every checklist for that event looked permanently
          // empty, with nothing in the UI to say the load had actually
          // failed rather than genuinely having nothing checked yet. Leaving
          // them out of deptChecksLoadedRef means the next time this effect
          // runs for any reason (switching the date picker, opening another
          // dept tab, a tab remount) retries them automatically.
          console.error('[DeptView] dept_checks load failed:', error);
          if (!deptChecksLoadWarnedRef.current) {
            deptChecksLoadWarnedRef.current = true;
            alert(T2('Could not load saved checklist state — showing nothing checked until this reloads. Switching tabs or the date picker will retry.'));
          }
          return;
        }
        missing.forEach(id=>deptChecksLoadedRef.current.add(id));
        const { nested, flatBev, flatFruit } = mergeDeptChecksRows(data);
        const flatByDept = { beverages: flatBev, fruits: flatFruit };
        const mergeNested = (loaded, local) => {
          const merged = {};
          Object.keys(loaded).forEach(evId=>{ merged[evId] = {...loaded[evId]}; });
          Object.keys(local).forEach(evId=>{ merged[evId] = {...(merged[evId]||{}), ...local[evId]}; });
          return merged;
        };
        Object.entries(deptCheckSetters).forEach(([dept, {setter, flat}])=>{
          if (flat) setter(p=>({...flatByDept[dept], ...p}));
          else setter(p=>mergeNested(nested[dept]||{}, p));
        });
      });
    return ()=>{ cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deptChecksEvIds]);
  // Realtime — dept_checks is one row per checked item (never a whole-blob
  // overwrite), so this never risks clobbering a concurrent tick the way a
  // blob-table merge would; it just keeps an already-open tab's state
  // current with whatever another tablet just ticked. Without this, two
  // tablets on the same Service/Crockery/ODC checklist never saw each
  // other's work until a reload.
  useEffect(()=>{
    if (!supabase) return;
    const chan = supabase.channel('dept-checks-rt')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dept_checks' }, (payload)=>{
        const row = payload.new && Object.keys(payload.new).length ? payload.new : payload.old;
        if (!row || !row.event_id || !row.dept || !row.item_key) return;
        const value = payload.eventType==='DELETE' ? undefined : payload.new.value;
        const entry = deptCheckSetters[row.dept];
        if (!entry) return;
        if (entry.flat) entry.setter(p=>({...p, [row.item_key]: value}));
        else entry.setter(p=>({...p, [row.event_id]: {...(p[row.event_id]||{}), [row.item_key]: value}}));
      })
      .subscribe();
    return ()=>{ supabase.removeChannel(chan); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  // Kitchen section names from Supabase recipe categories (replaces hardcoded SECTIONS)
  // Beverages gets its own dedicated Ops dept below, so it's excluded here —
  // otherwise its staff would double up under Kitchen's list too. Fruits has
  // no SOP recipe category at all (see sectionForDish/isFruitSelectionDish),
  // so it never appears in RECIPE_DB.cats and needs no exclusion here.
  const KITCHEN_SECTIONS = (RECIPE_DB.cats||[]).filter(c=>c.id!=='beverages').map(c=>c.name);

  // 6 Departments
  const DEPTS = [
    {id:"kitchen",name:"Kitchen",icon:"👨‍🍳",color:"#D4A843",bg:"#1E1A10",
      desc:"Food preparation across all sections",descHi:"सभी विभागों में भोजन तैयारी",
      sections:KITCHEN_SECTIONS, staffFilter:s=>KITCHEN_SECTIONS.includes(s.section)},
    {id:"service",name:"Service",icon:"🍽️",color:K.brand,bg:K.brandBg,
      desc:"Guest service, table setup, event coordination",descHi:"अतिथि सेवा, टेबल सेटअप, इवेंट समन्वय",
      sections:["Service"], staffFilter:s=>s.section==="Service"},
    {id:"crockery",name:"Crockery",icon:"🍶",color:"#8A70C8",bg:"#14101E",
      desc:"Plates, glasses, cutlery, chafing dishes",descHi:"प्लेट, ग्लास, कटलरी, चेफ़िंग डिश",
      sections:["Crockery"], staffFilter:s=>s.section==="Crockery"},
    {id:"beverages",name:"Beverages",icon:"🥤",color:"#50B0A0",bg:"#0E1E1A",
      desc:"Mocktails, juices, tea/coffee, water service",descHi:"मॉकटेल, जूस, चाय/कॉफी, पानी सेवा",
      sections:[], staffFilter:s=>s.section==="Beverages"},
    {id:"fruits",name:"Fruits",icon:"🍓",color:"#D97A3E",bg:"#241B10",
      desc:"Fruit counters, seasonal fruit stations, fresh-cut fruit service",descHi:"फल काउंटर, मौसमी फल स्टेशन",
      sections:[], staffFilter:s=>s.section==="Fruits"},
    {id:"transport",name:"Transportation",icon:"🚛",color:"#D4A843",bg:"#1A1610",
      desc:"Vehicle dispatch, loading, route management",descHi:"वाहन रवानगी, लोडिंग, मार्ग प्रबंधन",
      sections:["Transportation"], staffFilter:s=>s.section==="Transportation"},
    {id:"odc",name:"ODC - Outdoor Catering",icon:"🏕️",color:C.gold,bg:C.redBg,
      desc:"Full event execution at external venues",descHi:"बाहरी वेन्यू पर पूर्ण इवेंट निष्पादन",
      sections:["ODC"], staffFilter:s=>s.section==="ODC"},
  ];

  // Crockery items per pax
  const CROCKERY_ITEMS = [
    {name:"Dinner Plate 10\"",h:"डिनर प्लेट 10\"",perPax:1.2,icon:"🍽"},
    {name:"Quarter Plate 7\"",h:"क्वार्टर प्लेट 7\"",perPax:1,icon:"🍽"},
    {name:"Soup Bowl",h:"सूप बाउल",perPax:0.8,icon:"🥣"},
    {name:"Sweet Bowl",h:"मिठाई कटोरी",perPax:1,icon:"🍮"},
    {name:"Water Glass",h:"पानी ग्लास",perPax:1.5,icon:"🥛"},
    {name:"Juice Glass",h:"जूस ग्लास",perPax:0.8,icon:"🧃"},
    {name:"Mocktail Glass",h:"मॉकटेल ग्लास",perPax:0.5,icon:"🍹"},
    {name:"Tea Cup & Saucer",h:"चाय कप और सॉसर",perPax:0.6,icon:"☕"},
    {name:"Serving Spoon Large",h:"सर्विंग चम्मच बड़ा",perPax:0.05,icon:"🥄"},
    {name:"Serving Spoon Small",h:"सर्विंग चम्मच छोटा",perPax:0.08,icon:"🥄"},
    {name:"Chafing Dish Full",h:"चेफ़िंग डिश फुल",perPax:0.02,icon:"🍲"},
    {name:"Chafing Dish Half",h:"चेफ़िंग डिश हाफ",perPax:0.03,icon:"🍲"},
    {name:"Fork",h:"काँटा",perPax:1.2,icon:"🍴"},
    {name:"Spoon",h:"चम्मच",perPax:1.5,icon:"🥄"},
    {name:"Knife",h:"छुरी",perPax:0.5,icon:"🔪"},
    {name:"Napkin (Cloth)",h:"नैपकिन (कपड़ा)",perPax:1,icon:"🧻"},
    {name:"Table Cloth",h:"टेबल कवर",perPax:0.02,icon:"🧵"},
    {name:"Tray Round",h:"ट्रे गोल",perPax:0.03,icon:"🫕"},
    {name:"Water Jug",h:"पानी जग",perPax:0.05,icon:"🫗"},
  ];

  // ── DEPARTMENT SELECTOR ──
  if(!selDept && !forceDept) return (
    <div style={{minHeight:"100vh",background:`radial-gradient(ellipse at 30% 10%, #FFFFFF 0%, ${C.bg} 55%, #EFEEF6 100%)`,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"40px 24px"}}>
      {/* Top bar */}
      <div style={{position:"absolute",top:16,left:24,right:24,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <div style={{width:36,height:36,borderRadius:"50%",background:C.gold,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,color:"#fff",fontWeight:700}}>A</div>
          <div style={{fontSize:13,fontWeight:700,color:C.text,fontFamily:"var(--font-display)"}}>Ambria Cuisines</div>
        </div>
        <div style={{display:"flex",gap:8,alignItems:"center"}}>
          <button onClick={()=>{if(setLang)setLang(l=>l==="en"?"hi":"en");}} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:8,color:C.gold,fontSize:12,padding:"8px 14px",cursor:"pointer",fontWeight:600,minHeight:44}}>
            {lang==="en"?"🇮🇳 हिंदी":"🇬🇧 English"}
          </button>
          {onLogout&&<button onClick={onLogout} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:8,color:C.muted,fontSize:12,padding:"8px 14px",cursor:"pointer",minHeight:44}}>{T2("Sign out")}</button>}
        </div>
      </div>

      {currentUser&&<div style={{fontSize:14,color:C.muted,marginBottom:4}}>{T2("Welcome")}, <strong>{currentUser.name}</strong></div>}
      <div style={{fontSize:26,fontWeight:800,color:C.text,fontFamily:"var(--font-display)",marginBottom:6}}>{T2("Select Your Department")}</div>
      <div style={{fontSize:13,color:C.muted,marginBottom:32}}>{T2("Each tablet is locked to its department")}</div>

      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:16,maxWidth:780,width:"100%"}}>
        {/* Crockery Ops is still temporarily disabled (being rebuilt) —
            filtered out of the picker here; DEPTS itself still has the
            entry intact (icon/name/color still needed if someone reaches
            it via forceDept routing — see the "being rebuilt" guard
            below). Service Ops was re-enabled once its Manpower Plan tab
            replaced the old per-package Staff Allocation estimate. */}
        {DEPTS.filter(d=>d.id!=="crockery").map(dept=>{
          const odcCount = todayEvs.filter(e=>(e.venue||"").includes("ODC")).length;
          const DEPT_SCREEN = {kitchen:"kitchen",service:"dept_service",crockery:"dept_crockery",beverages:"dept_beverages",fruits:"dept_fruits",transport:"transport",odc:"dept_odc"};
          const hasAccess = canAccessScreen(currentUser, DEPT_SCREEN[dept.id]||dept.id);
          return (
            <button key={dept.id}
              onClick={hasAccess?()=>{if(onSelectDept) onSelectDept(dept.id); else setSelDept(dept.id);}:undefined}
              style={{background:C.darkCard,border:`1px solid ${hasAccess?dept.color+"30":C.border}`,borderRadius:20,padding:"28px 18px",cursor:hasAccess?"pointer":"not-allowed",textAlign:"center",boxShadow:"0 4px 20px rgba(0,0,0,.4)",transition:"all .15s",minHeight:180,opacity:hasAccess?1:0.35,position:"relative"}}>
              <div style={{fontSize:44,marginBottom:10}}>{dept.icon}{!hasAccess&&<span style={{fontSize:18,position:"absolute",top:10,right:10}}>🔒</span>}</div>
              <div style={{fontSize:17,fontWeight:700,color:C.text}}>{T2(dept.name)}</div>
              <div style={{fontSize:11,color:C.muted,marginTop:6,lineHeight:1.5}}>{lang==="hi"?dept.descHi:dept.desc}</div>
              <div style={{fontSize:12,color:dept.color,fontWeight:600,marginTop:10}}>
                {dept.id==="odc"?`${odcCount} ODC ${T2("Today")}`:
                 `${todayEvs.length} ${T2("events")} ${T2("Today")}`}
              </div>
            </button>
          );
        })}
      </div>

      {/* Management card — admin only */}
      {currentUser?.role==="admin"&&(
        <div style={{maxWidth:780,width:"100%",marginTop:16}}>
          <div onClick={()=>{if(onSelectDept)onSelectDept("access");}}
            style={{background:C.darkCard,border:`2px solid ${C.purple}`,borderRadius:20,padding:"24px 20px",cursor:"pointer",textAlign:"center",minHeight:120,boxShadow:"0 4px 20px rgba(0,0,0,.4)",transition:"all .15s"}}>
            <div style={{fontSize:36,marginBottom:8}}>🔐</div>
            <div style={{fontSize:16,fontWeight:700,color:C.purple,fontFamily:"var(--font-display)"}}>Management</div>
            <div style={{fontSize:12,color:C.muted,marginTop:4}}>Access Manager & Staff Control</div>
          </div>
        </div>
      )}

    </div>
  );

  // ── DEPARTMENT DATA ──
  const dept = DEPTS.find(d=>d.id===selDept)||DEPTS[0];

  // Crockery Ops is still being rebuilt — disabled rather than reachable
  // with half-finished logic. The picker grid above already excludes it;
  // this covers the other way in (forceDept routed straight from the
  // sidebar — App.jsx's dept_crockery case). Everything it used to render
  // is still below, just unreachable now that selDept can never actually be
  // "crockery" past this point — nothing was deleted, so restoring it later
  // is just removing this block. (Service Ops used to be disabled here too;
  // it was re-enabled once the new Service Manpower Plan tab replaced its
  // old half-finished Staff Allocation tab.)
  if (selDept==="crockery") {
    return (
      <div style={{padding:"4px 0"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,padding:"12px 16px",borderRadius:16,background:C.surface,border:`1px solid ${C.border}`,boxShadow:"0 1px 3px rgba(17,28,51,.08)"}}>
          <div style={{display:"flex",alignItems:"center",gap:12}}>
            <div style={{width:48,height:48,borderRadius:14,background:dept.color+"15",display:"flex",alignItems:"center",justifyContent:"center",fontSize:24}}>{dept.icon}</div>
            <div>
              <div style={{fontSize:20,fontWeight:700,color:C.text,fontFamily:"var(--font-display)"}}>{T2(dept.name)}</div>
              <div style={{fontSize:12,color:C.muted}}>{lang==="hi"?dept.descHi:dept.desc}</div>
            </div>
          </div>
          <button onClick={()=>{setSelDept(null);setDeptTab(null);}} style={{padding:"10px 16px",borderRadius:10,background:C.bg,border:`1px solid ${C.border}`,color:C.muted,fontSize:12,cursor:"pointer",minHeight:44}}>🔄 {T2("Change Dept")}</button>
        </div>
        <div style={{background:C.darkCard,border:`1px solid ${C.border}`,borderRadius:16,padding:"48px 24px",textAlign:"center"}}>
          <div style={{fontSize:40,marginBottom:12}}>🚧</div>
          <div style={{fontSize:16,fontWeight:700,color:C.text,marginBottom:6}}>{T2("Being rebuilt")}</div>
          <div style={{fontSize:13,color:C.muted}}>{T2("This section is temporarily unavailable while it's rebuilt.")}</div>
        </div>
      </div>
    );
  }

  const odcEvs = todayEvs.filter(e=>(e.venue||"").includes("ODC"));
  const tomorrowOdc = tomorrowEvs.filter(e=>(e.venue||"").includes("ODC"));

  // Tabs per department
  const DEPT_TABS = {
    kitchen:  [{v:"kitchen",l:`👨‍🍳 ${T2("Kitchen Tasks")}`},{v:"menu",l:`📜 ${T2("Menu")}`}],
    service:  [{v:"manpower",l:`👥 ${T2("Manpower Plan")}`}],
    crockery: [{v:"requirements",l:`📦 ${T2("Requirements")}`},{v:"dispatch",l:`🚛 ${T2("Dispatch")}`}],
    beverages:[{v:"store_req",l:`📦 ${T2("Store Req")}`},{v:"live_prep",l:`🥤 ${T2("Live Prep")}`},{v:"menu",l:`📜 ${T2("Menu")}`}],
    fruits:   [{v:"store_req",l:`📦 ${T2("D-1 Store Req")}`},{v:"live_prep",l:`🍓 ${T2("Live Prep")}`},{v:"menu",l:`📜 ${T2("Menu")}`}],
    transport:[{v:"live",l:`📍 ${T2("Live Transport")}`},{v:"pickup",l:`🔔 ${T2("Kitchen Pickup")}`},{v:"checklist",l:`📋 ${T2("Loading Checklist")}`}],
    odc:      [{v:"bookings",l:`🏕️ ${T2("ODC Bookings")}`},{v:"kitchen",l:`👨‍🍳 ${T2("Kitchen Tasks")}`},{v:"checklist",l:`📋 ${T2("Site Checklist")}`}],
  };
  // Access Manager's granular sub-tab override — only dept_beverages/
  // dept_fruits have a `tabs` registry (see permissions.js); every other
  // dept here keeps its full, unfiltered tab set exactly as before. Only
  // hides a tab when an admin has explicitly set an override that excludes
  // it; a plain full-access role (today's default for everyone) leaves all
  // tabs visible unchanged. Edit-vs-view enforcement inside each tab isn't
  // wired up yet — visibility only, for now.
  const DEPT_TAB_SCREEN = {beverages:"dept_beverages", fruits:"dept_fruits"};
  const deptTabScreenKey = DEPT_TAB_SCREEN[selDept];
  const deptTabScreenAccess = deptTabScreenKey ? getScreenAccess(currentUser, deptTabScreenKey) : null;
  const tabs = (DEPT_TABS[selDept]||DEPT_TABS.kitchen).filter(function(t){
    if (!deptTabScreenAccess || deptTabScreenAccess.level !== 'partial') return true;
    return (deptTabScreenAccess.tabs[t.v] || 'none') !== 'none';
  });
  const activeTab = (deptTab && tabs.some(t=>t.v===deptTab)) ? deptTab : (tabs[0]?.v || "kitchen");
  // Service on a desktop/tablet puts this card at the right end of its tab row
  // instead of a row of its own; everywhere else it sits in the dept header.
  // Always on a white card: the page background is a photograph, and the date
  // laid straight on it was unreadable.
  const clockInTabRow = selDept==="service" && !isMobile;
  const clockRow = (bare) => (
    <div style={bare
      ? {display:"flex",gap:12,alignItems:"center",justifyContent:"space-between",minWidth:0}
      : {display:"flex",gap:12,alignItems:"center",justifyContent:"space-between",padding:isMobile?"10px 12px":"7px 7px 7px 16px",borderRadius:isMobile?14:16,background:K.surface,border:`1px solid ${K.line}`,boxShadow:"0 1px 3px rgba(17,28,51,.08)",minWidth:0}}>
      <div style={{textAlign:"left",minWidth:0}}>
        <div style={{fontSize:15.5,fontWeight:700,color:K.text,fontVariantNumeric:"tabular-nums",lineHeight:1.2}}>{time.toLocaleTimeString(lang==="hi"?"hi-IN":"en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})}</div>
        <div style={{fontSize:12,color:K.textMuted,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{TODAY_LABEL}</div>
      </div>
      <button onClick={()=>{setSelDept(null);setDeptTab(null);}} className="kh-calnav"
        style={{display:"inline-flex",alignItems:"center",gap:7,padding:"0 16px",height:44,borderRadius:12,background:K.brandSoft,border:`1px solid ${K.brandBorder}`,color:K.brand,fontSize:13,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap",flexShrink:0,fontFamily:K.fontBody}}>
        <Icon name="refresh" size={15} strokeWidth={2}/>{T2("Change Dept")}
      </button>
    </div>
  );
  const clockCard = clockRow(false);

  return (
    <div style={{padding:"4px 0"}}>
      {/* ── DEPT HEADER ── on a phone the clock + Change Dept drop to their own
          row under the dept name, instead of squeezing the date into three lines. */}
      {/* Service hides its own name/description block: the brand plate above
          already says "Service Ops", so it was a repeated band of height. */}
      {!clockInTabRow && (
      selDept==="service" ? (
      <div style={{marginBottom:16}}>{clockCard}</div>
      ) : (
      // One white card: the dept name/description used to sit straight on the
      // page photograph (hard to read), with the clock as a separate card below.
      <div style={{display:"flex",flexDirection:isMobile?"column":"row",alignItems:isMobile?"stretch":"center",justifyContent:"space-between",gap:isMobile?0:16,
        marginBottom:16,padding:isMobile?"12px 14px":"12px 12px 12px 16px",borderRadius:isMobile?16:18,background:K.surface,border:`1px solid ${K.line}`,boxShadow:"0 1px 3px rgba(17,28,51,.08)"}}>
        <div style={{display:"flex",alignItems:"center",gap:12,minWidth:0}}>
          <div style={{width:isMobile?42:46,height:isMobile?42:46,borderRadius:13,background:dept.color+"1A",border:`1px solid ${dept.color}33`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:isMobile?21:23,flexShrink:0}}>{dept.icon}</div>
          <div style={{minWidth:0}}>
            <div style={{fontSize:isMobile?19:21,fontWeight:700,color:K.text,fontFamily:"var(--font-display)",lineHeight:1.15}}>{T2(dept.name)}</div>
            <div style={{fontSize:12.5,color:K.textMuted,marginTop:2,lineHeight:1.35}}>{lang==="hi"?dept.descHi:dept.desc}</div>
          </div>
        </div>
        <div style={isMobile?{borderTop:`1px solid ${K.lineSoft}`,marginTop:12,paddingTop:12}:{flexShrink:0}}>
          {clockRow(true)}
        </div>
      </div>
      )
      )}

      {/* ── Date picker (Crockery/Beverages/Fruits) — replaces the old
          hardcoded "today" assumption so staff can check/prep any day.
          Service Ops renders its own K-themed calendar+rail instead (below,
          inside the Manpower Plan tab) — this plain C-themed picker doesn't
          match the app's warm Kitchen Hub theme Service was restyled to. ── */}
      {["crockery","beverages","fruits"].includes(selDept)&&(
        <DeptDatePicker selDate={selDate} onSelectDate={setSelDate} events={events} deptColor={dept.color} T2={T2} />
      )}

      {/* ── TABS (tablet: large touch targets) ── */}
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:16,...(isMobile?{overflowX:"auto",scrollbarWidth:"none",margin:"0 0 16px"}:null)}}>
        {tabs.map(t=>(
          <button key={t.v} onClick={()=>setDeptTab(t.v)} style={{padding:isMobile?"10px 14px":"10px 18px",borderRadius:24,fontSize:13,fontWeight:600,cursor:"pointer",background:activeTab===t.v?dept.color:K.surface,color:activeTab===t.v?"#fff":K.textBody,boxShadow:activeTab===t.v?"0 4px 12px rgba(28,61,43,.2)":"0 1px 2px rgba(17,28,51,.06)",border:`2px solid ${activeTab===t.v?dept.color:C.border}`,minHeight:44,transition:"all .15s",
            ...(isMobile?{flex:tabs.length<=2?"1 1 0":"0 0 auto",whiteSpace:"nowrap",minWidth:0}:null)}}>{t.l}</button>
        ))}
        {clockInTabRow && <div style={{marginLeft:"auto",flexShrink:0}}>{clockCard}</div>}
      </div>

      {/* ══════ KITCHEN: Kitchen Tasks ══════ */}
      {selDept==="kitchen"&&activeTab==="kitchen"&&(()=>{
        const secDishes = {};
        const kt = safeObj(kitchenTracking);
        todayEvs.forEach(ev=>{
          // kitchenTrackableDishes already excludes outsourced/pinned-dept/
          // Beverages/Fruit-selection dishes and whole external-caterer
          // events — the exact set Kitchen's own sign-off screen
          // (EventDayTab.jsx) can ever mark ready. Using the event's raw
          // menu here (even filtered to just Beverages/Fruits) used to count
          // dishes Kitchen can never sign off against this total, so "ready"
          // could never reach 100% for such an event no matter how much was
          // actually finished.
          kitchenTrackableDishes(ev).forEach((name)=>{
            const sec = sectionForDish(name);
            if(!secDishes[sec]) secDishes[sec]=[];
            const tracked = kitchenDishState(kt, ev.id, name);
            const steps = getStepsForDish(name);
            // tracked.ready (the chef's final sign-off) is the real "done" signal —
            // nothing ever writes a plain `.done` array (that was always reading
            // as empty, alongside the wrong evId|idx key this replaces). Short of
            // that, approximate from per-step completion via stepDone (handles
            // substeps and the legacy manual-key shapes — see helpers.js).
            const pct = tracked.ready ? 100 : (steps.length ? safePct(steps.filter((s,si)=>stepDone(tracked,si,s)).length, steps.length) : 0);
            secDishes[sec].push({name,ev:ev.guest,evTime:ev.time,pct});
          });
        });
        return (
          <div>
            {Object.entries(secDishes).map(([sec,dishes])=>{
              const m = SECTION_META[sec]||{icon:"🍽",color:C.muted};
              const ready = dishes.filter(d=>d.pct===100).length;
              return (
                <Card key={sec} style={{marginBottom:10,padding:"12px 14px"}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                    <span style={{fontSize:13,fontWeight:700,color:m.color}}>{m.icon} {T2(sec)}</span>
                    <span style={{fontSize:10,fontWeight:600,color:ready===dishes.length?C.green:C.amber}}>{ready}/{dishes.length} ✓</span>
                  </div>
                  {dishes.map((d,i)=>(
                    <div key={i} style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0",borderBottom:i<dishes.length-1?`1px solid ${C.borderLight}`:"none"}}>
                      <div style={{width:20,height:20,borderRadius:3,background:d.pct===100?C.green:d.pct>0?C.amber+"30":"transparent",border:`1.5px solid ${d.pct===100?C.green:d.pct>0?C.amber:C.border}`,display:"flex",alignItems:"center",justifyContent:"center"}}>
                        {d.pct===100&&<span style={{color:"#fff",fontSize:10}}>✓</span>}
                      </div>
                      <div style={{flex:1}}>
                        <div style={{fontSize:12,fontWeight:600,color:d.pct===100?C.green:C.text}}>{d.name}</div>
                        <div style={{fontSize:11,color:C.muted}}>{d.ev} · {d.evTime}</div>
                      </div>
                      <span style={{fontSize:10,color:d.pct===100?C.green:d.pct>0?C.amber:C.muted}}>{d.pct}%</span>
                    </div>
                  ))}
                </Card>
              );
            })}
            {Object.keys(secDishes).length===0&&<div style={{textAlign:"center",padding:24,background:C.bg,borderRadius:10,color:C.muted,fontSize:12}}>{T2("No dishes for today")}</div>}
          </div>
        );
      })()}

      {/* ══════ KITCHEN: Menu ══════ */}
      {selDept==="kitchen"&&activeTab==="menu"&&(
        <div>
          {todayEvs.map(ev=>(
            <Card key={ev.id} style={{marginBottom:10,padding:"12px 14px"}}>
              <div style={{fontSize:13,fontWeight:700,color:C.text,marginBottom:4}}>{ev.guest} — {describeEventMenu(ev)}</div>
              <div style={{fontSize:12,color:C.muted,marginBottom:8}}>{ev.time} · {ev.pax} {T2("pax")} · {(ev.menu||[]).filter(d=>!isExcludedFromKitchenTracking(d, ev)).length} {T2("dishes")}</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                {(ev.menu||[]).filter(d=>!isExcludedFromKitchenTracking(d, ev)).map((d,i)=>{const sec=sectionForDish(d);const m=SECTION_META[sec]||{color:C.muted};return <span key={i} style={{fontSize:10,padding:"5px 10px",borderRadius:8,background:m.color+"10",border:`1px solid ${m.color}25`,color:m.color}}>{d}</span>;})}
              </div>
            </Card>
          ))}
          {todayEvs.length===0&&<div style={{textAlign:"center",padding:24,background:C.bg,borderRadius:10,color:C.muted,fontSize:12}}>{T2("No events today")}</div>}
        </div>
      )}

      {/* ══════ SERVICE: Manpower Plan — K-themed calendar+rail picker, one
          selected function, one detail panel (the "Dashboard Grid" design
          iterated as a mockup and approved before this was built). The rail
          beside the calendar is the SOLE function picker — no second,
          duplicate list of the same functions below it — and
          expandedSvcEvId doubles as "which function is selected", defaulting
          to the first function on the picked date (see the selDate effect
          above). Every Waiter/Captain cell is click-to-edit; an edit writes
          to service_manpower_overrides (persistManpowerOverride) so it
          survives a refresh and reaches every other tablet via that table's
          realtime subscription, same as every other per-cell editable state
          in this app. ══════ */}
      {selDept==="service"&&activeTab==="manpower"&&(()=>{
        const planFor = (ev) => {
          const pkg = ev.menuPackage||"";
          const pax = +ev.pax||0;
          const profileKey = resolveServiceManpowerProfile(pkg);
          const baselineRow = svcBaselines && svcBaselines[profileKey];
          const basePlan = baselineRow ? computeServiceManpowerPlan(baselineRow, pax) : null;
          const plan = basePlan ? applyManpowerOverrides(basePlan, svcOverrides[ev.id]||{}) : null;
          return { pkg, pax, profileKey, profileMeta: SERVICE_MANPOWER_PROFILES.find(p=>p.key===profileKey), plan };
        };
        const dayTotals = selEvs.reduce((acc,ev)=>{
          const {plan} = planFor(ev);
          if(plan){ acc.waiter += plan.totals.waiter; acc.captain += plan.totals.captain; }
          acc.pax += (+ev.pax||0);
          return acc;
        }, {waiter:0, captain:0, pax:0});
        const selected = selEvs.find(e=>e.id===expandedSvcEvId) || null;
        const sel = selected ? planFor(selected) : null;
        return (
          <div className="kh-scope">
            {svcBaselinesErr&&(
              <KBanner toneName="danger" icon="alert" title={T2("Could not load Service Manpower Baselines")} sub={svcBaselinesErr} compact style={{marginBottom:14}} />
            )}
            <div className="kh-an" style={{marginBottom:16}}>
              <div className="kh-an-row">
                <div className="kh-an-cal" style={{minWidth:0}}>
                  <ServiceKCalendar selDate={selDate} onSelectDate={setSelDate} events={events} T2={T2} />
                </div>
                <div className="kh-an-rail" style={{minWidth:0,display:"flex",flexDirection:"column",gap:12}}>
                  {/* auto-fit rather than a rigid 3-up grid — on a narrow
                      phone-width rail (the single-column stack below the
                      .kh-an-row breakpoint) a forced 3rd column left each
                      tile too narrow for a 4-digit pax/staff count, which
                      overflowed into its neighbor instead of wrapping. */}
                  {/* One summary card, three equal columns: the old auto-fit grid of three
                      tiles left the third one hanging alone in the 366px rail. */}
                  <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",backgroundColor:K.surface,border:`1px solid ${K.line}`,borderRadius:K.rLg,boxShadow:K.shadowCard,overflow:"hidden"}}>
                    {[
                      {icon:"calendarDays", value:selEvs.length, label:T2("Functions"), tone:"brand"},
                      {icon:"users", value:dayTotals.pax, label:T2("Total pax"), tone:"accent"},
                      {icon:"users", value:dayTotals.waiter+dayTotals.captain, label:T2("Staff needed"), tone:"warn"},
                    ].map((st,si)=>{ const t=tone(st.tone); return (
                      <div key={si} style={{padding:"14px 14px 13px",borderLeft:si?`1px solid ${K.lineSoft}`:"none",minWidth:0}}>
                        <span style={{width:30,height:30,borderRadius:9,background:t.bg,color:t.fg,display:"inline-flex",alignItems:"center",justifyContent:"center"}}><Icon name={st.icon} size={16} strokeWidth={1.9}/></span>
                        <div style={{fontSize:25,fontWeight:700,letterSpacing:"-0.6px",lineHeight:1.1,color:K.text,fontVariantNumeric:"tabular-nums",marginTop:9}}>{st.value}</div>
                        <div style={{fontSize:10.5,fontWeight:700,letterSpacing:"0.6px",textTransform:"uppercase",color:K.textMuted,marginTop:4,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{st.label}</div>
                      </div>
                    ); })}
                  </div>
                  <KPanel title={T2("Functions on this date")} icon="calendarDays" bodyPad={0}>
                    {selEvs.length===0&&(
                      <div style={{padding:"18px 16px",textAlign:"center",fontFamily:K.fontBody,fontSize:12.5,color:K.textMuted}}>{T2("No events on this date")}</div>
                    )}
                    {selEvs.map((ev,ei)=>{
                      const {pax, pkg, plan} = planFor(ev);
                      const isSel = expandedSvcEvId===ev.id;
                      return (
                        <div key={ev.id} onClick={()=>setExpandedSvcEvId(ev.id)}
                          className="kh-pressrow"
                          style={{padding:"12px 16px",cursor:"pointer",display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,
                            borderTop:ei>0?`1px solid ${K.lineSoft}`:"none",
                            background:isSel?K.brandSoft:"transparent"}}>
                          <div style={{minWidth:0}}>
                            <div style={{fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:isSel?K.brand:K.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest}</div>
                            <div style={{fontFamily:K.fontBody,fontSize:11.5,color:K.textMuted,marginTop:2}}>{ev.time} · {pax} {T2("pax")} · {pkg||T2("Custom")}</div>
                          </div>
                          {plan&&<KPill toneName={isSel?"brand":"idle"} size="sm">{plan.totals.waiter+plan.totals.captain}</KPill>}
                        </div>
                      );
                    })}
                  </KPanel>
                </div>
              </div>
            </div>

            {selected&&sel&&(
              <>
              <KPanel bodyPad={0}>
                <div style={{padding:"16px 20px",borderBottom:`1px solid ${K.lineSoft}`,display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:12,flexWrap:"wrap"}}>
                  <div>
                    <div style={{fontFamily:K.fontDisplay,fontSize:19,fontWeight:700,color:K.text}}>{selected.guest}</div>
                    <div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textMuted,marginTop:3}}>{selected.venue} · {selected.time} · {sel.pax} {T2("pax")} · 📜 {sel.pkg||T2("Custom")}</div>
                    {selected.special&&<div style={{fontFamily:K.fontBody,fontSize:11.5,color:tone("warn").fg,marginTop:3}}>⚠ {selected.special}</div>}
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    <KPill toneName="brand">{T2(sel.profileMeta?sel.profileMeta.label:sel.profileKey)}</KPill>
                    <button type="button" onClick={()=>setMenuByCategoryEv(selected)}
                      style={{border:`1px solid ${K.accentBorder}`,background:K.accentSoft,color:K.accent,borderRadius:K.rPill,padding:"6px 14px",fontSize:12,fontWeight:700,cursor:"pointer"}}>
                      {T2("Menu by Section")}
                    </button>
                    <button type="button" onClick={()=>setMenuByCategoryPrintEv(selected)} title={T2("Print the 6 sections, one per page")}
                      style={{border:`1px solid ${K.lineSoft}`,background:K.surface,color:K.textMuted,borderRadius:K.rPill,padding:"6px 14px",fontSize:12,fontWeight:700,cursor:"pointer"}}>
                      🖨 {T2("Print")}
                    </button>
                    {sel.plan&&<div style={{fontFamily:K.fontDisplay,fontSize:28,fontWeight:800,color:K.gold}}>{sel.plan.totals.waiter+sel.plan.totals.captain}</div>}
                  </div>
                </div>
                <div style={{padding:"16px 20px"}}>
                  {svcBaselines===null&&<div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textMuted,fontStyle:"italic"}}>{T2("Loading…")}</div>}
                  {svcBaselines!==null&&!sel.plan&&(
                    <div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textMuted,fontStyle:"italic"}}>
                      {T2("No Service Manpower Baseline is set up for this package's profile yet — ask an admin to fill one in under Access Manager → Masters → Service Manpower Baselines.")}
                    </div>
                  )}
                  {sel.plan&&(
                    <>
                      {sel.plan.exceedsConfiguredTiers&&(
                        <KBanner toneName="warn" icon="alert" compact style={{marginBottom:12}}
                          title={sel.plan.extrapolated
                            ? T2("Guest count is above every configured pax tier — scaled up from the trend between the ")+sel.plan.trendFromPax+T2(" and ")+sel.plan.tierPax+T2(" pax tiers.")
                            : T2("Guest count is above every configured pax tier — showing the highest tier (")+sel.plan.tierPax+T2(" pax).")}
                          sub={T2("Add a bigger tier under Access Manager → Masters to pin down the exact number.")} />
                      )}
                      {sel.plan.belowConfiguredTiers&&(
                        <KBanner toneName="warn" icon="alert" compact style={{marginBottom:12}}
                          title={sel.plan.extrapolatedLow
                            ? T2("Guest count is below every configured pax tier — scaled down from the trend between the ")+sel.plan.tierPax+T2(" and ")+sel.plan.trendToPax+T2(" pax tiers.")
                            : T2("Guest count is below every configured pax tier — showing the lowest tier (")+sel.plan.tierPax+T2(" pax).")}
                          sub={T2("Add a smaller tier under Access Manager → Masters to pin down the exact number.")} />
                      )}
                      {(()=>{
                        const selActuals = svcActuals[selected.id] || {};
                        return (
                          <>
                            {/* PLANNED (left) + ACTUALS (right), side by side — not
                                stacked, so recording actuals never needs scrolling
                                past the planned reference table first. Both share
                                the exact same card chrome (border/tint, row height,
                                zebra, header bar) so they read as one visual family
                                instead of a plain table next to a tinted card.
                                Planned is no longer collapsible: that only existed
                                to save vertical space when it sat stacked above the
                                checklist — with the two side by side there's no
                                space to save. flexWrap lets the pair fall back to a
                                single column on a narrow screen without a media
                                query. */}
                            <div style={{display:"flex",flexWrap:"wrap",gap:20,alignItems:"flex-start"}}>
                              <div style={{flex:"1 1 380px",maxWidth:460,minWidth:280}}>
                                <div style={{fontFamily:K.fontBody,fontSize:10.5,fontWeight:700,color:K.textFaint,letterSpacing:0.5,textTransform:"uppercase",marginBottom:8}}>
                                  {T2("Planned breakdown")} ({sel.plan.totals.waiter}W · {sel.plan.totals.captain}C)
                                </div>
                                <div style={{border:`1px solid ${K.accentBorder}`,borderRadius:K.rLg,background:K.accentSoft+"40",overflow:"hidden"}}>
                                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"7px 12px",background:K.surface,borderBottom:`1px solid ${K.lineSoft}`}}>
                                    <span style={{fontFamily:K.fontBody,fontSize:10,fontWeight:700,color:K.textFaint,textTransform:"uppercase",letterSpacing:0.4}}>{T2("Particular")}</span>
                                    <span style={{display:"flex",flexShrink:0}}>
                                      {SERVICE_MANPOWER_ROLES.map(r=>(
                                        <span key={r.key} style={{width:54,textAlign:"center",fontFamily:K.fontBody,fontSize:10,fontWeight:700,color:K.textFaint,textTransform:"uppercase",letterSpacing:0.4}}>{T2(r.label)}</span>
                                      ))}
                                    </span>
                                  </div>
                                  <div>
                                    {sel.plan.rows.map((row,ri)=>(
                                      <div key={row.key} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"6px 12px",minHeight:30,borderTop:`1px solid ${K.surface}`,background:ri%2===1?"rgba(255,255,255,.55)":"transparent"}}>
                                        <span style={{fontFamily:K.fontBody,fontSize:12,color:K.text,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",flex:1,minWidth:0}}>{T2(row.label)}</span>
                                        <span style={{display:"flex",flexShrink:0}}>
                                          <ManpowerCell key={`${selected.id}-${row.key}-waiter`} value={row.waiter} computedValue={row.computedWaiter} overridden={row.waiterOverridden}
                                            onCommit={(n)=>persistManpowerOverride(selected.id, row.key, 'waiter', n)}
                                            onReset={()=>resetManpowerOverride(selected.id, row.key, 'waiter')} />
                                          <ManpowerCell key={`${selected.id}-${row.key}-captain`} value={row.captain} computedValue={row.computedCaptain} overridden={row.captainOverridden}
                                            onCommit={(n)=>persistManpowerOverride(selected.id, row.key, 'captain', n)}
                                            onReset={()=>resetManpowerOverride(selected.id, row.key, 'captain')} />
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"6px 12px",borderTop:`1px solid ${K.lineSoft}`,background:K.surface}}>
                                    <span style={{fontFamily:K.fontBody,fontSize:12,fontWeight:700,color:K.text}}>{T2("Total")}</span>
                                    <span style={{display:"flex",flexShrink:0}}>
                                      <span style={{width:54,textAlign:"center",fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:K.gold}}>{sel.plan.totals.waiter}</span>
                                      <span style={{width:54,textAlign:"center",fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:K.gold}}>{sel.plan.totals.captain}</span>
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {/* RECORD ACTUAL — the entry task this screen exists for. */}
                              <div style={{flex:"2 1 420px",minWidth:280}}>
                                <div style={{fontFamily:K.fontBody,fontSize:10.5,fontWeight:700,color:K.textFaint,letterSpacing:0.5,textTransform:"uppercase",marginBottom:8}}>
                                  {T2("Actuals")}
                                </div>
                                <ManpowerChecklist key={selected.id} rows={sel.plan.rows} actuals={selActuals} totals={sel.plan.totals} T2={T2}
                                  onCommitActual={(key,role,n)=>persistManpowerActual(selected.id, key, role, n)}
                                  onResetActual={(key,role)=>resetManpowerActual(selected.id, key, role)} />
                              </div>
                            </div>
                          </>
                        );
                      })()}
                    </>
                  )}
                </div>
              </KPanel>

              <KPanel title={T2("Vendor Requirement")} icon="users" bodyPad={0} style={{marginTop:16}}>
                <div style={{padding:"12px"}}>
                  {svcVendorsErr&&(
                    <KBanner toneName="danger" icon="alert" title={T2("Could not load Vendors")} sub={svcVendorsErr} compact style={{marginBottom:10}} />
                  )}
                  {svcVendors===null&&<div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textMuted,fontStyle:"italic"}}>{T2("Loading…")}</div>}
                  {svcVendors!==null&&svcVendors.length===0&&!svcVendorsErr&&(
                    <div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textMuted,fontStyle:"italic"}}>
                      {T2("No vendors set up yet — ask an admin to add one under Access Manager → Masters → Service Manpower Baselines → Vendors.")}
                    </div>
                  )}
                  {svcVendors!==null&&svcVendors.length>0&&(
                    <VendorRequirementPanel key={selected.id} vendors={svcVendors} reqsForEvent={vendorReqs[selected.id]||{}} T2={T2}
                      onCommitField={(vendorId,field,value)=>updateVendorReqField(selected.id, vendorId, field, value)}
                      onRemove={(vendorId)=>removeVendorReq(selected.id, vendorId)} />
                  )}
                </div>
              </KPanel>
              </>
            )}
          </div>
        );
      })()}

      {/* ══════ CROCKERY: Requirements ══════ */}
      {selDept==="crockery"&&activeTab==="requirements"&&(
        <div>
          {selEvs.map(ev=>{
            const checks = crockChecks[ev.id]||{};
            const packed = CROCKERY_ITEMS.filter(c=>checks[c.name]).length;
            return (
              <Card key={ev.id} style={{marginBottom:10,padding:0,overflow:"hidden"}}>
                <div style={{padding:"12px 16px",background:C.bg,borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <div><div style={{fontSize:13,fontWeight:700,color:C.text}}>{ev.guest}</div><div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.pax} {T2("pax")}</div></div>
                  <span style={{fontSize:12,fontWeight:700,color:packed===CROCKERY_ITEMS.length?C.green:C.amber}}>{packed}/{CROCKERY_ITEMS.length} {T2("packed")}</span>
                </div>
                <div style={{padding:"12px 16px"}}>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
                    {CROCKERY_ITEMS.map(item=>{
                      const qty = Math.ceil(ev.pax * item.perPax);
                      const done = !!checks[item.name];
                      return (
                        <div key={item.name} onClick={()=>{const nextVal=!done;setCrockChecks(p=>({...p,[ev.id]:{...(p[ev.id]||{}),[item.name]:nextVal}}));persistCheck(ev.id,'crockery',item.name,nextVal);}}
                          style={{display:"flex",gap:8,alignItems:"center",padding:"6px 8px",borderRadius:8,cursor:"pointer",background:done?C.greenBg:"transparent",border:`1px solid ${done?C.greenBorder:C.borderLight}`}}>
                          <div style={{width:20,height:20,borderRadius:3,border:`2px solid ${done?C.green:C.border}`,background:done?C.green:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                            {done&&<span style={{color:"#fff",fontSize:10}}>✓</span>}
                          </div>
                          <span style={{fontSize:12,flexShrink:0}}>{item.icon}</span>
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{fontSize:12,fontWeight:600,color:done?C.green:C.text}}>{lang==="hi"?item.h:item.name}</div>
                          </div>
                          <span style={{fontSize:12,fontWeight:700,color:dept.color,flexShrink:0}}>{qty}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </Card>
            );
          })}
          {selEvs.length===0&&<div style={{textAlign:"center",padding:24,background:C.bg,borderRadius:10,color:C.muted,fontSize:12}}>{T2("No events on this date")}</div>}
        </div>
      )}

      {/* ══════ CROCKERY: Dispatch ══════ */}
      {selDept==="crockery"&&activeTab==="dispatch"&&(
        <div>
          {selEvs.map(ev=>{
            const checks = crockChecks[ev.id]||{};
            const packed = CROCKERY_ITEMS.filter(c=>checks[c.name]).length;
            const pct = safePct(packed, CROCKERY_ITEMS.length);
            return (
              <Card key={ev.id} style={{marginBottom:10,padding:"12px 14px"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                  <div><div style={{fontSize:13,fontWeight:700,color:C.text}}>{ev.guest}</div><div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.time}</div></div>
                  <div style={{textAlign:"right"}}>
                    <div style={{fontSize:18,fontWeight:700,color:pct===100?C.green:C.amber}}>{pct}%</div>
                    <div style={{fontSize:11,color:C.muted}}>{T2("packed")}</div>
                  </div>
                </div>
                <div style={{height:8,background:C.border,borderRadius:3,overflow:"hidden"}}>
                  <div style={{height:"100%",width:`${pct}%`,background:pct===100?C.green:C.amber,borderRadius:3,transition:"width .4s"}}/>
                </div>
                {pct===100&&<div style={{marginTop:8,fontSize:11,color:C.green,fontWeight:600}}>✅ {T2("All packed — ready to load")}</div>}
                {pct<100&&<div style={{marginTop:8,fontSize:11,color:C.amber}}>⏳ {CROCKERY_ITEMS.length-packed} {T2("items remaining")}</div>}
              </Card>
            );
          })}
        </div>
      )}

      {/* ══════ BEVERAGES: Store Requirements — the actual SOP ingredients for
          the selected date's beverage dishes (sugar, mint, fruit pulp,
          syrups...), not just a checklist of dish names. Beverages has no D-1
          prep day like Kitchen — collection happens same-day as the function.
          One combined "Collect from store" list per function, same pattern as
          Kitchen Hub's Collect from store cards, stored in the shared
          kitchenTracking state under ev.id/"__bevstore" so it persists and
          syncs the same way. ══════ */}
      {selDept==="beverages"&&activeTab==="store_req"&&(
        <div>
          <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>{T2("Store Requirements")}</div>
          <div style={{fontSize:11,color:C.muted,marginBottom:14}}>{T2("Collect these ingredients from store for the selected date's functions")}</div>
          {selEvs.some(ev=>bevItemsByEv[ev.id]===undefined)&&(
            <div style={{textAlign:"center",padding:24,color:C.muted,fontSize:12,fontStyle:"italic"}}>{T2("Loading beverage items…")}</div>
          )}
          {selEvs.map(ev=>{
            if(bevItemsByEv[ev.id]===undefined) return null;
            const bevItems = bevItemsByEv[ev.id]||[];
            if(bevItems.length===0) return null;
            const agg = aggBevIngredients(ev.pax, bevItems);
            const BK = "__bevstore";
            const bevStore = (kitchenTracking && kitchenTracking[ev.id] && kitchenTracking[ev.id][BK]) || {};
            const started = !!bevStore.start, done = !!bevStore.end;
            const itemsDone = bevStore.items_done || {};
            const total = agg.length;
            const collected = agg.filter(i=>itemsDone[storeItemKey(i)]).length;
            const pct = total>0 ? Math.round(collected/total*100) : 0;
            function writeBev(upd){
              setKitchenTracking(p=>{
                const o = p && typeof p==="object" ? {...p} : {};
                o[ev.id] = {...(o[ev.id]||{}), [BK]: mergeDishState(o[ev.id]?.[BK], upd)};
                return o;
              });
            }
            const toggleItem = (i)=>{
              const k = storeItemKey(i);
              const cur = ((kitchenTracking && kitchenTracking[ev.id] && kitchenTracking[ev.id][BK]) || {}).items_done || {};
              writeBev({items_done:{[k]:!cur[k]}});
            };
            const byCat = {};
            agg.forEach(i=>{ const c=categorizeIngredient(i.n); (byCat[c]=byCat[c]||[]).push(i); });
            const orderedCats = INGR_CATEGORY_ORDER.filter(c=>byCat[c]&&byCat[c].length>0);
            return (
              <Card key={ev.id} style={{marginBottom:10,padding:"14px 16px",border:`2px solid ${done?C.greenBorder:started?C.amberBorder:C.border}`,background:done?C.greenBg:started?C.amberBg:C.surface}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10}}>
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:13,fontWeight:700,color:C.text}}>{ev.guest}</div>
                    <div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")} · {bevItems.length} {T2("beverages")}</div>
                  </div>
                  {total>0&&!started&&!done&&<button onClick={()=>writeBev({start:Date.now()})} style={{padding:"10px 16px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:700,cursor:"pointer",minHeight:40,flexShrink:0}}>▶️ {T2("Go Collect")}</button>}
                  {started&&!done&&<button onClick={()=>writeBev({end:Date.now(), items_done:markAllCollected(agg)})} style={{padding:"10px 16px",borderRadius:10,background:C.green,color:"#fff",border:"none",fontSize:12,fontWeight:700,cursor:"pointer",minHeight:40,flexShrink:0}}>✓ {T2("Done")}</button>}
                </div>
                {total===0 ? (
                  <div style={{marginTop:10,fontSize:11,color:C.muted,fontStyle:"italic"}}>{T2("No ingredient data for these beverages")}</div>
                ) : (
                  <div style={{marginTop:10,paddingTop:10,borderTop:`1px solid ${C.borderLight}`}}>
                    <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
                      <div style={{fontSize:12,fontWeight:700,color:done?C.green:C.gold,whiteSpace:"nowrap"}}>{collected} / {total} {T2("collected")}</div>
                      <div style={{flex:1,height:5,background:C.border,borderRadius:3,overflow:"hidden"}}>
                        <div style={{height:"100%",width:pct+"%",background:pct===100?C.green:C.gold,borderRadius:3,transition:"width .3s"}}/>
                      </div>
                    </div>
                    {orderedCats.map(cat=>(
                      <div key={cat} style={{marginBottom:8}}>
                        <div style={{fontSize:10,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:.5,marginBottom:4,borderBottom:`1px solid ${C.border}`,paddingBottom:3}}>{T2(cat)}</div>
                        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit, minmax(180px, 1fr))",gap:4}}>
                          {byCat[cat].map((i,ii)=>{
                            const itDone = !!itemsDone[storeItemKey(i)];
                            return (
                              <div key={ii} onClick={()=>toggleItem(i)}
                                style={{display:"flex",gap:8,alignItems:"center",padding:"6px 8px",borderRadius:8,cursor:"pointer",background:itDone?C.greenBg:C.bg,border:`1px solid ${itDone?C.greenBorder:C.borderLight}`}}>
                                <div style={{width:18,height:18,borderRadius:4,border:`2px solid ${itDone?C.green:C.border}`,background:itDone?C.green:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                                  {itDone&&<span style={{color:"#fff",fontSize:10}}>✓</span>}
                                </div>
                                <div style={{flex:1,minWidth:0,fontSize:11,color:itDone?C.green:C.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{lang==="hi"&&i.h?i.h:i.n}</div>
                                <div style={{fontSize:11,fontWeight:700,color:dept.color,flexShrink:0}}>{fmtQty(i.q,i.u)}</div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
          {selEvs.every(ev=>bevItemsByEv[ev.id]!==undefined) && selEvs.filter(ev=>(bevItemsByEv[ev.id]||[]).length>0).length===0&&(
            <div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No beverage requirements for this date")}</div>
          )}
        </div>
      )}

      {/* ══════ BEVERAGES: Live Prep ══════ */}
      {selDept==="beverages"&&activeTab==="live_prep"&&(
        <div>
          <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>🥤 {T2("Live Beverage Prep")}</div>
          <div style={{fontSize:11,color:C.muted,marginBottom:14}}>{T2("Tap any beverage to start prep. Timers run until complete.")}</div>
          {selEvs.some(ev=>bevItemsByEv[ev.id]===undefined)&&(
            <div style={{textAlign:"center",padding:24,color:C.muted,fontSize:12,fontStyle:"italic"}}>{T2("Loading beverage items…")}</div>
          )}
          {selEvs.map(ev=>{
            if(bevItemsByEv[ev.id]===undefined) return null;
            const bevItems = (bevItemsByEv[ev.id]||[]).map((d,i)=>({name:d,idx:i}));
            if(bevItems.length===0) return null;
            const bevReady = bevItems.filter(b=>{const bk=`bev_${ev.id}_${b.idx}`;return bevChecks[bk]?.ready;}).length;
            return (
              <div key={ev.id} style={{marginBottom:16}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8,padding:"12px 16px",background:C.surface,borderRadius:12,border:`1px solid ${C.border}`}}>
                  <div>
                    <div style={{fontSize:14,fontWeight:700,color:C.text}}>{ev.guest}</div>
                    <div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")}</div>
                  </div>
                  <div style={{fontSize:16,fontWeight:700,color:bevReady===bevItems.length?C.green:C.amber}}>{bevReady}/{bevItems.length}</div>
                </div>
                {bevItems.map(b=>{
                  const bk = `bev_${ev.id}_${b.idx}`;
                  const bd = bevChecks[bk]||{};
                  const steps = getFullSteps(b.name);
                  const isExp = expandedDish===bk;
                  const runSi = steps.findIndex((_,si)=>bd.starts?.[si]&&!(bd.manual?.[si])&&!(bd.starts?.[si]&&steps[si].tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=steps[si].tm));
                  const doneSi = steps.filter((_,si)=>{return !!(bd.manual?.[si])||(bd.starts?.[si]&&steps[si].tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=steps[si].tm);}).length;

                  return (
                    <div key={bk} style={{marginBottom:6,background:C.surface,border:`1.5px solid ${bd.ready?C.greenBorder:runSi>=0?C.amberBorder:C.border}`,borderRadius:12,overflow:"hidden"}}>
                      <div onClick={()=>setExpandedDish(isExp?null:bk)} style={{padding:"12px 16px",cursor:"pointer",display:"flex",gap:12,alignItems:"center"}}>
                        <div style={{width:32,height:32,borderRadius:8,background:bd.ready?C.green:runSi>=0?C.amber:C.darkCard,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:bd.ready||runSi>=0?"#fff":C.muted,flexShrink:0}}>
                          {bd.ready?"✓":runSi>=0?"⏱":"🥤"}
                        </div>
                        <div style={{flex:1}}>
                          <div style={{fontSize:13,fontWeight:600,color:bd.ready?C.green:C.text}}>{b.name}</div>
                          <div style={{fontSize:12,color:C.muted}}>{doneSi}/{steps.length} {T2("steps")} {bd.readyAt?"· ✅ "+bd.readyAt:""}</div>
                        </div>
                        {runSi>=0&&(()=>{const el3=Math.floor((Date.now()-(bd.starts?.[runSi]||Date.now()))/1000);const tm3=steps[runSi]?.tm||0;const rem3=Math.max(0,tm3-el3);return <div style={{fontSize:14,fontWeight:700,color:C.amber,flexShrink:0}}>{fmtT(rem3)}</div>;})()}
                        <span style={{fontSize:16,color:C.muted,transform:isExp?"rotate(180deg)":"none",transition:"transform .2s",flexShrink:0}}>▾</span>
                      </div>
                      {isExp&&(
                        <div style={{padding:"10px 16px",borderTop:`1px solid ${C.border}`}}>
                          {steps.map((step,si)=>{
                            const sRunning = !!(bd.starts?.[si])&&!(bd.manual?.[si])&&!(bd.starts?.[si]&&step.tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=step.tm);
                            const sDone = !!(bd.manual?.[si])||(bd.starts?.[si]&&step.tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=step.tm);
                            const sEl = sRunning?Math.floor((Date.now()-bd.starts[si])/1000):0;
                            const sTm = step.tm||0;
                            const sRem = Math.max(0,sTm-sEl);
                            const sPct = sTm>0?Math.min(100,Math.round(sEl/sTm*100)):(sDone?100:0);
                            const prevOk2 = si===0||!!(bd.manual?.[(si-1)])||(bd.starts?.[(si-1)]&&steps[si-1].tm&&Math.floor((Date.now()-(bd.starts[si-1]||0))/1000)>=steps[si-1].tm);
                            return (
                              <div key={si} style={{display:"flex",gap:12,padding:"10px 0",borderBottom:si<steps.length-1?`1px solid ${C.borderLight}`:"none",alignItems:"flex-start"}}>
                                <div style={{width:32,height:32,borderRadius:8,background:sDone?C.green:sRunning?C.amber:C.darkCard,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:sDone||sRunning?"#fff":C.muted,flexShrink:0}}>{sDone?"✓":si+1}</div>
                                <div style={{flex:1}}>
                                  <div style={{fontSize:12,fontWeight:700,color:sDone?C.green:C.text}}>{step.t}{step.store?" 🏪":""}{step.live?" 🔴":""}</div>
                                  {(step.i||step.desc)&&<div style={{fontSize:12,color:C.muted,marginTop:2}}>{step.i||step.desc}</div>}
                                  {sTm>0&&<div style={{marginTop:6}}>
                                    <div style={{height:8,background:C.border,borderRadius:3,overflow:"hidden",marginBottom:3}}>
                                      <div style={{height:"100%",width:sPct+"%",background:sDone?C.green:C.amber,borderRadius:3,transition:"width .5s"}}/>
                                    </div>
                                    <div style={{fontSize:11,color:sRunning?C.amber:sDone?C.green:C.muted}}>
                                      {sRunning?`⏱ ${fmtT(sEl)} / ${fmtT(sTm)} — ${fmtT(sRem)} ${T2("left")}`:sDone?`✓ ${fmtT(sTm)}`:`⏱ ${fmtT(sTm)}`}
                                    </div>
                                  </div>}
                                  {!sRunning&&!sDone&&sTm>0&&prevOk2&&<button onClick={(e)=>{e.stopPropagation();const nextVal={...(bd),starts:{...(bd.starts||{}),[si]:Date.now()}};setBevChecks(p=>({...p,[bk]:nextVal}));persistCheck(ev.id,'beverages',bk,nextVal);}} style={{marginTop:6,padding:"8px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:600,cursor:"pointer",minHeight:44}}>▶ {T2("Start")} — {fmtT(sTm)}</button>}
                                  {!sRunning&&!sDone&&!sTm&&prevOk2&&!step.live&&<button onClick={(e)=>{e.stopPropagation();const nextVal={...(bd),manual:{...(bd.manual||{}),[si]:true}};setBevChecks(p=>({...p,[bk]:nextVal}));persistCheck(ev.id,'beverages',bk,nextVal);}} style={{marginTop:6,padding:"8px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:600,cursor:"pointer",minHeight:44}}>✓ {T2("Mark Done")}</button>}
                                  {!sRunning&&!sDone&&!prevOk2&&<div style={{marginTop:4,fontSize:11,color:C.faint}}>⏸ {T2("Previous step must finish first")}</div>}
                                </div>
                              </div>
                            );
                          })}
                          {steps.every((_,si)=>{return !!(bd.manual?.[si])||(bd.starts?.[si]&&steps[si].tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=steps[si].tm);})&&!bd.ready&&(
                            <button onClick={(e)=>{e.stopPropagation();const nextVal={...(bd),ready:true,readyAt:new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})};setBevChecks(p=>({...p,[bk]:nextVal}));persistCheck(ev.id,'beverages',bk,nextVal);}}
                              style={{width:"100%",padding:"14px",borderRadius:12,background:`linear-gradient(135deg,${C.green},#2A7A4A)`,color:"#fff",border:"none",fontSize:14,fontWeight:700,cursor:"pointer",marginTop:8,minHeight:48}}>
                              ✅ {T2("Mark as Ready")} — {b.name}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {selEvs.every(ev=>bevItemsByEv[ev.id]!==undefined) && selEvs.every(ev=>(bevItemsByEv[ev.id]||[]).length===0)&&(
            <div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No beverages on this date")}</div>
          )}
        </div>
      )}

      {/* ══════ BEVERAGES: Menu ══════ */}
      {selDept==="beverages"&&activeTab==="menu"&&(
        <div>
          {selEvs.map(ev=>{
            if(bevItemsByEv[ev.id]===undefined) return null;
            const bevItems = bevItemsByEv[ev.id]||[];
            if(bevItems.length===0) return null;
            return (
              <Card key={ev.id} style={{marginBottom:10,padding:"14px 16px"}}>
                <div style={{fontSize:13,fontWeight:700,color:C.text,marginBottom:2}}>{ev.guest}</div>
                <div style={{fontSize:12,color:C.muted,marginBottom:8}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")} · {bevItems.length} {T2("beverages")}</div>
                <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                  {bevItems.map((d,i)=><span key={i} style={{fontSize:11,padding:"6px 12px",borderRadius:8,background:C.teal+"15",border:`1px solid ${C.teal}30`,color:C.teal}}>🥤 {d}</span>)}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* ══════ FRUITS: D-1 Store Requirements ══════ */}
      {selDept==="fruits"&&activeTab==="store_req"&&(
        <div>
          <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>{T2("D-1 Store Requirements")}</div>
          <div style={{fontSize:11,color:C.muted,marginBottom:14}}>{T2("Pick the fruits for any upcoming function — today's can still be edited, not just tomorrow's")}</div>
          {upcomingEvs.map(ev=>{
            const fruitItems = safeArr(ev.menu).filter(d=>sectionForDish(d)==="Fruits");
            if(fruitItems.length===0) return null;
            const isToday=ev.date===TODAY;
            return (
              <Card key={ev.id} style={{marginBottom:10,padding:"14px 16px"}}>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:2}}>
                  <div style={{fontSize:13,fontWeight:700,color:C.text}}>{ev.guest}</div>
                  <span style={{fontSize:10,fontWeight:600,padding:"2px 8px",borderRadius:8,background:isToday?C.goldBg:C.bg,color:isToday?C.gold:C.muted,border:`1px solid ${isToday?C.goldBorder:C.border}`}}>{isToday?T2("Today"):ev.date}</span>
                </div>
                <div style={{fontSize:12,color:C.muted,marginBottom:10}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")} · {fruitItems.length} {T2("beverages")}</div>
                <div style={{display:"flex",flexDirection:"column",gap:10}}>
                  {fruitItems.map((d,i)=>(
                    <FruitSelectionPicker key={i} eventId={ev.id} dishName={d} lang={lang}/>
                  ))}
                </div>
              </Card>
            );
          })}
          {upcomingEvs.filter(ev=>safeArr(ev.menu).some(d=>sectionForDish(d)==="Fruits")).length===0&&(
            <div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No upcoming functions need fruit selections")}</div>
          )}
        </div>
      )}

      {/* ══════ FRUITS: Live Prep (Today — with timers) ══════ */}
      {selDept==="fruits"&&activeTab==="live_prep"&&(
        <div>
          <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>🍓 {T2("Live Beverage Prep")}</div>
          <div style={{fontSize:11,color:C.muted,marginBottom:14}}>{T2("Tap any beverage to start prep. Timers run until complete.")}</div>
          {selEvs.map(ev=>{
            const menu = safeArr(ev.menu);
            const fruitItems = menu.map((d,i)=>({name:d,idx:i})).filter(x=>sectionForDish(x.name)==="Fruits");
            if(fruitItems.length===0) return null;
            const fruitReady = fruitItems.filter(b=>{const bk=`fruit_${ev.id}_${b.idx}`;return fruitChecks[bk]?.ready;}).length;
            return (
              <div key={ev.id} style={{marginBottom:16}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8,padding:"12px 16px",background:C.surface,borderRadius:12,border:`1px solid ${C.border}`}}>
                  <div>
                    <div style={{fontSize:14,fontWeight:700,color:C.text}}>{ev.guest}</div>
                    <div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")}</div>
                  </div>
                  <div style={{fontSize:16,fontWeight:700,color:fruitReady===fruitItems.length?C.green:C.amber}}>{fruitReady}/{fruitItems.length}</div>
                </div>
                {fruitItems.map(b=>{
                  const bk = `fruit_${ev.id}_${b.idx}`;
                  const bd = fruitChecks[bk]||{};
                  const steps = getFullSteps(b.name);
                  const isExp = expandedDish===bk;
                  const runSi = steps.findIndex((_,si)=>bd.starts?.[si]&&!(bd.manual?.[si])&&!(bd.starts?.[si]&&steps[si].tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=steps[si].tm));
                  const doneSi = steps.filter((_,si)=>{return !!(bd.manual?.[si])||(bd.starts?.[si]&&steps[si].tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=steps[si].tm);}).length;

                  return (
                    <div key={bk} style={{marginBottom:6,background:C.surface,border:`1.5px solid ${bd.ready?C.greenBorder:runSi>=0?C.amberBorder:C.border}`,borderRadius:12,overflow:"hidden"}}>
                      <div onClick={()=>setExpandedDish(isExp?null:bk)} style={{padding:"12px 16px",cursor:"pointer",display:"flex",gap:12,alignItems:"center"}}>
                        <div style={{width:32,height:32,borderRadius:8,background:bd.ready?C.green:runSi>=0?C.amber:C.darkCard,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:bd.ready||runSi>=0?"#fff":C.muted,flexShrink:0}}>
                          {bd.ready?"✓":runSi>=0?"⏱":"🍓"}
                        </div>
                        <div style={{flex:1}}>
                          <div style={{fontSize:13,fontWeight:600,color:bd.ready?C.green:C.text}}>{b.name}</div>
                          <div style={{fontSize:12,color:C.muted}}>{doneSi}/{steps.length} {T2("steps")} {bd.readyAt?"· ✅ "+bd.readyAt:""}</div>
                        </div>
                        {runSi>=0&&(()=>{const el3=Math.floor((Date.now()-(bd.starts?.[runSi]||Date.now()))/1000);const tm3=steps[runSi]?.tm||0;const rem3=Math.max(0,tm3-el3);return <div style={{fontSize:14,fontWeight:700,color:C.amber,flexShrink:0}}>{fmtT(rem3)}</div>;})()}
                        <span style={{fontSize:16,color:C.muted,transform:isExp?"rotate(180deg)":"none",transition:"transform .2s",flexShrink:0}}>▾</span>
                      </div>
                      {isExp&&(
                        <div style={{padding:"10px 16px",borderTop:`1px solid ${C.border}`}}>
                          {steps.map((step,si)=>{
                            const sRunning = !!(bd.starts?.[si])&&!(bd.manual?.[si])&&!(bd.starts?.[si]&&step.tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=step.tm);
                            const sDone = !!(bd.manual?.[si])||(bd.starts?.[si]&&step.tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=step.tm);
                            const sEl = sRunning?Math.floor((Date.now()-bd.starts[si])/1000):0;
                            const sTm = step.tm||0;
                            const sRem = Math.max(0,sTm-sEl);
                            const sPct = sTm>0?Math.min(100,Math.round(sEl/sTm*100)):(sDone?100:0);
                            const prevOk2 = si===0||!!(bd.manual?.[(si-1)])||(bd.starts?.[(si-1)]&&steps[si-1].tm&&Math.floor((Date.now()-(bd.starts[si-1]||0))/1000)>=steps[si-1].tm);
                            return (
                              <div key={si} style={{display:"flex",gap:12,padding:"10px 0",borderBottom:si<steps.length-1?`1px solid ${C.borderLight}`:"none",alignItems:"flex-start"}}>
                                <div style={{width:32,height:32,borderRadius:8,background:sDone?C.green:sRunning?C.amber:C.darkCard,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:sDone||sRunning?"#fff":C.muted,flexShrink:0}}>{sDone?"✓":si+1}</div>
                                <div style={{flex:1}}>
                                  <div style={{fontSize:12,fontWeight:700,color:sDone?C.green:C.text}}>{step.t}{step.store?" 🏪":""}{step.live?" 🔴":""}</div>
                                  {(step.i||step.desc)&&<div style={{fontSize:12,color:C.muted,marginTop:2}}>{step.i||step.desc}</div>}
                                  {sTm>0&&<div style={{marginTop:6}}>
                                    <div style={{height:8,background:C.border,borderRadius:3,overflow:"hidden",marginBottom:3}}>
                                      <div style={{height:"100%",width:sPct+"%",background:sDone?C.green:C.amber,borderRadius:3,transition:"width .5s"}}/>
                                    </div>
                                    <div style={{fontSize:11,color:sRunning?C.amber:sDone?C.green:C.muted}}>
                                      {sRunning?`⏱ ${fmtT(sEl)} / ${fmtT(sTm)} — ${fmtT(sRem)} ${T2("left")}`:sDone?`✓ ${fmtT(sTm)}`:`⏱ ${fmtT(sTm)}`}
                                    </div>
                                  </div>}
                                  {!sRunning&&!sDone&&sTm>0&&prevOk2&&<button onClick={(e)=>{e.stopPropagation();const nextVal={...(bd),starts:{...(bd.starts||{}),[si]:Date.now()}};setFruitChecks(p=>({...p,[bk]:nextVal}));persistCheck(ev.id,'fruits',bk,nextVal);}} style={{marginTop:6,padding:"8px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:600,cursor:"pointer",minHeight:44}}>▶ {T2("Start")} — {fmtT(sTm)}</button>}
                                  {!sRunning&&!sDone&&!sTm&&prevOk2&&!step.live&&<button onClick={(e)=>{e.stopPropagation();const nextVal={...(bd),manual:{...(bd.manual||{}),[si]:true}};setFruitChecks(p=>({...p,[bk]:nextVal}));persistCheck(ev.id,'fruits',bk,nextVal);}} style={{marginTop:6,padding:"8px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:600,cursor:"pointer",minHeight:44}}>✓ {T2("Mark Done")}</button>}
                                  {!sRunning&&!sDone&&!prevOk2&&<div style={{marginTop:4,fontSize:11,color:C.faint}}>⏸ {T2("Previous step must finish first")}</div>}
                                </div>
                              </div>
                            );
                          })}
                          {steps.every((_,si)=>{return !!(bd.manual?.[si])||(bd.starts?.[si]&&steps[si].tm&&Math.floor((Date.now()-bd.starts[si])/1000)>=steps[si].tm);})&&!bd.ready&&(
                            <button onClick={(e)=>{e.stopPropagation();const nextVal={...(bd),ready:true,readyAt:new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})};setFruitChecks(p=>({...p,[bk]:nextVal}));persistCheck(ev.id,'fruits',bk,nextVal);}}
                              style={{width:"100%",padding:"14px",borderRadius:12,background:`linear-gradient(135deg,${C.green},#2A7A4A)`,color:"#fff",border:"none",fontSize:14,fontWeight:700,cursor:"pointer",marginTop:8,minHeight:48}}>
                              ✅ {T2("Mark as Ready")} — {b.name}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {selEvs.every(ev=>!safeArr(ev.menu).some(d=>sectionForDish(d)==="Fruits"))&&(
            <div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No fruits on this date's functions")}</div>
          )}
        </div>
      )}

      {/* ══════ FRUITS: Menu ══════ */}
      {selDept==="fruits"&&activeTab==="menu"&&(
        <div>
          {selEvs.map(ev=>{
            const fruitItems = safeArr(ev.menu).filter(d=>sectionForDish(d)==="Fruits");
            if(fruitItems.length===0) return null;
            return (
              <Card key={ev.id} style={{marginBottom:10,padding:"14px 16px"}}>
                <div style={{fontSize:13,fontWeight:700,color:C.text,marginBottom:2}}>{ev.guest}</div>
                <div style={{fontSize:12,color:C.muted,marginBottom:8}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")} · {fruitItems.length} {T2("beverages")}</div>
                <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                  {fruitItems.map((d,i)=><span key={i} style={{fontSize:11,padding:"6px 12px",borderRadius:8,background:"#D97A3E15",border:"1px solid #D97A3E30",color:"#D97A3E"}}>🍓 {d}</span>)}
                </div>
              </Card>
            );
          })}
          {selEvs.every(ev=>!safeArr(ev.menu).some(d=>sectionForDish(d)==="Fruits"))&&(
            <div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No fruits on this date's functions")}</div>
          )}
        </div>
      )}

      {/* ══════ TRANSPORT: Live Transport View ══════ */}
      {selDept==="transport"&&activeTab==="live"&&(()=>{
        const STATUSES=["🏠 At Base","📦 Loading","🚛 En Route","📍 At Venue","↩ Returning"];
        const STATUS_COLORS={"🏠 At Base":C.muted,"📦 Loading":C.amber,"🚛 En Route":C.gold,"📍 At Venue":C.green,"↩ Returning":"#5B8FD0"};
        function setVeh(vId,data){setVehStatus(p=>({...p,[vId]:{...(p[vId]||{status:"🏠 At Base",event:"",driver:"",trips:[]}),...data}}));}
        function logTrip(vId,action){setVehStatus(p=>{const v=p[vId]||{trips:[]};return{...p,[vId]:{...v,trips:[...safeArr(v.trips),{action,time:new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})}]}};});}

        const activeVeh = VEHICLES.filter(v=>(vehStatus[v.id]?.status||"🏠 At Base")!=="🏠 At Base").length;
        return(
          <div>
            <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>📍 {T2("Live Transport View")}</div>
            <div style={{fontSize:12,color:C.muted,marginBottom:16}}>{T2("Track all vehicles in real-time")}</div>

            {/* Fleet summary */}
            <div style={{display:"flex",gap:10,marginBottom:16,flexWrap:"wrap"}}>
              <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 16px"}}><div style={{fontSize:20,fontWeight:700,color:C.text}}>{VEHICLES.length}</div><div style={{fontSize:11,color:C.muted}}>{T2("Total Fleet")}</div></div>
              <div style={{background:C.greenBg,border:`1px solid ${C.greenBorder}`,borderRadius:10,padding:"10px 16px"}}><div style={{fontSize:20,fontWeight:700,color:C.green}}>{activeVeh}</div><div style={{fontSize:11,color:C.green}}>{T2("Active")}</div></div>
              <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 16px"}}><div style={{fontSize:20,fontWeight:700,color:C.muted}}>{VEHICLES.length-activeVeh}</div><div style={{fontSize:11,color:C.muted}}>{T2("At Base")}</div></div>
              <div style={{background:C.goldBg,border:`1px solid ${C.goldBorder}`,borderRadius:10,padding:"10px 16px"}}><div style={{fontSize:20,fontWeight:700,color:C.gold}}>{todayEvs.length}</div><div style={{fontSize:11,color:C.gold}}>{T2("Events Today")}</div></div>
            </div>

            {/* Vehicle cards */}
            {VEHICLES.map(v=>{
              const vs=vehStatus[v.id]||{status:"🏠 At Base",event:"",driver:"",trips:[]};
              const stColor=STATUS_COLORS[vs.status]||C.muted;
              const isActive=vs.status!=="🏠 At Base";
              
              return(
                <Card key={v.id} style={{marginBottom:8,padding:0,overflow:"hidden",border:`1.5px solid ${isActive?stColor+"60":C.border}`}}>
                  <div style={{padding:"14px 16px",display:"flex",gap:12,alignItems:"center"}}>
                    <div style={{fontSize:28,flexShrink:0}}>{v.icon}</div>
                    <div style={{flex:1}}>
                      <div style={{display:"flex",gap:8,alignItems:"center"}}>
                        <span style={{fontSize:14,fontWeight:700,color:C.text}}>{v.name}</span>
                        <span style={{fontSize:11,padding:"3px 10px",borderRadius:8,background:stColor+"15",color:stColor,fontWeight:600}}>{vs.status}</span>
                      </div>
                      <div style={{fontSize:11,color:C.muted,marginTop:2}}>{v.note}</div>
                      {vs.event&&<div style={{fontSize:12,color:C.gold,marginTop:3}}>📋 {vs.event}</div>}
                      {vs.driver&&<div style={{fontSize:11,color:C.muted,marginTop:1}}>🧑 {T2("Driver")}: {vs.driver}</div>}
                    </div>
                    {/* Status buttons */}
                    <div style={{display:"flex",flexDirection:"column",gap:4,flexShrink:0}}>
                      {vs.status==="🏠 At Base"&&<button onClick={()=>{setVeh(v.id,{status:"📦 Loading"});logTrip(v.id,"Loading started");}} style={{padding:"8px 14px",borderRadius:8,background:C.amber,color:"#fff",border:"none",fontSize:11,fontWeight:600,cursor:"pointer",minHeight:36}}>📦 {T2("Start Loading")}</button>}
                      {vs.status==="📦 Loading"&&<button onClick={()=>{setVeh(v.id,{status:"🚛 En Route"});logTrip(v.id,"Departed for venue");}} style={{padding:"8px 14px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:11,fontWeight:600,cursor:"pointer",minHeight:36}}>🚛 {T2("Dispatch")}</button>}
                      {vs.status==="🚛 En Route"&&<button onClick={()=>{setVeh(v.id,{status:"📍 At Venue"});logTrip(v.id,"Arrived at venue");}} style={{padding:"8px 14px",borderRadius:8,background:C.green,color:"#fff",border:"none",fontSize:11,fontWeight:600,cursor:"pointer",minHeight:36}}>📍 {T2("Arrived")}</button>}
                      {vs.status==="📍 At Venue"&&<button onClick={()=>{setVeh(v.id,{status:"↩ Returning"});logTrip(v.id,"Returning to base");}} style={{padding:"8px 14px",borderRadius:8,background:"#5B8FD0",color:"#fff",border:"none",fontSize:11,fontWeight:600,cursor:"pointer",minHeight:36}}>↩ {T2("Return")}</button>}
                      {vs.status==="↩ Returning"&&<button onClick={()=>{setVeh(v.id,{status:"🏠 At Base",event:"",driver:""});logTrip(v.id,"Back at base");}} style={{padding:"8px 14px",borderRadius:8,background:C.surface,color:C.text,border:`1px solid ${C.border}`,fontSize:11,fontWeight:600,cursor:"pointer",minHeight:36}}>🏠 {T2("At Base")}</button>}
                    </div>
                  </div>

                  {/* Assign event & driver (when loading) */}
                  {(vs.status==="📦 Loading"||vs.status==="🏠 At Base")&&!vs.event&&todayEvs.length>0&&(
                    <div style={{padding:"8px 16px",borderTop:`1px solid ${C.border}`,background:C.bg,display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                      <select value={vs.event||""} onChange={e=>setVeh(v.id,{event:e.target.value})} style={{flex:1,padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface,minHeight:36}}>
                        <option value="">{T2("Assign to event…")}</option>
                        {todayEvs.map(ev=><option key={ev.id} value={ev.guest+" · "+ev.venue}>{ev.guest} — {ev.venue}</option>)}
                      </select>
                      <input placeholder={T2("Driver name")} value={vs.driver||""} onChange={e=>setVeh(v.id,{driver:e.target.value})} style={{width:140,padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface,minHeight:36}}/>
                    </div>
                  )}

                  {/* Trip log */}
                  {safeArr(vs.trips).length>0&&(
                    <div style={{padding:"8px 16px",borderTop:`1px solid ${C.border}`,background:C.bg}}>
                      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                        {safeArr(vs.trips).map((trip,ti)=>(
                          <span key={ti} style={{fontSize:10,padding:"3px 8px",borderRadius:6,background:C.surface,border:`1px solid ${C.border}`,color:C.muted}}>
                            {trip.time} — {trip.action}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        );
      })()}

      {/* ══════ TRANSPORT: Kitchen Pickup (synced with Kitchen) ══════ */}
      {selDept==="transport"&&activeTab==="pickup"&&(()=>{
        const kt=kitchenTracking&&typeof kitchenTracking==="object"?kitchenTracking:{};
        // Only show events at venues needing dispatch (not base kitchens)
        const dispatchEvs=todayEvs.filter(ev=>!/pushpanjali|exotica/i.test(ev.venue));
        const allEvs=todayEvs;
        return(
          <div>
            <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>🔔 {T2("Kitchen Pickup Status")}</div>
            <div style={{fontSize:12,color:C.muted,marginBottom:16}}>{T2("Real-time sync with Kitchen. Dishes marked ready by chefs appear here.")}</div>

            {allEvs.length===0&&<div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No events today")}</div>}

            {allEvs.map(ev=>{
              const menu=kitchenTrackableDishes(ev);
              const needsDispatch=!/pushpanjali|exotica/i.test(ev.venue);
              const readyItems=menu.filter(name=>isKitchenDishReady(kt,ev.id,name));
              const allReady=readyItems.length===menu.length&&menu.length>0;
              const fullDispatched=!!(kt[ev.id]?.__dispatch_ready);

              return(
                <Card key={ev.id} style={{marginBottom:12,padding:0,overflow:"hidden",border:`1.5px solid ${fullDispatched?C.greenBorder:allReady?C.gold+"60":C.border}`}}>
                  <div style={{padding:"14px 16px",display:"flex",justifyContent:"space-between",alignItems:"center",borderBottom:`1px solid ${C.border}`}}>
                    <div>
                      <div style={{fontSize:14,fontWeight:700,color:C.text}}>{ev.guest}</div>
                      <div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")} · {T2("Dispatch")}: {calcDispatch(ev.time)}</div>
                      {!needsDispatch&&<div style={{fontSize:11,color:C.green,marginTop:2}}>✅ {T2("In-house venue — no transport needed")}</div>}
                    </div>
                    <div style={{textAlign:"center",flexShrink:0}}>
                      <div style={{fontSize:20,fontWeight:700,color:allReady?C.green:readyItems.length>0?C.amber:C.muted}}>{readyItems.length}/{menu.length}</div>
                      <div style={{fontSize:10,color:C.muted}}>{T2("ready")}</div>
                    </div>
                  </div>

                  {needsDispatch&&<div style={{padding:"10px 16px"}}>
                    {menu.map((name,idx)=>{
                      const d=kitchenDishState(kt,ev.id,name);
                      const isReady=!!d.ready;
                      // No per-dish "mark picked up" control exists anywhere in the
                      // app — d.dispatchReady/d.dispatchAt have no writer (see
                      // MEMORY.md Open Items). fullDispatched (the real, written
                      // whole-event __dispatch_ready flag) is folded in here so this
                      // badge still correctly flips once the function as a whole has
                      // been dispatched, instead of staying stuck forever.
                      const isDispatched=!!d.dispatchReady||fullDispatched;
                      const sec=sectionForDish(name);
                      const m2=SECTION_META[sec]||{color:C.muted,icon:"🍽"};
                      return(
                        <div key={idx} style={{display:"flex",gap:12,alignItems:"center",padding:"10px 0",borderBottom:idx<menu.length-1?`1px solid ${C.borderLight}`:"none"}}>
                          <div style={{width:28,height:28,borderRadius:8,background:isDispatched?C.green:isReady?C.amber:C.darkCard,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:isDispatched||isReady?"#fff":C.muted,flexShrink:0}}>
                            {isDispatched?"🚛":isReady?"✓":"⏳"}
                          </div>
                          <div style={{flex:1}}>
                            <div style={{fontSize:13,fontWeight:600,color:isDispatched?C.green:isReady?C.amber:C.text}}>{name}</div>
                            <div style={{fontSize:11,color:C.muted}}>{m2.icon} {sec} {isReady&&d.readyAt?`· ✅ ${T2("Ready")} ${d.readyAt}`:""} {isDispatched&&d.dispatchAt?`· 🚛 ${d.dispatchAt}`:""}</div>
                          </div>
                          {isReady&&!isDispatched&&<span style={{fontSize:11,padding:"4px 12px",borderRadius:8,background:C.amberBg,border:`1px solid ${C.amberBorder}`,color:C.amber,fontWeight:600,animation:"pulse 1.5s infinite"}}>🔔 {T2("Ready for Pickup")}</span>}
                          {isDispatched&&<span style={{fontSize:11,padding:"4px 12px",borderRadius:8,background:C.greenBg,border:`1px solid ${C.greenBorder}`,color:C.green,fontWeight:600}}>🚛 {T2("Picked Up")}</span>}
                          {!isReady&&<span style={{fontSize:11,color:C.muted}}>⏳ {T2("Cooking")}</span>}
                        </div>
                      );
                    })}

                    {allReady&&!fullDispatched&&(
                      <div style={{marginTop:10,padding:"10px 14px",background:C.amberBg,border:`1px solid ${C.amberBorder}`,borderRadius:10,textAlign:"center"}}>
                        <div style={{fontSize:14,fontWeight:700,color:C.amber}}>🔔 {T2("All dishes ready! Coordinate pickup with Kitchen.")}</div>
                      </div>
                    )}
                    {fullDispatched&&(
                      <div style={{marginTop:10,padding:"10px 14px",background:C.greenBg,border:`1px solid ${C.greenBorder}`,borderRadius:10,textAlign:"center"}}>
                        <div style={{fontSize:14,fontWeight:700,color:C.green}}>🚛 {T2("Dispatched at")} {kt[ev.id]?.__dispatch_time||""}</div>
                      </div>
                    )}
                  </div>}
                </Card>
              );
            })}
          </div>
        );
      })()}

      {/* ══════ TRANSPORT: Loading Checklist (per function menu) ══════ */}
      {selDept==="transport"&&activeTab==="checklist"&&(()=>{
        const kt=kitchenTracking&&typeof kitchenTracking==="object"?kitchenTracking:{};
        const dispatchEvs=todayEvs.filter(ev=>!/pushpanjali|exotica/i.test(ev.venue));
        return(
          <div>
            <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>📋 {T2("Loading Checklist")}</div>
            <div style={{fontSize:12,color:C.muted,marginBottom:16}}>{T2("Check off items as they are loaded into vehicles")}</div>

            {dispatchEvs.length===0&&<div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No venues need dispatch today")}</div>}

            {dispatchEvs.map(ev=>{
              const menu=kitchenTrackableDishes(ev);
              const ck=loadChecks[ev.id]||{};
              const loaded=Object.values(ck).filter(Boolean).length;
              const hasCold=menu.some(d=>COLD_ITEMS.some(ci=>d.toLowerCase().includes(ci.toLowerCase())));
              const extras=[
                {id:"chafing",name:T2("Chafing dishes & stands"),cat:"🔧"},
                {id:"fuel",name:T2("Fuel / Sterno cans"),cat:"🔧"},
                {id:"crockery",name:T2("Crockery & Cutlery"),cat:"🍽"},
                {id:"napkins",name:T2("Napkins & dustbins"),cat:"🧹"},
                {id:"gas",name:T2("Gas cylinders"),cat:"🔥"},
              ];
              if(hasCold) extras.push({id:"ice",name:T2("Ice & cold packs"),cat:"❄"});
              const allItems=[...menu.map((d,i)=>({id:"food_"+i,name:d,cat:"🍽",isFood:true})),...extras];
              const totalLoaded=allItems.filter(item=>ck[item.id]).length;

              return(
                <Card key={ev.id} style={{marginBottom:12,padding:0,overflow:"hidden"}}>
                  <div style={{padding:"14px 16px",display:"flex",justifyContent:"space-between",alignItems:"center",background:C.bg,borderBottom:`1px solid ${C.border}`}}>
                    <div>
                      <div style={{fontSize:14,fontWeight:700,color:C.text}}>{ev.guest}</div>
                      <div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")}</div>
                    </div>
                    <div style={{textAlign:"center"}}>
                      <div style={{fontSize:18,fontWeight:700,color:totalLoaded===allItems.length?C.green:C.amber}}>{totalLoaded}/{allItems.length}</div>
                      <div style={{fontSize:10,color:C.muted}}>{T2("loaded")}</div>
                    </div>
                  </div>
                  <div style={{padding:"10px 16px"}}>
                    {allItems.map(item=>{
                      const checked=!!ck[item.id];
                      const foodReady=item.isFood?isKitchenDishReady(kt,ev.id,item.name):true;
                      return(
                        <div key={item.id} onClick={()=>{if(!item.isFood||foodReady){const nextVal=!checked;setLoadChecks(p=>({...p,[ev.id]:{...(p[ev.id]||{}),[item.id]:nextVal}}));persistCheck(ev.id,'transport_load',item.id,nextVal);}}}
                          style={{display:"flex",gap:10,alignItems:"center",padding:"10px 0",borderBottom:`1px solid ${C.borderLight}`,cursor:(!item.isFood||foodReady)?"pointer":"default",opacity:item.isFood&&!foodReady?.4:1}}>
                          <div style={{width:24,height:24,borderRadius:6,border:`2px solid ${checked?C.green:C.border}`,background:checked?C.green:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                            {checked&&<span style={{color:"#fff",fontSize:10,fontWeight:700}}>✓</span>}
                          </div>
                          <div style={{flex:1}}>
                            <div style={{fontSize:13,fontWeight:checked?400:600,color:checked?C.green:C.text,textDecoration:checked?"line-through":"none"}}>{item.cat} {item.name}</div>
                            {item.isFood&&!foodReady&&<div style={{fontSize:10,color:C.amber}}>⏳ {T2("Waiting — Kitchen preparing")}</div>}
                            {item.isFood&&foodReady&&!checked&&<div style={{fontSize:10,color:C.green}}>✅ {T2("Ready from Kitchen")}</div>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {totalLoaded===allItems.length&&(
                    <div style={{padding:"12px 16px",borderTop:`1px solid ${C.border}`,background:C.greenBg,textAlign:"center"}}>
                      <div style={{fontSize:14,fontWeight:700,color:C.green}}>✅ {T2("All items loaded — vehicle ready to depart")}</div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        );
      })()}

      {/* ══════ ODC: Events ══════ */}
      {selDept==="odc"&&activeTab==="bookings"&&(()=>{
        const allOdcEvs = safeArr(events).filter(e=>/outdoor|odc/i.test(e.venue));
        const todayOdc2 = allOdcEvs.filter(e=>e.date===TODAY);
        const tomorrowOdc2 = allOdcEvs.filter(e=>e.date===TOMORROW);
        const upcomingOdc = allOdcEvs.filter(e=>e.date>TOMORROW).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
        const kt=kitchenTracking&&typeof kitchenTracking==="object"?kitchenTracking:{};
        const selOdcEv = allOdcEvs.find(e=>e.id===selOdcId)||(selOdcId?null:todayOdc2[0]||tomorrowOdc2[0]||upcomingOdc[0]||null);
        const activeOdcId = selOdcEv?.id||null;

        return(
          <div>
            {/* Gopal status */}
            <Card style={{marginBottom:12,padding:"12px 14px",background:C.darkCard,border:"1px solid #E8D5A3"}}>
              <div style={{display:"flex",gap:10,alignItems:"center"}}>
                <div style={{width:40,height:40,borderRadius:10,background:C.gold,display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontSize:18,fontWeight:700}}>G</div>
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:700,color:C.text}}>Gopal — {T2("ODC Lead")}</div>
                  <div style={{fontSize:10,color:todayOdc2.length>0?C.red:C.green}}>{todayOdc2.length>0?`🔴 ${T2("Committed to ODC today")} — ${T2("in-house venues lose oversight")}`:`✅ ${T2("Available for in-house venues")}`}</div>
                </div>
                <div style={{textAlign:"center"}}><div style={{fontSize:20,fontWeight:700,color:C.gold}}>{allOdcEvs.length}</div><div style={{fontSize:10,color:C.muted}}>{T2("Total ODC")}</div></div>
              </div>
            </Card>

            {/* Summary tiles */}
            <div style={{display:"flex",gap:10,marginBottom:14,flexWrap:"wrap"}}>
              <div style={{flex:1,minWidth:80,background:todayOdc2.length>0?C.redBg:C.surface,border:`1px solid ${todayOdc2.length>0?C.redBorder:C.border}`,borderRadius:10,padding:"10px 14px",textAlign:"center"}}>
                <div style={{fontSize:20,fontWeight:700,color:todayOdc2.length>0?C.red:C.text}}>{todayOdc2.length}</div>
                <div style={{fontSize:10,color:C.muted}}>{T2("Today")}</div>
              </div>
              <div style={{flex:1,minWidth:80,background:C.amberBg,border:`1px solid ${C.amberBorder}`,borderRadius:10,padding:"10px 14px",textAlign:"center"}}>
                <div style={{fontSize:20,fontWeight:700,color:C.amber}}>{tomorrowOdc2.length}</div>
                <div style={{fontSize:10,color:C.muted}}>{T2("Tomorrow")}</div>
              </div>
              <div style={{flex:1,minWidth:80,background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 14px",textAlign:"center"}}>
                <div style={{fontSize:20,fontWeight:700,color:C.text}}>{upcomingOdc.length}</div>
                <div style={{fontSize:10,color:C.muted}}>{T2("Upcoming")}</div>
              </div>
              <div style={{flex:1,minWidth:80,background:C.goldBg,border:`1px solid ${C.goldBorder}`,borderRadius:10,padding:"10px 14px",textAlign:"center"}}>
                <div style={{fontSize:20,fontWeight:700,color:C.gold}}>{allOdcEvs.reduce((s,e)=>s+(+e.pax||0),0)}</div>
                <div style={{fontSize:10,color:C.muted}}>{T2("Total Pax")}</div>
              </div>
            </div>

            {allOdcEvs.length===0&&<div style={{textAlign:"center",padding:40,background:C.bg,borderRadius:12,color:C.muted,fontSize:13}}>{T2("No ODC events scheduled")}</div>}

            {/* Booking list */}
            {[{label:T2("Today"),evs:todayOdc2,color:C.red},{label:T2("Tomorrow"),evs:tomorrowOdc2,color:C.amber},{label:T2("Upcoming"),evs:upcomingOdc,color:C.muted}].map(group=>{
              if(group.evs.length===0) return null;
              return(
                <div key={group.label} style={{marginBottom:16}}>
                  <div style={{fontSize:12,fontWeight:700,color:group.color,marginBottom:8,textTransform:"uppercase"}}>{group.label} ({group.evs.length})</div>
                  {group.evs.map(ev=>{
                    const isSel=activeOdcId===ev.id;
                    const menu=kitchenTrackableDishes(ev);
                    const readyCount=menu.filter(name=>{const d=kitchenDishState(kt,ev.id,name);return d.ready||d.dispatchReady;}).length;
                    return(
                      <Card key={ev.id} onClick={()=>setSelOdcId(isSel?null:ev.id)} style={{marginBottom:8,padding:0,overflow:"hidden",cursor:"pointer",border:`2px solid ${isSel?C.gold:C.border}`}}>
                        <div style={{padding:"14px 16px"}}>
                          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                            <div>
                              <div style={{fontSize:15,fontWeight:700,color:C.text,fontFamily:"var(--font-display)"}}>{ev.guest}</div>
                              <div style={{fontSize:12,color:C.muted,marginTop:3}}>📍 {ev.venue} · ⏰ {ev.time} · 👥 {ev.pax} {T2("pax")}</div>
                              <div style={{fontSize:12,color:C.muted}}>{describeEventMenu(ev)} · {menu.length} {T2("dishes")} · 🚛 {T2("Dispatch")}: {calcDispatch(ev.time)}</div>
                              {ev.date>TODAY&&<div style={{fontSize:11,color:C.muted,marginTop:2}}>📅 {ev.date}</div>}
                            </div>
                            <div style={{textAlign:"center",flexShrink:0}}>
                              <div style={{fontSize:18,fontWeight:700,color:readyCount===menu.length&&menu.length>0?C.green:readyCount>0?C.amber:C.muted}}>{readyCount}/{menu.length}</div>
                              <div style={{fontSize:10,color:C.muted}}>{T2("ready")}</div>
                            </div>
                          </div>
                          {ev.special&&<div style={{background:C.redBg,border:`1px solid ${C.redBorder}`,borderRadius:8,padding:"6px 10px",fontSize:11,color:C.red,marginTop:8}}>⚠ {ev.special}</div>}
                        </div>

                        {/* Expanded detail */}
                        {isSel&&(
                          <div style={{borderTop:`1px solid ${C.border}`,padding:"12px 16px",background:C.bg}}>
                            {/* Menu breakdown by section */}
                            <div style={{fontSize:11,fontWeight:700,color:C.muted,textTransform:"uppercase",marginBottom:8}}>🍽 {T2("Menu Breakdown")}</div>
                            {(()=>{
                              const bySec={};
                              menu.forEach((n,i)=>{const s=sectionForDish(n);if(!bySec[s])bySec[s]=[];bySec[s].push({name:n,idx:i});});
                              return Object.entries(bySec).map(([sec,items])=>{
                                const m2=SECTION_META[sec]||{color:C.muted,icon:"🍽"};
                                const rd=items.filter(it=>{const d=kitchenDishState(kt,ev.id,it.name);return d.ready||d.dispatchReady;}).length;
                                return(
                                  <div key={sec} style={{marginBottom:6}}>
                                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:2}}>
                                      <span style={{fontSize:12,fontWeight:600,color:m2.color}}>{m2.icon} {sec}</span>
                                      <span style={{fontSize:11,color:rd===items.length?C.green:C.muted}}>{rd}/{items.length}</span>
                                    </div>
                                    <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                                      {items.map((d,di)=>{
                                        const st=kitchenDishState(kt,ev.id,d.name);
                                        const rdy=!!(st.ready||st.dispatchReady);
                                        return <span key={di} style={{fontSize:10,padding:"2px 8px",borderRadius:6,background:rdy?C.greenBg:C.surface,border:`1px solid ${rdy?C.greenBorder:C.border}`,color:rdy?C.green:C.text}}>{rdy?"✓ ":""}{d.name}</span>;
                                      })}
                                    </div>
                                  </div>
                                );
                              });
                            })()}

                            {/* Key info grid */}
                            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,marginTop:12}}>
                              <div style={{background:C.surface,borderRadius:8,padding:"8px 10px",textAlign:"center"}}>
                                <div style={{fontSize:11,color:C.muted}}>{T2("Venue")}</div>
                                <div style={{fontSize:12,fontWeight:600,color:C.text}}>{ev.venue}</div>
                              </div>
                              <div style={{background:C.surface,borderRadius:8,padding:"8px 10px",textAlign:"center"}}>
                                <div style={{fontSize:11,color:C.muted}}>{T2("Lead")}</div>
                                <div style={{fontSize:12,fontWeight:600,color:C.gold}}>Gopal</div>
                              </div>
                              <div style={{background:C.surface,borderRadius:8,padding:"8px 10px",textAlign:"center"}}>
                                <div style={{fontSize:11,color:C.muted}}>{T2("Dispatch")}</div>
                                <div style={{fontSize:12,fontWeight:600,color:C.gold}}>{calcDispatch(ev.time)}</div>
                              </div>
                            </div>
                          </div>
                        )}
                      </Card>
                    );
                  })}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* ══════ ODC: Kitchen Tasks (full KitchenHub for ODC events) ══════ */}
      {selDept==="odc"&&activeTab==="kitchen"&&(
        <Suspense fallback={<div style={{display:"flex",alignItems:"center",justifyContent:"center",padding:"80px 20px",color:C.muted,fontSize:13}}>{T2("Loading…")}</div>}>
          <KitchenHub events={events} kitchenTracking={kitchenTracking} setKitchenTracking={setKitchenTracking} lang={lang} odcOnly={true}/>
        </Suspense>
      )}

      {/* ══════ ODC: Site Checklist ══════ */}
      {selDept==="odc"&&activeTab==="checklist"&&(()=>{
        const ODC_PHASES = [
          {phase:"site",label:T2("Site Recce"),icon:"📍",checks:[
            {id:"venue_confirm",l:T2("Venue confirmed & keys received")},{id:"power",l:T2("Power supply checked")},{id:"water",l:T2("Water supply available")},{id:"parking",l:T2("Vehicle parking identified")},{id:"kitchen_area",l:T2("Kitchen setup area marked")},{id:"guest_flow",l:T2("Guest entry/exit flow planned")}]},
          {phase:"equipment",label:T2("Equipment"),icon:"🔧",checks:[
            {id:"generators",l:T2("Generators positioned & tested")},{id:"gas_cylinders",l:T2("Gas cylinders loaded")},{id:"tandoors",l:T2("Tandoors & burners setup")},{id:"fridge",l:T2("Fridge truck at site")},{id:"tables",l:T2("Tables & counters placed")},{id:"tent",l:T2("Kitchen tent / shade ready")}]},
          {phase:"food",label:T2("Food Dispatch"),icon:"🍛",checks:[
            {id:"dry_load",l:T2("Dry items loaded & checked")},{id:"cold_load",l:T2("Cold items in fridge truck")},{id:"crockery",l:T2("Crockery loaded per checklist")},{id:"consumables",l:T2("Gas, coal, napkins, dustbins")},{id:"staff_food",l:T2("Staff meals packed")}]},
          {phase:"service",label:T2("On-Site Service"),icon:"🍽️",checks:[
            {id:"buffet_ready",l:T2("Buffet counters dressed")},{id:"live_counters",l:T2("Live counters operational")},{id:"water_station",l:T2("Water & welcome drink ready")},{id:"staff_uniform",l:T2("All staff in uniform")},{id:"gopal_walkthrough",l:T2("Gopal final walkthrough done")}]},
          {phase:"teardown",label:T2("Teardown"),icon:"📦",checks:[
            {id:"food_packed",l:T2("Leftover food packed")},{id:"equipment_count",l:T2("Equipment count verified")},{id:"crockery_count",l:T2("Crockery count — breakage noted")},{id:"site_clean",l:T2("Site cleaned")},{id:"vehicles_loaded",l:T2("All vehicles loaded & departed")}]},
        ];
        const allOdc = [...odcEvs,...tomorrowOdc];
        return (
          <div>
            {allOdc.map(ev=>{
              const evChecks = odcChecks[ev.id]||{};
              return (
                <Card key={ev.id} style={{marginBottom:12,padding:0,overflow:"hidden"}}>
                  <div style={{padding:"12px 16px",background:C.wineBg,borderBottom:`1px solid ${C.wineBorder}`}}>
                    <div style={{fontSize:13,fontWeight:700,color:C.gold}}>{ev.guest}</div>
                    <div style={{fontSize:12,color:C.muted}}>{ev.date===TODAY?T2("Today"):T2("Tomorrow")} · {ev.time} · {ev.pax} {T2("pax")}</div>
                  </div>
                  {ODC_PHASES.map(phase=>{
                    const doneCt = phase.checks.filter(c=>evChecks[phase.phase+"_"+c.id]).length;
                    return (
                      <div key={phase.phase} style={{padding:"12px 16px",borderBottom:`1px solid ${C.borderLight}`}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
                          <span style={{fontSize:12,fontWeight:700,color:C.text}}>{phase.icon} {phase.label}</span>
                          <span style={{fontSize:10,fontWeight:600,color:doneCt===phase.checks.length?C.green:C.muted}}>{doneCt}/{phase.checks.length}</span>
                        </div>
                        {phase.checks.map(c=>{
                          const key = phase.phase+"_"+c.id;
                          const done = !!evChecks[key];
                          return (
                            <div key={c.id} onClick={()=>{const nextVal=!done;setOdcChecks(p=>({...p,[ev.id]:{...(p[ev.id]||{}),[key]:nextVal}}));persistCheck(ev.id,'odc',key,nextVal);}}
                              style={{display:"flex",gap:8,alignItems:"center",padding:"4px 0",cursor:"pointer"}}>
                              <div style={{width:20,height:20,borderRadius:3,border:`2px solid ${done?C.green:C.border}`,background:done?C.green:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                                {done&&<span style={{color:"#fff",fontSize:10}}>✓</span>}
                              </div>
                              <span style={{fontSize:11,color:done?C.green:C.text,textDecoration:done?"line-through":"none"}}>{c.l}</span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </Card>
              );
            })}
            {allOdc.length===0&&<div style={{textAlign:"center",padding:24,background:C.bg,borderRadius:10,color:C.muted,fontSize:12}}>{T2("No ODC events scheduled")}</div>}
          </div>
        );
      })()}

      <MenuSectionChecklistModal open={!!menuByCategoryEv} onClose={()=>setMenuByCategoryEv(null)} event={menuByCategoryEv} lang={lang}
        onPrint={()=>{ setMenuByCategoryPrintEv(menuByCategoryEv); setMenuByCategoryEv(null); }} />
      <MenuSectionChecklistPrint event={menuByCategoryPrintEv} onClose={()=>setMenuByCategoryPrintEv(null)} lang={lang} />

    </div>
  );
}

export { DeptView };


