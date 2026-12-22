// Ambria FnB — Closing
// A standalone screen recording how a function's production actually went:
// made qty, leftover qty and notes per dish, against the event's planned
// target (production_plans). Used to live as a sub-tab inside Kitchen Hub —
// moved out to its own sidebar screen/permission so access to it can be
// granted independently of the rest of Kitchen Hub (see
// SCREEN_PERMISSIONS_DEFAULT.production_closing in data/permissions.js).
import React, { useState, useEffect, useRef } from "react";
import { pinnedDeptForDish } from '../data/salesConfig.js';
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { TODAY, safeArr } from '../utils/helpers.js';
import { supabase } from '../lib/supabase.js';
import { getCatIdForDish, RECIPE_DB, dishLabel } from '../data/recipeData.js';
import { Card } from './SharedUI.jsx';
import { K, type, tone } from '../utils/theme.js';
import { ripple } from '../utils/ripple.js';
import { Icon } from './Icons.jsx';
import { KStableLabel } from './KitchenUI.jsx';

// Venue tint for the calendar's event chips + the event-list rail — same
// small lookup KitchenHub.jsx/FunctionPlansHub.jsx each keep their own copy
// of; no shared export exists for it since it's cosmetic only.
const ANA_VP = {"Ambria Pushpanjali":{code:"AP",c:"#D85A30"},"Ambria Exotica":{code:"AE",c:"#BA7517"},"Manaktala Farm":{code:"MKT",c:"#2563EB"},"Ambria Restro":{code:"AR",c:"#1D9E75"},"Outdoor Catering (ODC)":{code:"ODC",c:"#7F77DD"},"Ambria Manaktala":{code:"AM",c:"#BA7517"}};
const anaGp = v => ANA_VP[v] || {code:"EV",c:"#2563EB"};

function ClosingView({ events, lang="en", currentUser=null }) {
  const T2 = s => T(s, lang);

  // Safe menu array — same shape/rules as KitchenHub.jsx's own copy (dishes
  // tagged outsourced, or belonging to a third-party caterer, never show up
  // here; ice cream/tea/coffee are pinned to Beverages regardless of the
  // event's own menu mirror).
  function menuArr(ev) {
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
    arr = arr.filter(n => !pinnedDeptForDish(n));
    return arr;
  }

  const evList = safeArr(events);

  // Section tablet filtering — same as KitchenHub.jsx's own copy, in case
  // this screen's permission is ever granted to a section_* role alongside
  // Kitchen Hub's own sub-tabs.
  const isSectionUser = currentUser?.role?.startsWith('section_');
  const userCats = currentUser?.sop_categories;
  const hasCats = Array.isArray(userCats) && userCats.length > 0;
  const allowedCatIds = isSectionUser ? (hasCats ? userCats : null) : null;

  const [closeEventId, setCloseEventId] = useState(null); // eventId whose closing is being edited
  // On a narrow (single-column) container, the day's function list and its
  // detail are stacked in DOM order, so a busy day means scrolling past
  // every other card before reaching the one just tapped — looking like the
  // wrong function's detail had appeared out of nowhere. On a wide
  // container the rail and the detail already sit side by side, so this is
  // a no-op there (nothing to scroll to).
  const detailRef = useRef(null);
  useEffect(()=>{
    if(!closeEventId) return;
    const id = requestAnimationFrame(()=>{
      detailRef.current?.scrollIntoView({behavior:"smooth", block:"nearest"});
    });
    return ()=>cancelAnimationFrame(id);
  }, [closeEventId]);
  const [closeRows, setCloseRows] = useState({}); // {dishName: production_closings row} for closeEventId
  const [planRows, setPlanRows] = useState({}); // {dishName: target_yield_kg} for closeEventId
  const [closeSaving, setCloseSaving] = useState(new Set()); // dish names currently saving
  const [closeCalYr, setCloseCalYr] = useState(()=>new Date().getFullYear());
  const [closeCalMo, setCloseCalMo] = useState(()=>new Date().getMonth());
  const [closeSelDate, setCloseSelDate] = useState(null); // selected date on the calendar ("YYYY-MM-DD")
  const [closeSectionOpen, setCloseSectionOpen] = useState({}); // {catId: bool} — collapsible section state, default collapsed
  const [closeExcludeUI, setCloseExcludeUI] = useState(false); // event-level "don't affect ordering" toggle (derived from any row on load)
  // Per-dish card collapse state. Undefined means "use the default for this
  // dish's status" (collapsed to a one-line summary once closed, open while
  // still pending) — only an explicit tap overrides that default, so newly
  // closing a dish auto-collapses it without needing its id added here.
  const [closeDishOpen, setCloseDishOpen] = useState({}); // {dishName: bool}
  const [closeNotesOpen, setCloseNotesOpen] = useState({}); // {dishName: bool} — Notes field shown even though empty

  // Load production_closings for the selected event.
  useEffect(()=>{
    if(!closeEventId){ setCloseRows({}); setCloseExcludeUI(false); return; }
    let cancelled=false;
    supabase.from('production_closings').select('*').eq('event_id', closeEventId).then(({data,error})=>{
      if(cancelled) return;
      if(error){ console.error('[production_closings load]', error); setCloseRows({}); setCloseExcludeUI(false); return; }
      const map={};
      (data||[]).forEach(row=>{ map[row.dish_name]=row; });
      setCloseRows(map);
      setCloseExcludeUI((data||[]).some(r => r.exclude_from_ordering));
    }).catch(e=>{ if(!cancelled) console.error('[production_closings load]', e); });
    return ()=>{ cancelled=true; };
  },[closeEventId]);

  // Load the selected event's own planned yields (just this one event —
  // KitchenHub's Planning tab needs every upcoming event's plan rows at
  // once, this screen only ever needs the one currently selected).
  useEffect(()=>{
    // Cleared up front, not just on deselect — otherwise, in the one round
    // trip between picking a new event and this fetch returning, a dish name
    // shared with the PREVIOUS event's planned yields could get that stale
    // value written into THIS event's planned_kg on save (saveClosing reads
    // planRows live, not a snapshot taken when the save started).
    setPlanRows({});
    if(!closeEventId){ return; }
    let cancelled=false;
    supabase.from('production_plans').select('dish_name, target_yield_kg').eq('event_id', closeEventId).then(({data,error})=>{
      if(cancelled) return;
      if(error){ console.error('[production_plans load]', error); setPlanRows({}); return; }
      const map={};
      (data||[]).forEach(row=>{ map[row.dish_name]=row.target_yield_kg; });
      setPlanRows(map);
    }).catch(e=>{ if(!cancelled) console.error('[production_plans load]', e); });
    return ()=>{ cancelled=true; };
  },[closeEventId]);

  // Save (upsert) a single field patch for a dish's closing row.
  // `patch` = one of {made_kg, leftover_kg, leftover_pcs, notes, exclude_from_ordering}.
  // Bails out on empty writes when no row exists to avoid creating noise rows on tab-through.
  async function saveClosing(dish, patch, ctx){
    if(!ctx) return;
    const existingLocal = closeRows[dish];
    if(!existingLocal){
      const val = patch[Object.keys(patch)[0]];
      if(val==='' || val==null || val===false) return;
      // This save is about to turn a still-pending (collapsed-by-default-open)
      // dish into a closed one, which would otherwise flip its card to the
      // collapsed summary mid-edit — unmounting whatever the user was still
      // typing into its other, not-yet-blurred fields. Pin it explicitly
      // open first, synchronously, before the row's own state ever updates.
      setCloseDishOpen(p=> p[dish]===undefined ? {...p,[dish]:true} : p);
    }
    setCloseSaving(p=>{const s=new Set(p);s.add(dish);return s;});
    try{
      const normNum = v => (v===''||v==null) ? null : (parseFloat(v)||0);
      // Fresh-fetch-then-merge: closeRows is loaded ONCE per event with no
      // realtime, so two people editing different fields of the same dish
      // around the same time each built their save from a snapshot that
      // predates the other's write — the second save's stale "existing"
      // overwrote the first person's change with whatever this tab had
      // loaded before it happened. Re-fetching immediately before writing
      // narrows that window to one round trip instead of however long this
      // tab's been open, and writing only the touched columns (an UPDATE,
      // not an upsert of the whole row) means a field this save never meant
      // to touch can't be clobbered even within that window.
      const fresh = await supabase.from('production_closings').select('*').eq('event_id', ctx.evId).eq('dish_name', dish).maybeSingle();
      if(fresh.error) throw fresh.error;
      const existing = fresh.data;
      const plannedKg = planRows[dish];
      const patchCols = { closed_by: currentUser?.name || currentUser?.id || 'Unknown' };
      if('made_kg' in patch) patchCols.made_kg = normNum(patch.made_kg);
      if('leftover_kg' in patch) patchCols.leftover_kg = normNum(patch.leftover_kg) ?? 0;
      if('leftover_pcs' in patch) patchCols.leftover_pcs = normNum(patch.leftover_pcs);
      if('notes' in patch) patchCols.notes = String(patch.notes||'').trim() || null;
      if(plannedKg !== undefined) patchCols.planned_kg = plannedKg;

      if(existing){
        const {data, error} = await supabase.from('production_closings').update(patchCols).eq('id', existing.id).select();
        if(error) throw error;
        if(data && data[0]) setCloseRows(p=>({...p,[dish]:data[0]}));
        return;
      }
      const fullRow = {
        event_id: ctx.evId, event_date: ctx.evDate, venue: ctx.venue, dish_name: dish,
        planned_kg: plannedKg ?? null,
        leftover_kg: 'leftover_kg' in patch ? (normNum(patch.leftover_kg) ?? 0) : 0,
        leftover_pcs: 'leftover_pcs' in patch ? normNum(patch.leftover_pcs) : null,
        notes: 'notes' in patch ? (String(patch.notes||'').trim() || null) : null,
        // exclude flag is event-level now — a brand-new row inherits closeExcludeUI
        exclude_from_ordering: closeExcludeUI ?? false,
        closed_by: patchCols.closed_by,
      };
      // Only set when this save actually touches it — until the made_kg
      // migration has been applied, an insert that always sent this key
      // (even as null) would fail PostgREST's column check for every brand
      // new closing row, not just ones recording a made qty.
      if('made_kg' in patch) fullRow.made_kg = normNum(patch.made_kg);
      const ins = await supabase.from('production_closings').insert(fullRow).select();
      if(ins.error){
        if(ins.error.code !== '23505') throw ins.error;
        // Another device created this dish's row in the gap between our
        // fetch and this insert — fall through to a normal update instead
        // of losing the write entirely.
        const retry = await supabase.from('production_closings').select('*').eq('event_id', ctx.evId).eq('dish_name', dish).maybeSingle();
        if(retry.error) throw retry.error;
        if(retry.data){
          const upd = await supabase.from('production_closings').update(patchCols).eq('id', retry.data.id).select();
          if(upd.error) throw upd.error;
          if(upd.data && upd.data[0]) setCloseRows(p=>({...p,[dish]:upd.data[0]}));
        }
      } else if(ins.data && ins.data[0]) setCloseRows(p=>({...p,[dish]:ins.data[0]}));
    } catch(e){
      console.error('[saveClosing]', dish, e);
      alert('Failed to save closing for '+dish+': '+(e.message||e));
    } finally {
      setCloseSaving(p=>{const s=new Set(p);s.delete(dish);return s;});
    }
  }

  // Toggle the event-level "don't affect ordering" flag.
  // Bulk-updates every existing closing row for the event so schema stays per-dish while UI is event-level.
  // If no rows exist yet, only local state is updated — new rows created via saveClosing will inherit it.
  async function toggleEventExclude(newVal, ctx){
    if(!ctx) return;
    setCloseExcludeUI(newVal);
    const dishesWithRows = Object.keys(closeRows);
    if(dishesWithRows.length === 0) return;
    try {
      const {error} = await supabase
        .from('production_closings')
        .update({ exclude_from_ordering: newVal })
        .eq('event_id', ctx.evId);
      if(error) throw error;
      setCloseRows(p => {
        const next = {};
        Object.entries(p).forEach(([k,v]) => { next[k] = {...v, exclude_from_ordering: newVal}; });
        return next;
      });
    } catch(e){
      console.error('[toggleEventExclude]', e);
      alert('Failed to update event flag: '+(e.message||e));
      setCloseExcludeUI(!newVal);
    }
  }

  const closableEvs = evList
    .filter(e => e.date <= TODAY)
    .sort((a,b)=>{
      if(a.date!==b.date) return b.date.localeCompare(a.date);
      return (b.time||"").localeCompare(a.time||"");
    });
  const uniqueDates = [...new Set(closableEvs.map(e=>e.date))].sort().reverse();
  const selDate = closeSelDate || uniqueDates[0] || TODAY;
  const dateEvs = closableEvs.filter(e=>e.date===selDate);
  const selEv = closeEventId ? closableEvs.find(e=>e.id===closeEventId) : null;
  const evDishes = selEv ? menuArr(selEv) : [];
  const fmtDate = d => { try { return new Date(d+"T00:00").toLocaleDateString("en-IN",{day:"numeric",month:"short",weekday:"short"}); } catch(e){ return d; } };
  const fmtTime = t => (t||"").slice(0,5);
  const ctx = selEv ? {evId:selEv.id, evDate:selEv.date, venue:selEv.venue||""} : null;

  // Calendar cell math (mirrors Kitchen Hub's Planning/Analytics tabs)
  const pad2 = n => String(n).padStart(2,"0");
  const MO_N = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const DY = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const first = new Date(closeCalYr,closeCalMo,1).getDay();
  const dim = new Date(closeCalYr,closeCalMo+1,0).getDate();
  const prevDim = new Date(closeCalYr,closeCalMo,0).getDate();
  const cells = [];
  for(let i=first-1;i>=0;i--) cells.push({d:prevDim-i,c:false});
  for(let i=1;i<=dim;i++) cells.push({d:i,c:true});
  while(cells.length<42) cells.push({d:cells.length-first-dim+1,c:false});
  const cDate = cell => cell.c?`${closeCalYr}-${pad2(closeCalMo+1)}-${pad2(cell.d)}`:null;
  const eod = d => closableEvs.filter(e=>e.date===d);
  const prevMo = ()=>{if(closeCalMo===0){setCloseCalMo(11);setCloseCalYr(y=>y-1);}else setCloseCalMo(m=>m-1);};
  const nextMo = ()=>{if(closeCalMo===11){setCloseCalMo(0);setCloseCalYr(y=>y+1);}else setCloseCalMo(m=>m+1);};
  const todayS = TODAY;

  // Section-scoped filter for chef users
  const allowedCats = allowedCatIds;
  const filteredDishes = allowedCats
    ? evDishes.filter(d => { const cid = getCatIdForDish(d); return cid && allowedCats.includes(cid); })
    : evDishes;

  // Group by SOP category
  const grouped = new Map();
  filteredDishes.forEach(dish => {
    const cid = getCatIdForDish(dish) || '__unmapped';
    if(!grouped.has(cid)){
      const cat = RECIPE_DB.cats.find(c=>c.id===cid) || {id:cid, name:cid==='__unmapped'?'Unmapped':cid, icon:'🍽'};
      grouped.set(cid, {cat, items:[]});
    }
    grouped.get(cid).items.push(dish);
  });
  const orderedGroups = [
    ...RECIPE_DB.cats.filter(c=>grouped.has(c.id)).map(c=>grouped.get(c.id)),
    ...(grouped.has('__unmapped') ? [grouped.get('__unmapped')] : [])
  ];

  // Stats
  const closedCount = filteredDishes.filter(d => closeRows[d]).length;
  const totalLeftoverKg = filteredDishes.reduce((n, d) => n + (parseFloat(closeRows[d]?.leftover_kg) || 0), 0);
  const fmtKg = v => (v>=0.01 ? v.toFixed(1).replace(/\.0$/,"") : "0");

  return (
    <div className="kh-scope" style={{position:"relative",display:"flex",flexDirection:"column",height:"100%",minHeight:0}}>
      <div style={{padding:"20px 24px 40px",overflowY:"auto"}}>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:18}}>
          <Icon name="check" size={20} strokeWidth={1.9} style={{color:K.brandText}}/>
          <span style={{fontSize:19,fontWeight:700,letterSpacing:"-0.3px",color:K.hdrTitle}}>{T2("Closing")}</span>
        </div>

        <div className="kh-an">
          <div className="kh-an-row">
          <div className="kh-an-cal" style={{minWidth:0}}>
          <div style={{backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:20,
            overflow:"hidden",boxShadow:K.shadowCard}}>
            <div style={{display:"flex",alignItems:"center",gap:10,padding:"16px 20px",flexWrap:"wrap"}}>
              <span style={{width:42,height:42,borderRadius:13,flexShrink:0,background:"#F0EEE7",
                color:K.hdrMeta,display:"flex",alignItems:"center",justifyContent:"center",marginRight:4}}>
                <Icon name="calendarDays" size={19} strokeWidth={1.8} />
              </span>
              <div style={{...type.sectionHead,fontSize:28,fontWeight:700,color:K.hdrTitle,letterSpacing:"-0.4px",marginRight:6}}>
                <KStableLabel labels={MO_N.map(m=>T2(m)+" "+closeCalYr)}>{T2(MO_N[closeCalMo])} {closeCalYr}</KStableLabel>
              </div>
              <button onClick={prevMo} className="kh-calnav kh-tapmin" aria-label={T2("Previous month")}
                style={{width:34,height:34,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
                  cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="chevronL" size={15} strokeWidth={2.1} />
              </button>
              <button onClick={nextMo} className="kh-calnav kh-tapmin" aria-label={T2("Next month")}
                style={{width:34,height:34,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
                  cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="chevronR" size={15} strokeWidth={2.1} />
              </button>
              <button onClick={()=>{setCloseCalYr(new Date().getFullYear());setCloseCalMo(new Date().getMonth());setCloseSelDate(TODAY);setCloseEventId(null);}}
                className="kh-calnav"
                style={{marginLeft:6,padding:"8px 20px",borderRadius:999,background:"#FFFFFF",
                  border:`1px solid ${K.cardWarmLine}`,color:K.textBody,fontFamily:K.fontBody,
                  fontSize:13,fontWeight:700,cursor:"pointer"}}>{T2("Today")}</button>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",background:"#F4F2EC",
              borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`}}>
              {DY.map(d=><div key={d} style={{textAlign:"center",fontFamily:K.fontBody,fontSize:12,
                fontWeight:600,color:K.hdrMeta,padding:"9px 0"}}>{T2(d)}</div>)}
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))"}}>
              {cells.map((cell,i)=>{
                const dt = cDate(cell);
                const evs = dt?eod(dt):[];
                const isToday = dt===todayS;
                const isSel = dt===selDate;
                const isFuture = dt && dt > todayS;
                const clickable = dt && !isFuture;
                const shownEvs = isFuture ? [] : evs.slice(0,1);
                // Phone width: a text chip (venue dot + guest name) has no
                // room to breathe in a ~50px cell and was the actual source
                // of the "janky" calendar — not the grid itself. Below it
                // becomes a row of plain venue-colored dots (no text), which
                // the day's own cell can always fit; .kh-calchips/.kh-caldots
                // (theme.js) toggle which of the two renders, by viewport
                // width, so this is CSS-only and needs no resize listener.
                const dotEvs = isFuture ? [] : evs.slice(0,3);
                const dotMore = isFuture ? 0 : evs.length - dotEvs.length;
                return(
                  <div key={i} onClick={()=>{if(!clickable)return;setCloseSelDate(dt);setCloseEventId(null);}}
                    className={`kh-calcellbox${clickable?" kh-calcell":""}`}
                    style={{padding:3,cursor:clickable?"pointer":"default",minWidth:0,
                      borderBottom:`1px solid ${K.lineSoft}`,borderRight:(i%7)<6?`1px solid ${K.lineSoft}`:"none",
                      opacity:cell.c?(isFuture?.5:1):.32}}>
                    <div style={{height:"100%",borderRadius:10,padding:"4px 5px",overflow:"hidden",
                      background:isSel?K.sageSel:isToday?"#F6EFDD":"transparent",
                      border:`1px solid ${isToday?K.goldSoft:"transparent"}`}}>
                      <div style={{display:"flex",marginBottom:2}}>
                        <span style={{minWidth:20,height:20,padding:"0 5px",borderRadius:999,boxSizing:"border-box",
                          display:"inline-flex",alignItems:"center",justifyContent:"center",
                          fontFamily:K.fontBody,fontSize:13,fontVariantNumeric:"tabular-nums",
                          fontWeight:isToday||isSel?700:500,
                          background:isToday?"#F2D9C8":"transparent",
                          color:isSel?K.sageText:isToday?K.gold:K.textBody}}>{cell.d}</span>
                      </div>
                      {/* display is CSS-only (.kh-calchips/.kh-caldots in theme.js,
                          toggled by viewport width) — an inline display here would
                          outrank that media query and defeat the toggle, which is
                          exactly what was showing both the chip AND the dots at once
                          on phone. */}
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
                        {!isFuture&&evs.length>shownEvs.length&&(
                          <span style={{fontFamily:K.fontBody,fontSize:11,fontWeight:700,color:K.hdrMeta,paddingLeft:6}}>
                            +{evs.length-shownEvs.length} {T2("more")}
                          </span>
                        )}
                      </div>
                      <div className="kh-caldots" style={{alignItems:"center",gap:3,height:7}}>
                        {dotEvs.map(ev=>{
                          const vc = anaGp(ev.venue);
                          return <span key={ev.id} title={ev.guest||""} style={{width:5,height:5,borderRadius:"50%",background:vc.c,flexShrink:0,display:"block"}}/>;
                        })}
                        {dotMore>0 && (
                          <span style={{fontFamily:K.fontBody,fontSize:8.5,fontWeight:700,color:K.hdrMeta,lineHeight:1}}>+{dotMore}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          </div>{/* end .kh-an-cal */}

          <div className="kh-an-rail" style={{minWidth:0}}>
          {selDate && (
            <div>
              <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:11,flexWrap:"wrap"}}>
                <span style={{...type.sectionHead,fontSize:19,color:K.hdrTitle}}>{fmtDate(selDate)}</span>
                <span style={{display:"inline-flex",alignItems:"center",gap:7,padding:"5px 12px",borderRadius:K.rPill,
                  background:dateEvs.length?K.brandBg:K.surfaceAlt,border:`1px solid ${dateEvs.length?K.brandBorder:K.line}`,
                  fontSize:12.5,fontWeight:700,color:dateEvs.length?K.brandText:K.textFaint}}>
                  {dateEvs.length} {dateEvs.length===1?T2("event"):T2("events")}
                </span>
              </div>
              <div className="kh-soprows">
                {dateEvs.map(ev=>{
                  const isSel = closeEventId===ev.id;
                  const mc = menuArr(ev).length;
                  const vc = anaGp(ev.venue);
                  return (
                    <button key={ev.id} onClick={()=>setCloseEventId(ev.id)} className="kh-sopcard kh-cardart-sm kh-rip" onPointerDown={ripple}
                      style={{display:"block",width:"100%",textAlign:"left",padding:"14px 16px",borderRadius:16,cursor:"pointer",
                        backgroundColor:isSel?K.brandBg:K.cardWarm,
                        border:`1px solid ${isSel?K.brand:K.cardWarmLine}`,borderLeft:`4px solid ${vc.c}`,
                        boxShadow:K.shadowCard,fontFamily:K.fontBody}}>
                      <span style={{display:"block",fontSize:15,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle,
                        overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest||T2("Function")}</span>
                      <span style={{display:"flex",alignItems:"center",gap:7,marginTop:5,fontSize:12.5,color:K.hdrMeta,flexWrap:"wrap"}}>
                        <Icon name="users" size={13} strokeWidth={1.9}/>{ev.pax} pax
                        <span style={{color:K.textFaint}}>·</span>
                        <Icon name="utensils" size={13} strokeWidth={1.9}/>{mc} {T2("dishes")}
                        {ev.venue&&<><span style={{color:K.textFaint}}>·</span><span style={{color:vc.c,fontWeight:600}}>{ev.venue}</span></>}
                      </span>
                    </button>
                  );
                })}
                {dateEvs.length===0 && (
                  <div style={{gridColumn:"1 / -1",padding:"26px 18px",textAlign:"center",backgroundColor:K.cardWarm,
                    border:`1px solid ${K.cardWarmLine}`,borderRadius:16,fontSize:13,color:K.hdrMeta}}>
                    {T2("No events on this date")}
                  </div>
                )}
              </div>
            </div>
          )}
          </div>{/* end .kh-an-rail */}

          <div className="kh-an-below" ref={detailRef}>
          {!selEv && (
            <div className="kh-cardart-sm" style={{padding:"28px 20px",textAlign:"center",backgroundColor:K.brandSoft,
              border:`1px solid ${K.brandBorder}`,borderRadius:20,boxShadow:K.shadowCard}}>
              <div style={{color:K.brand,display:"flex",justifyContent:"center",marginBottom:10,opacity:.75}}>
                <Icon name="chefHat" size={34} strokeWidth={1.5}/>
              </div>
              <div style={{fontSize:16,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle}}>{T2("No event selected")}</div>
              <div style={{fontSize:13,color:K.hdrMeta,marginTop:4}}>{T2("Pick a date above, then choose the event to record its closing.")}</div>
            </div>
          )}

          {selEv && (<>
            {(()=>{
              const allClosed = closedCount===filteredDishes.length && filteredDishes.length>0;
              const tiles = [{n:closedCount+"/"+filteredDishes.length,l:T2("closed"),t:allClosed?"ok":closedCount>0?"brand":"idle",i:"check"}];
              if(totalLeftoverKg>0) tiles.push({n:fmtKg(totalLeftoverKg)+" kg",l:T2("leftover"),t:"warn",i:"box"});
              return(
              <div style={{padding:"16px 20px",borderRadius:18,backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,
                boxShadow:K.shadowCard,marginBottom:14}}>
                <div style={{display:"flex",alignItems:"center",gap:20,flexWrap:"wrap"}}>
                  <span style={{width:46,height:46,borderRadius:14,flexShrink:0,background:K.brand,color:K.hdrBadgeIcon,
                    display:"flex",alignItems:"center",justifyContent:"center"}}>
                    <Icon name="utensils" size={21} strokeWidth={1.8}/>
                  </span>
                  <div style={{flex:"1 1 230px",minWidth:200}}>
                    <div style={{...type.cardTitle,fontSize:17,color:K.hdrTitle}}>{selEv.guest||T2("Function")}</div>
                    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginTop:4,
                      fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta}}>
                      <span>{fmtDate(selEv.date)}</span>
                      {selEv.time&&(<><span style={{color:K.textFaint}}>·</span><span>{fmtTime(selEv.time)}</span></>)}
                      {selEv.venue&&(<><span style={{color:K.textFaint}}>·</span><span>{selEv.venue}</span></>)}
                      <span style={{color:K.textFaint}}>·</span>
                      <span>{selEv.pax} {T2("pax")}</span>
                      <span style={{color:K.textFaint}}>·</span>
                      <span>{filteredDishes.length}{allowedCats?"/"+evDishes.length:""} {T2("dishes")}</span>
                    </div>
                  </div>
                  <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
                    {tiles.map(s=>{const tn=tone(s.t);return(
                      <div key={s.l} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 14px",borderRadius:13,
                        background:s.t==="idle"?"#FFFFFF":tn.bg,border:`1px solid ${s.t==="idle"?K.cardWarmLine:tn.border}`}}>
                        <span style={{color:s.t==="idle"?K.textFaint:tn.fg,display:"flex",flexShrink:0}}><Icon name={s.i} size={16} strokeWidth={1.9}/></span>
                        <div>
                          <div style={{fontFamily:K.fontBody,fontSize:18,fontWeight:700,lineHeight:1.1,fontVariantNumeric:"tabular-nums",
                            color:s.t==="idle"?K.textFaint:tn.fg}}>{s.n}</div>
                          <div style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,marginTop:1,whiteSpace:"nowrap"}}>{s.l}</div>
                        </div>
                      </div>);})}
                  </div>
                </div>
                <label style={{display:"flex",alignItems:"center",gap:12,padding:"11px 14px",borderRadius:13,marginTop:14,cursor:"pointer",
                  background:closeExcludeUI?K.warnBg:"#FFFFFF",border:`1px solid ${closeExcludeUI?K.warnBorder:K.cardWarmLine}`}}>
                  <input type="checkbox" checked={closeExcludeUI} onChange={e=>toggleEventExclude(e.target.checked, ctx)} style={{width:18,height:18,accentColor:K.brand,cursor:"pointer",flexShrink:0}}/>
                  <div style={{flex:1}}>
                    <div style={{display:"flex",alignItems:"center",gap:7,fontFamily:K.fontBody,fontSize:13.5,fontWeight:700,color:closeExcludeUI?K.warn:K.hdrTitle}}><Icon name="alert" size={14} strokeWidth={2.1}/>{T2("Don't affect future ordering")}</div>
                    <div style={{fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta,marginTop:2}}>{T2("Use for daily / repeat functions where a slight over-order is fine. Applies to every dish in this event.")}</div>
                  </div>
                </label>
              </div>);
            })()}

            {filteredDishes.length===0 && (
              <Card style={{padding:"20px",textAlign:"center"}}>
                <div style={{fontSize:12,color:C.muted}}>{allowedCats?T2("No dishes in your section for this event."):T2("This event has no dishes on its menu.")}</div>
              </Card>
            )}

            <div className="kh-secgrid" style={{marginBottom:10}}>
            {orderedGroups.map(group=>{
              const isOpen = !!closeSectionOpen[group.cat.id];
              const secClosed = group.items.filter(d=>closeRows[d]).length;
              const secPct = group.items.length>0 ? Math.round(secClosed/group.items.length*100) : 0;
              const secDone = secClosed===group.items.length;
              return(
                <div key={group.cat.id} style={{borderRadius:16,border:`1px solid ${K.cardWarmLine}`,
                  backgroundColor:K.cardWarm,boxShadow:K.shadowCard,overflow:"hidden",gridColumn:isOpen?"1 / -1":undefined}}>
                  <button onClick={()=>setCloseSectionOpen(p=>({...p,[group.cat.id]:!p[group.cat.id]}))}
                    className="kh-secrow kh-rip" onPointerDown={ripple} aria-expanded={isOpen}
                    style={{width:"100%",display:"flex",flexDirection:"column",alignItems:"stretch",gap:12,padding:"14px 16px",
                      background:"transparent",border:"none",cursor:"pointer",textAlign:"left",fontFamily:K.fontBody}}>
                    <span style={{display:"flex",alignItems:"center",gap:12,minWidth:0}}>
                      <span style={{width:36,height:36,borderRadius:11,flexShrink:0,background:K.sageBg,
                        border:`1px solid ${K.sageBorder}`,fontSize:17,lineHeight:1,
                        display:"flex",alignItems:"center",justifyContent:"center"}}>{group.cat.icon||"\u{1F37D}"}</span>
                      <span style={{flex:1,minWidth:0}}>
                        <span style={{display:"block",fontSize:14,fontWeight:700,color:K.hdrTitle,
                          overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{group.cat.name||group.cat.id}</span>
                        <span style={{display:"block",fontSize:12,color:K.hdrMeta,marginTop:2,fontVariantNumeric:"tabular-nums"}}>
                          {secClosed}/{group.items.length} {T2("closed")}
                        </span>
                      </span>
                      {secDone&&<span style={{color:K.ok,display:"flex",flexShrink:0}}><Icon name="check" size={16} strokeWidth={2.3}/></span>}
                      <span style={{display:"flex",flexShrink:0,color:K.textFaint,transition:"transform .15s",
                        transform:isOpen?"rotate(90deg)":"rotate(0)"}}>
                        <Icon name="chevronR" size={16} strokeWidth={2.2}/>
                      </span>
                    </span>
                    <span style={{display:"flex",alignItems:"center",gap:9}}>
                      <span style={{flex:1,height:7,background:K.lineSoft,borderRadius:999,overflow:"hidden"}}>
                        <span style={{display:"block",height:"100%",width:secPct+"%",background:group.cat.color||K.brand,borderRadius:999}}/>
                      </span>
                      <span style={{fontSize:12,fontWeight:700,color:K.hdrMeta,fontVariantNumeric:"tabular-nums",minWidth:34,textAlign:"right"}}>{secPct}%</span>
                    </span>
                  </button>
                  {isOpen && (<div className="kh-closegrid" style={{padding:"0 16px 16px"}}>{group.items.map(dish=>{
                    const row = closeRows[dish];
                    const planKg = planRows[dish] ?? null;
                    const mkg = row?.made_kg;
                    const lkg = row?.leftover_kg;
                    const lpcs = row?.leftover_pcs;
                    const notes = row?.notes || "";
                    const isSaving = closeSaving.has(dish);
                    const isClosed = !!row;
                    // A closed dish defaults to a collapsed one-line summary
                    // (87 dishes of full-height cards was the "huge" layout
                    // this replaces); a still-pending dish defaults open,
                    // since that's the one needing action. Either default is
                    // just a fallback — an explicit tap always wins.
                    const dishOpen = closeDishOpen[dish] ?? !isClosed;
                    const notesOpen = closeNotesOpen[dish] ?? !!notes;
                    const miniField = (label, value, field, placeholder, inputMode, step) => (
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{...type.label,fontSize:8.5,letterSpacing:".5px",color:K.hdrMeta,marginBottom:2}}>{T2(label)}</div>
                        <input type="number" step={step} inputMode={inputMode}
                          defaultValue={value??""}
                          key={field+"-"+dish+"-"+(row?.id||"new")}
                          onBlur={e=>saveClosing(dish, {[field]:e.target.value}, ctx)}
                          placeholder={placeholder}
                          style={{width:"100%",boxSizing:"border-box",padding:"6px 8px",borderRadius:8,border:`1px solid ${K.line}`,fontSize:13.5,fontWeight:700,color:K.text,fontVariantNumeric:"tabular-nums",fontFamily:K.fontBody,outline:"none",background:"#FFFFFF",height:30}}/>
                      </div>
                    );
                    if (!dishOpen) {
                      // Collapsed summary row — tap re-opens it for correction.
                      return (
                        <button key={dish} onClick={()=>setCloseDishOpen(p=>({...p,[dish]:true}))}
                          className="kh-rip" onPointerDown={ripple}
                          style={{width:"100%",display:"flex",alignItems:"center",gap:10,padding:"10px 12px",
                            borderRadius:12,border:`1px solid ${K.okBorder}`,background:K.okBg,textAlign:"left",
                            cursor:"pointer",fontFamily:K.fontBody}}>
                          <span style={{color:K.ok,display:"flex",flexShrink:0}}><Icon name="check" size={15} strokeWidth={2.3}/></span>
                          <span style={{flex:1,minWidth:0}}>
                            <div style={{fontSize:13.5,fontWeight:700,color:K.hdrTitle,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{dishLabel(dish, lang)}</div>
                            <div style={{fontSize:11.5,color:K.hdrMeta,marginTop:1,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                              {T2("Made")} {mkg??0} kg · {T2("Leftover")} {lkg??0} kg{notes?" 📝":""}
                            </div>
                          </span>
                          <span style={{color:K.textFaint,flexShrink:0,display:"flex"}}><Icon name="chevronR" size={14} strokeWidth={2.1} style={{transform:"rotate(90deg)"}}/></span>
                        </button>
                      );
                    }
                    return(
                      <div key={dish} style={{borderRadius:12,border:`1px solid ${isClosed?K.okBorder:K.cardWarmLine}`,backgroundColor:isClosed?K.okBg:"#FFFFFF",boxShadow:K.shadowCard,padding:"10px 12px"}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8,marginBottom:8}}>
                          {/* minWidth:0 (not a fixed 180) lets the dish name
                              actually shrink/wrap instead of permanently
                              squeezing the status badge beside it into less
                              space than its own text needs — that squeeze is
                              what was clipping "Closed" down to a bare "C"
                              against this card's own overflow:hidden. */}
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{fontSize:13.5,fontWeight:700,letterSpacing:"-0.2px",color:K.hdrTitle,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{dishLabel(dish, lang)}</div>
                            {planKg!=null && <div style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:10.5,color:K.brandText,background:K.brandBg,border:`1px solid ${K.brandBorder}`,borderRadius:K.rPill,padding:"2px 8px",marginTop:4,fontWeight:600}}>🎯 {planKg} kg</div>}
                          </div>
                          <div style={{display:"flex",alignItems:"center",gap:6,flexShrink:0}}>
                            <div style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:11,fontWeight:700,whiteSpace:"nowrap",color:isSaving?K.warn:isClosed?K.ok:K.textFaint}}>{isSaving?<><Icon name="refresh" size={12} strokeWidth={2.1}/>{T2("Saving")}…</>:isClosed?<><Icon name="check" size={12} strokeWidth={2.3}/>{T2("Closed")}</>:null}</div>
                            {isClosed && (
                              <button onClick={()=>setCloseDishOpen(p=>({...p,[dish]:false}))} aria-label={T2("Collapse")}
                                style={{display:"flex",color:K.textFaint,background:"none",border:"none",cursor:"pointer",padding:2}}>
                                <Icon name="chevronR" size={13} strokeWidth={2.1} style={{transform:"rotate(-90deg)"}}/>
                              </button>
                            )}
                          </div>
                        </div>
                        <div style={{display:"flex",alignItems:"flex-end",gap:6}}>
                          {miniField("Made", mkg, "made_kg", "kg", "decimal", "0.1")}
                          {miniField("Left.", lkg, "leftover_kg", "kg", "decimal", "0.1")}
                          {miniField("Pcs", lpcs, "leftover_pcs", "—", "numeric", "1")}
                          {!notesOpen && (
                            <button onClick={()=>setCloseNotesOpen(p=>({...p,[dish]:true}))}
                              style={{flexShrink:0,display:"flex",alignItems:"center",gap:4,padding:"0 9px",height:30,
                                borderRadius:8,border:`1px dashed ${K.idleBorder}`,background:K.idleBg,color:K.hdrMeta,
                                fontSize:10.5,fontWeight:700,whiteSpace:"nowrap",cursor:"pointer",fontFamily:K.fontBody}}>
                              + {T2("Note")}
                            </button>
                          )}
                        </div>
                        {notesOpen && (
                          <div style={{marginTop:8}}>
                            <div style={{...type.label,fontSize:8.5,letterSpacing:".5px",color:K.hdrMeta,marginBottom:2}}>{T2("Notes")}</div>
                            <input type="text"
                              defaultValue={notes}
                              key={"nts-"+dish+"-"+(row?.id||"new")}
                              onBlur={e=>saveClosing(dish, {notes:e.target.value}, ctx)}
                              placeholder={T2("optional")}
                              style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${K.line}`,fontSize:13,color:K.text,background:"#FFFFFF",boxSizing:"border-box",fontFamily:K.fontBody,outline:"none"}}/>
                          </div>
                        )}
                      </div>
                    );
                  })}</div>)}
                </div>
              );
            })}
            </div>

            <div style={{marginTop:20,padding:"12px 16px",borderRadius:12,backgroundColor:K.cardWarm,
              border:`1px solid ${K.cardWarmLine}`,display:"flex",alignItems:"center",justifyContent:"center",
              gap:8,fontSize:12.5,color:K.hdrMeta}}>
              <Icon name="check" size={14} strokeWidth={2}/>
              {T2("Each field saves on its own as soon as you leave it")}
            </div>
          </>)}
          </div>{/* end .kh-an-below */}
          </div>{/* end .kh-an-row */}
        </div>
      </div>
    </div>
  );
}

export { ClosingView };
