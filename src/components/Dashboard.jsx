// Ambria FnB — Dashboard (light mode redesign)
import React, { useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { C, SECTION_META, AMBRIA_VENUES } from '../data/constants.js';
import { T } from '../data/translations.js';
import { TODAY, TOMORROW, DAY_AFTER, TODAY_LABEL, CUR_YEAR, relDate, safeArr, safePct } from '../utils/helpers.js';
import { Avatar, DonutChart, Card, Btn, Chip } from './SharedUI.jsx';
import { K, type } from '../utils/theme.js';
import { Icon, KToast, ModalWatermark, KStableLabel } from './KitchenUI.jsx';
import { ripple } from '../utils/ripple.js';
import { useIsMobile } from '../utils/useIsMobile.js';
import { MenuEditor } from './MenuEditor.jsx';
import DishMappingModal from './DishMappingModal.jsx';
import { MENU_PACKAGES, MENU_PACKAGE_SECTIONS, describeEventMenu } from '../data/menuPackages.js';
import { findRecipeForDish, resolveDishStore, isDishNoSopMarked } from '../data/recipeData.js';
import { isKitchenDishReady, kitchenTrackableDishes, clearKitchenTrackingForRemovedDishes } from '../lib/kitchenDishKey.js';
import { EVENT_VENUES } from '../data/staffData.js';
import { logActivity } from './ActivityLog.jsx';
import { supabase } from '../lib/supabase.js';
import { filterAutoSeedable, computePackageSwitchDiff } from '../lib/menuItemOps.js';
import { overridesWithoutOldPackageLocalIds } from '../lib/menuSectionOverrides.js';
import { resolveEffectiveFunctionType } from '../lib/eventItems.js';
import { VENUE_PALETTE, venueTone } from '../data/venuePalette.js';
import { dbSubscribe } from '../lib/db.js';
import { LmsReviewPanel } from './LmsReviewPanel.jsx';

const FIELD_LABEL = {...type.label,fontSize:10.5,letterSpacing:.7,color:K.hdrMeta,marginBottom:5};
// A stable empty-array reference for "no events on this date" — returning a
// fresh `[]` from evsOn() every call would give every empty calendar cell
// its own unique-but-equal-looking array, which is harmless for rendering
// but pointless garbage on a 42-cell grid evaluated every render.
const NO_EVS = [];

// Every form field sits in its own panel with an icon naming it. A bare stack
// of label-over-input gave the eye no way to find one field among eleven; the
// icon is what you actually scan for.
//
// Declared at module scope, NOT inside Dashboard. Defined in the render body it
// is a brand-new component type on every render, so React unmounts and remounts
// the input inside it each time — which drops focus after a single keystroke
// and makes the form impossible to type into.
function FieldCard({icon,label,required,full,wide,children}) {
  // kh-fieldcard / -ico / kh-fc-wide: phone layout in theme.js (no panel, no
  // icon, two-up grid; "wide" fields keep a full row there).
  return (
    <div className={"kh-fieldcard"+(wide?" kh-fc-wide":"")} style={{gridColumn:full?"1/-1":undefined,display:"flex",alignItems:"flex-start",gap:13,
      padding:"11px 13px",borderRadius:14,backgroundColor:"#FFFDF8",
      border:`1px solid ${K.cardWarmLine}`}}>
      <span className="kh-fieldcard-ico" style={{width:34,height:34,borderRadius:11,flexShrink:0,background:"#F6F0E3",
        border:`1px solid ${K.goldSoft}`,color:K.gold,
        display:"flex",alignItems:"center",justifyContent:"center"}}>
        <Icon name={icon} size={16} strokeWidth={1.8}/>
      </span>
      <div style={{minWidth:0,flex:1}}>
        <div style={FIELD_LABEL}>{label}{required&&<span style={{color:K.danger,marginLeft:3}}>*</span>}</div>
        {children}
      </div>
    </div>
  );
}

// Shared by the menus table and the upcoming cards. Written once because two
// pagers that behave differently on the same screen is worse than either.
//
// The page numbers are windowed: upcoming runs to 243 functions, which is 31
// pages, and printing 31 buttons is not a control — it is a second problem.
// First, last, and the current page with one either side; gaps become an
// ellipsis. The menus table has 4 pages and simply never hits the windowing.
function pageWindow(page, pages) {
  if (pages <= 7) return Array.from({length:pages},(_,i)=>i+1);
  const out = [1];
  const lo = Math.max(2, page-1), hi = Math.min(pages-1, page+1);
  if (lo > 2) out.push("…");
  for (let n = lo; n <= hi; n++) out.push(n);
  if (hi < pages-1) out.push("…");
  out.push(pages);
  return out;
}

function Pager({page,pages,onPage,from,shown,total,T2}) {
  const btn = (extra) => ({
    minWidth:30, height:30, padding:"0 9px", borderRadius:999, cursor:"pointer",
    fontFamily:K.fontBody, fontSize:12.5, fontWeight:600,
    background:"#FFFFFF", color:K.textBody, border:`1px solid ${K.cardWarmLine}`,
    fontVariantNumeric:"tabular-nums", display:"flex", alignItems:"center", justifyContent:"center",
    ...extra,
  });
  return (
    <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",width:"100%"}}>
      <span style={{fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>
        {total===0
          ? T2("Nothing to show")
          : `${T2("Showing")} ${from+1}–${Math.min(from+shown,total)} ${T2("of")} ${total}`}
      </span>
      {pages>1&&(
        <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:6}}>
          <button onClick={()=>onPage(Math.max(1,page-1))} disabled={page===1}
            aria-label={T2("Previous page")} className={page===1?undefined:"kh-calnav"}
            style={btn({width:30,padding:0,color:page===1?K.textFaint:K.textBody,
              cursor:page===1?"not-allowed":"pointer"})}>
            <Icon name="chevronL" size={14} strokeWidth={2.2}/>
          </button>
          {pageWindow(page,pages).map((n,i)=> n==="…"
            ? <span key={"g"+i} style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textFaint,padding:"0 2px"}}>…</span>
            : <button key={n} onClick={()=>onPage(n)} className={n===page?undefined:"kh-calnav"}
                aria-current={n===page?"page":undefined}
                style={btn(n===page?{background:K.brand,color:"#FFFFFF",border:`1px solid ${K.brand}`,fontWeight:700}:{})}>
                {n}
              </button>
          )}
          <button onClick={()=>onPage(Math.min(pages,page+1))} disabled={page===pages}
            aria-label={T2("Next page")} className={page===pages?undefined:"kh-calnav"}
            style={btn({width:30,padding:0,color:page===pages?K.textFaint:K.textBody,
              cursor:page===pages?"not-allowed":"pointer"})}>
            <Icon name="chevronR" size={14} strokeWidth={2.2}/>
          </button>
        </div>
      )}
    </div>
  );
}

// Display only: LMS names arrive as "JAYA MALHOTRA" or "vivek singh"; every
// list on this screen shows them in Title Case (same rule as Upcoming Events).
// Mixed-case names are left exactly as typed. Never written back.
const niceName = g => { g=String(g||""); return (g===g.toUpperCase()||g===g.toLowerCase())
  ? g.toLowerCase().replace(/(^|[\s/(.-])([a-z])/g,(m,a,b)=>a+b.toUpperCase()) : g; };

// Display only: "19:00" reads as "7:00 PM"; anything else is shown as typed.
const niceTime = t => { const s=String(t||"").trim(); const m=/^(\d{1,2}):(\d{2})$/.exec(s);
  return m ? `${(+m[1])%12||12}:${m[2]} ${+m[1]>=12?"PM":"AM"}` : s; };
// Minutes since midnight for ordering a day's functions ("19:00" and
// "7:30 PM" both occur, so text order is wrong). Unknown times sort last.
const timeMins = t => { const m=String(t||"").trim().match(/^(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/);
  if(!m) return 9999; let h=+m[1]%24; const ap=(m[3]||"").toUpperCase();
  if(ap==="PM"&&h<12) h+=12; if(ap==="AM"&&h===12) h=0; return h*60+(+m[2]); };

function Dashboard({events,setEvents,kitchenTracking,setKitchenTracking,lang="en",currentUser=null,empDb=[]}) {
  const T2 = s => T(s, lang);
  const isMobile = useIsMobile();
  const [fyTipOpen, setFyTipOpen] = useState(false); // hover popover on the FY total tile
  const [lmsSyncing, setLmsSyncing] = useState(false);
  const [lmsResult, setLmsResult] = useState(null); // {status,events_upserted,...} or {status:'error',message}
  const [lmsLastSync, setLmsLastSync] = useState(null); // timestamp string

  // Admin-only "needs review" count — see LmsReviewPanel.jsx for the full
  // story (2026-11-15 incident: 26 real functions silently hidden by a
  // lms-sync bug, sat unnoticed for over a month with nothing but an Edge
  // Function log line). missingCount comes straight off the live `events`
  // prop (already realtime-synced by App.jsx); lms_sync_review has no other
  // subscriber in the app, so it gets its own here.
  const [lmsReviewOpenCount, setLmsReviewOpenCount] = useState(0);
  const [showLmsReview, setShowLmsReview] = useState(false);
  const isAdminUser = currentUser?.role === 'admin';
  React.useEffect(() => {
    if (!isAdminUser || !supabase) return undefined;
    function loadCount() {
      supabase.from('lms_sync_review').select('id', { count: 'exact', head: true }).eq('status', 'open')
        .then(({ count }) => setLmsReviewOpenCount(count || 0))
        .catch((e) => console.error('[Dashboard] lms_sync_review count failed:', e));
    }
    loadCount();
    const unsub = dbSubscribe('lms_sync_review', loadCount);
    return () => { unsub(); };
  }, [isAdminUser]);
  const lmsMissingCount = useMemo(() => (Array.isArray(events) ? events.filter((e) => e && !e.is_deleted && e.lms_missing_since).length : 0), [events]);
  const lmsReviewCount = lmsReviewOpenCount + lmsMissingCount;

  // Check last sync time on mount
  React.useEffect(()=>{
    try{const t=localStorage.getItem('ambria_lms_last_sync');if(t)setLmsLastSync(t);}catch(e){}
  },[]);

  async function syncLms(){
    if(lmsSyncing)return;
    setLmsSyncing(true);setLmsResult(null);
    try{
      if(!supabase){setLmsResult({status:'error',message:'Supabase not connected'});setLmsSyncing(false);return;}
      const { data, error } = await supabase.functions.invoke('lms-sync',{
        body:{triggered_by:currentUser?.id||currentUser?.staff_id||'admin'}
      });
      if(error) throw new Error(error.message||'Edge function error');
      setLmsResult(data);
      const now=new Date().toLocaleString('en-IN',{hour:'2-digit',minute:'2-digit',day:'numeric',month:'short',timeZone:'Asia/Kolkata'});
      setLmsLastSync(now);
      try{localStorage.setItem('ambria_lms_last_sync',now);}catch(e){}
    }catch(err){
      setLmsResult({status:'error',message:err.message||String(err)});
    }
    setLmsSyncing(false);
  }
  // Possibly-cancelled (flagged missing from the LMS sync) functions are
  // dropped from every Dashboard list/calendar entirely rather than shown
  // with a badge. The underlying events row is untouched -- auto-delete on
  // this signal is still permanently disabled (see lms-sync/index.ts) -- so
  // this only hides it from the UI; nothing is destroyed.
  const safeEvs = useMemo(function(){
    return Array.isArray(events)?events.filter(e=>e&&typeof e.date==="string"&&e.date.length===10&&!e.lms_missing_since):NO_EVS;
  }, [events]);
  const today = new Date(); today.setHours(0,0,0,0);
  const todayStr = TODAY;
  // Venue master, not a hardcoded list — see Access Manager's "Manage
  // Sections & Venues". This is how "Ambria Restro" was able to quietly go
  // missing from this exact dropdown before: a copy here had drifted from
  // every other screen's own copy of "the venue list".
  const VENUES = EVENT_VENUES;
  const pad = n => String(n).padStart(2,"0");

  // Venue colours live in data/venuePalette.js, shared with Service Ops' calendar.
  const VP = VENUE_PALETTE;
  const gp = venueTone;

  // One badge shape for every pill on this screen. They used to be declared
  // inline at each site with their own radius, padding and weight, so LMS,
  // "dishes ready" and the caterer flag were three different objects.
  const badgeStyle = (fg,bg,border) => ({
    display:"inline-block", padding:"3px 9px", borderRadius:999,
    fontFamily:K.fontBody, fontSize:11, fontWeight:700, whiteSpace:"nowrap",
    background:bg, color:fg, border:`1px solid ${border}`,
  });
  // The date tile. Tinted by venue, which is the only place the venue's colour
  // appears in a row other than its spine.
  const evDateTile = (dateStr,p,cls) => {
    const d = new Date(dateStr+"T00:00");
    return(
      <div className={cls} style={{width:54,height:54,borderRadius:14,background:p.bg,flexShrink:0,
        display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center"}}>
        <div style={{fontFamily:K.fontBody,fontSize:19,fontWeight:700,color:p.c,lineHeight:1,
          fontVariantNumeric:"tabular-nums"}}>{d.getDate()}</div>
        <div style={{fontFamily:K.fontBody,fontSize:9.5,fontWeight:700,color:p.c,
          textTransform:"uppercase",letterSpacing:.5,marginTop:2}}>{d.toLocaleString("en",{month:"short"})}</div>
      </div>
    );
  };

  // Phone: the two alert cards sit side by side as compact tiles while both
  // are closed - icon, the count, Review, then a short label and one line.
  // Opening either one (same header, same toggle) shows it full width.
  const alertTile = (n,label,sub) => (
    /* Reads like the totals strip above it: the number first and large, the
       alert mark tucked in the corner, then what it counts, then when and
       Review on one line. */
    <div style={{flex:1,minWidth:0}}>
      <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}}>
        <span style={{fontFamily:K.fontBody,fontSize:22,fontWeight:700,color:K.hdrTitle,lineHeight:1,
          letterSpacing:"-0.6px",fontVariantNumeric:"tabular-nums",marginTop:2}}>{n}</span>
        <span style={{width:26,height:26,borderRadius:8,flexShrink:0,background:K.dangerBg,
          border:`1px solid ${K.dangerBorder}`,color:K.danger,display:"flex",alignItems:"center",justifyContent:"center"}}>
          <Icon name="alert" size={13} strokeWidth={2.1}/>
        </span>
      </div>
      <div style={{fontFamily:K.fontBody,fontSize:12.5,fontWeight:600,color:K.hdrTitle,marginTop:6,lineHeight:1.25,
        whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{label}</div>
      <div style={{display:"flex",alignItems:"center",gap:6,marginTop:3}}>
        <span style={{flex:1,minWidth:0,fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,
          whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{sub}</span>
        <span style={{display:"inline-flex",alignItems:"center",gap:1,flexShrink:0,
          fontFamily:K.fontBody,fontSize:11.5,fontWeight:700,color:K.danger}}>
          {T2("Review")}<Icon name="chevronR" size={12} strokeWidth={2.4}/>
        </span>
      </div>
    </div>
  );
  // Phone: tapping a tile opens its list in a bottom sheet over the page
  // (the same sheet as a calendar day) instead of unfolding it in place and
  // pushing the calendar a screen down. Rendered in place at z 990, under
  // this screen's own Edit / Map-dish dialogs (z 1000), so Confirm or Map
  // dish opens on top of the sheet and closing it lands back on the list.
  // Faint brand art for the phone's bottom sheets (calendar day, alert
  // lists): the leaves and toque glyphs of KitchenUI's ModalWatermark, sized
  // for a tall sheet. Goes on a sheet's NON-scrolling outer panel so it stays
  // put while the list scrolls over it.
  // Leaf blades top-right, behind the title and close button. The alert
  // sheets draw these inside their sticky header instead (sheetLeaves), since
  // that header's own background would otherwise cover them.
  const sheetLeaves = (
    <span aria-hidden="true" style={{position:"absolute",inset:0,overflow:"hidden",pointerEvents:"none",zIndex:-1}}>
      <svg viewBox="0 0 120 120" width="170" height="170" fill={K.brand}
        style={{position:"absolute",right:-30,top:-38,opacity:.07}}>
        <path d="M118 4C78 8 48 30 38 60c-5 14-2 27 7 33 12 8 30 1 42-16C99 60 110 34 118 4z"/>
        <path d="M62 74c-27 2-47 17-54 37-3 9 0 17 6 20 9 4 21-2 29-15 8-12 15-26 19-42z"/>
      </svg>
    </span>
  );
  const sheetArt = (leaves=true) => (
    <div aria-hidden="true" style={{position:"absolute",inset:0,overflow:"hidden",pointerEvents:"none",zIndex:0}}>
      {leaves&&sheetLeaves}
      {/* Toque low on the left, kept above a sheet's sticky foot button. */}
      <span style={{position:"absolute",left:-16,bottom:"calc(70px + env(safe-area-inset-bottom, 0px))",color:K.sbGold,opacity:.09}}>
        <Icon name="chefHat" size={130} strokeWidth={0.9}/>
      </span>
    </div>
  );
  const alertSheet = (label,onClose,content) => (
    <div className="dash-daysheet dash-asheet" onClick={onClose}
      style={{position:"fixed",inset:0,zIndex:990,background:K.modalScrim,
        display:"flex",flexDirection:"column",justifyContent:"flex-end"}}>
      <div role="dialog" aria-modal="true" aria-label={label} onClick={e=>e.stopPropagation()}
        tabIndex={-1} ref={el=>{ if(el&&!el.contains(document.activeElement)) el.focus({preventScroll:true}); }}
        className="dash-daysheet-panel"
        style={{position:"relative",width:"100%",boxSizing:"border-box",maxHeight:"88vh",overflow:"hidden",
          display:"flex",flexDirection:"column",
          background:K.cardWarm,borderRadius:"22px 22px 0 0",boxShadow:"0 -10px 30px rgba(10,16,12,.18)"}}>
        {sheetArt(false)}
        <div style={{position:"relative",zIndex:1,flex:"1 1 auto",minHeight:0,overflowY:"auto",overscrollBehavior:"contain",
          paddingBottom:"calc(14px + env(safe-area-inset-bottom, 0px))"}}>
          {content}
        </div>
      </div>
    </div>
  );
  // Desktop: the same alert lists open in a centred dialog instead of a
  // bottom sheet - same content, same z 990 (under Edit / Map dish at 1000).
  const alertModal = (label,onClose,content,width=1180) => (
    <div onClick={onClose}
      style={{position:"fixed",inset:0,zIndex:990,background:K.modalScrim,
        display:"flex",alignItems:"center",justifyContent:"center",padding:32}}>
      <div role="dialog" aria-modal="true" aria-label={label} onClick={e=>e.stopPropagation()}
        tabIndex={-1} ref={el=>{ if(el&&!el.contains(document.activeElement)) el.focus({preventScroll:true}); }}
        className="dash-amodal"
        style={{position:"relative",width:`min(${width}px, 100%)`,maxHeight:"86vh",overflow:"hidden",
          display:"flex",flexDirection:"column",background:K.cardWarm,borderRadius:22,
          border:`1px solid ${K.cardWarmLine}`,boxShadow:"0 24px 60px rgba(10,16,12,.22)"}}>
        {sheetArt(false)}
        <div style={{position:"relative",zIndex:1,flex:"1 1 auto",minHeight:0,overflowY:"auto",
          overscrollBehavior:"contain",paddingBottom:18}}>
          {content}
        </div>
      </div>
    </div>
  );
  // Desktop alert card while closed: icon, what it counts over one line of
  // context, Review at the right. Two of these share one row.
  const deskTile = (title,sub) => (<>
    <span style={{width:38,height:38,borderRadius:12,flexShrink:0,background:K.dangerBg,
      border:`1px solid ${K.dangerBorder}`,color:K.danger,display:"flex",alignItems:"center",justifyContent:"center"}}>
      <Icon name="alert" size={18} strokeWidth={2}/>
    </span>
    <span style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",gap:3}}>
      <span style={{fontFamily:K.fontBody,fontSize:14.5,fontWeight:600,color:K.hdrTitle,lineHeight:1.25,
        whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{title}</span>
      <span style={{fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta,lineHeight:1.3,
        whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{sub}</span>
    </span>
    <span style={{display:"inline-flex",alignItems:"center",gap:5,flexShrink:0,
      fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:K.danger}}>
      {T2("Review")}<Icon name="chevronR" size={14} strokeWidth={2.4}/>
    </span>
  </>);
  // An alert with nothing in it: a calm "all clear" card in the same slot,
  // so the row keeps its two cards instead of one card jumping to full width
  // whenever the other count reaches 0 (confirmed / mapped / LMS sync).
  // Not clickable - there is no list behind it. theme.js hides the whole
  // row when both cards are clear.
  // Phone: the same anatomy as alertTile (count, label, one line) so the two
  // tiles read as a pair - a 0 in the count's place, a green tick where the
  // red mark sits, and "All clear" where Review would be. Desktop: tick box,
  // title over one line of context.
  const clearTile = (title,sub,label) => (
    <div className="dash-atile is-clear" style={{marginBottom:0,minWidth:0,display:"flex",alignItems:"center",gap:isMobile?10:14,
      padding:isMobile?"10px 12px":"15px 18px",borderRadius:isMobile?14:16,backgroundColor:K.cardWarm,
      border:`1px solid ${K.cardWarmLine}`,borderLeft:isMobile?`1px solid ${K.cardWarmLine}`:`3px solid ${K.ok}`,boxShadow:K.shadowCard}}>
      {isMobile ? (
        <div style={{flex:1,minWidth:0}}>
          <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}}>
            <span style={{fontFamily:K.fontBody,fontSize:22,fontWeight:700,color:K.hdrMeta,lineHeight:1,
              letterSpacing:"-0.6px",fontVariantNumeric:"tabular-nums",marginTop:2}}>0</span>
            <span style={{width:26,height:26,borderRadius:8,flexShrink:0,background:K.okBg,
              border:`1px solid ${K.okBorder}`,color:K.ok,display:"flex",alignItems:"center",justifyContent:"center"}}>
              <Icon name="tick" size={13} strokeWidth={2.4}/>
            </span>
          </div>
          <div style={{fontFamily:K.fontBody,fontSize:12.5,fontWeight:600,color:K.hdrTitle,marginTop:6,lineHeight:1.25,
            whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{label}</div>
          <div style={{fontFamily:K.fontBody,fontSize:11.5,fontWeight:700,color:K.ok,marginTop:3,lineHeight:1.3}}>{T2("All clear")}</div>
        </div>
      ) : (<>
        <span style={{width:38,height:38,borderRadius:12,flexShrink:0,background:K.okBg,
          border:`1px solid ${K.okBorder}`,color:K.ok,display:"flex",alignItems:"center",justifyContent:"center"}}>
          <Icon name="tick" size={18} strokeWidth={2.4}/>
        </span>
        <span style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",gap:3}}>
          <span style={{fontFamily:K.fontBody,fontSize:14.5,fontWeight:600,color:K.hdrTitle,lineHeight:1.25,
            whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{title}</span>
          <span style={{fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta,lineHeight:1.3,
            whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{sub}</span>
        </span>
      </>)}
    </div>
  );
  const sheetClose = (onClose) => (
    <button onClick={e=>{e.stopPropagation();onClose();}} aria-label={T2("Close")} className="kh-calnav"
      style={{flexShrink:0,marginLeft:"auto",width:38,height:38,borderRadius:999,background:"#FFFFFF",
        border:`1px solid ${K.cardWarmLine}`,color:K.textMuted,cursor:"pointer",padding:0,
        display:"flex",alignItems:"center",justifyContent:"center"}}>
      <Icon name="close" size={15} strokeWidth={2.3}/>
    </button>
  );
  const sheetHandle = <div aria-hidden="true" style={{width:38,height:4,borderRadius:999,background:K.cardWarmLine,margin:"8px auto 2px"}}/>;

  // The real current month. The stats strip's "This month" reads these, so they
  // stay constants — the calendar below has its OWN month, and paging it to
  // December must not leave a figure labelled "This month" counting December.
  const yr = today.getFullYear();
  const mo = today.getMonth();

  // The month the calendar is showing, and the day picked in it.
  const [calYr, setCalYr] = useState(today.getFullYear());
  const [calMo, setCalMo] = useState(today.getMonth());
  // Starts empty: today's functions already have their own "Today's events"
  // section, so pre-selecting today showed the same card twice.
  const [sel, setSel] = useState(null);
  // Calendar view: month grid, one week, or the month as a list.
  // The shell's top row (beside the sidebar Expand button). Looked up before paint;
  // if a shell has no such slot the top bar simply renders in place.
  const [topSlot, setTopSlot] = useState(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  React.useLayoutEffect(()=>{ setTopSlot(document.getElementById("dash-top-slot")); }, []);
  const [calView, setCalView] = useState("month");
  const [weekAnchor, setWeekAnchor] = useState(todayStr);

  // State
  const [venFil, setVenFil] = useState("All");
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState(null);
  const [deleteId, setDeleteId] = useState(null);
  const [closureEv, setClosureEv] = useState(null);
  const [closureRemark, setClosureRemark] = useState("");
  const [closureRating, setClosureRating] = useState("");
  const [noSopOpen, setNoSopOpen] = useState(false); // collapsed by default — the count badge + header is enough to notice it; click to expand
  const [mapDishName, setMapDishName] = useState(''); // dish currently open in DishMappingModal, from the no-SOP banner's "Map" button
  const [form, setForm] = useState({guest:"",venue:"Ambria Pushpanjali",date:"",time:"7:30 PM",type:"Wedding",pax:"",veg:"",nonveg:"",menuPackage:"",menu:"",special:"",odc_location:"",odc_address:"",odc_contact_phone:"",odc_lead:"Gopal",site_recce:"Not done",external_caterer:false,external_caterer_name:""});
  // Snapshot of `form` as it was when the Edit modal opened (openEdit sets
  // this alongside form; null for Add). saveForm diffs against this to tell
  // which fields the user actually touched -- see saveForm's comment.
  const [origForm, setOrigForm] = useState(null);
  const [showMenuEditor, setShowMenuEditor] = useState(false);
  const [menuEditorDishes, setMenuEditorDishes] = useState([]);
  // Snapshot of menuEditorDishes as openEdit seeded it, same purpose as
  // origForm -- menuEditorDishes is local-only state, never kept live, so
  // saveForm needs this to tell whether the ODC Menu Editor was actually
  // touched in this modal session (see saveForm's menuEditorTouched).
  const [origMenuEditorDishes, setOrigMenuEditorDishes] = useState([]);
  // Guards the window saveForm now spends awaiting filterAutoSeedable's real
  // network round-trip — found by adversarial review: with no guard, a
  // double-click, a Cancel click, or opening a DIFFERENT event's edit modal
  // while that await was still pending all raced the in-flight save (two
  // duplicate events; a "cancel" that didn't actually cancel; a pending
  // save's trailing resets silently closing/clobbering the NEW modal that
  // had since been opened for a different event). Disabling Save AND
  // Cancel/close while this is true blocks every one of those at the root —
  // the modal simply can't be left or re-submitted until the save settles.
  const [savingEvent, setSavingEvent] = useState(false);
  // The unconfirmed-menu list is a sortable, filterable, paged table now, so it
  // carries the state a table needs. Timeframe replaces the three collapsible
  // buckets: they hid most of the list behind two closed headers.
  const [mcSort, setMcSort] = useState({k:"date", dir:1});
  const [mcFrame, setMcFrame] = useState("all");   // all | week | month | later
  // Phone: the date-range picker is a small menu of the same four options
  // (the native <select> popup looked like a desktop list). Closes on any tap
  // outside it, and whenever the sheet it lives in closes.
  const [mcFrameMenu, setMcFrameMenu] = useState(false);
  const mcFrameRef = React.useRef(null);
  React.useEffect(()=>{
    if(!mcFrameMenu) return;
    const off=e=>{ if(mcFrameRef.current&&!mcFrameRef.current.contains(e.target)) setMcFrameMenu(false); };
    document.addEventListener("pointerdown",off);
    return ()=>document.removeEventListener("pointerdown",off);
  },[mcFrameMenu]);
  const [mcVenue, setMcVenue] = useState("All");
  const [mcQuery, setMcQuery] = useState("");
  const [mcPage, setMcPage] = useState(1);
  // Collapsed when the page opens. It is a backlog, not today's work — the
  // count in the header is what you check on arrival, and the seven rows plus
  // filters plus pager pushed today's events and the upcoming list below the
  // fold before either had been looked at.
  const [mcOpen, setMcOpen] = useState(false);
  // Escape closes an open alert list (dialog on desktop, sheet on a phone) -
  // but not while the Edit / Map dish / Delete dialog stacked on it is open.
  React.useEffect(()=>{
    if(!(mcOpen||noSopOpen)) return;
    const onKey=e=>{ if(e.key!=="Escape"||showForm||mapDishName||deleteId) return;
      setMcOpen(false); setMcFrameMenu(false); setNoSopOpen(false); };
    document.addEventListener("keydown",onKey);
    return ()=>document.removeEventListener("keydown",onKey);
  },[mcOpen,noSopOpen,showForm,mapDishName,deleteId]);
  const MC_PER_PAGE = 7;
  // Clicking the column you are already sorting by flips the direction;
  // clicking a different one starts that column ascending.
  const setSortKey = k => setMcSort(p=>p.k===k?{k,dir:-p.dir}:{k,dir:1});

  // "+237 more" was plain grey text that did nothing; "Show all" after it meant
  // dumping 243 cards into the page. Paged, like the menus table above it.
  const [upPage, setUpPage] = useState(1);
  const isODC = form.venue === "Outdoor Catering (ODC)";

  // Computed
  const filtered = useMemo(function(){
    return venFil==="All"?safeEvs:safeEvs.filter(e=>e.venue===venFil);
  }, [safeEvs, venFil]);
  const todayEvs = useMemo(function(){ return safeEvs.filter(e=>e.date===todayStr); }, [safeEvs]);
  const upcoming = useMemo(function(){
    return filtered.filter(e=>e.date>todayStr).sort((a,b)=>a.date.localeCompare(b.date));
  }, [filtered]);
  // Six to a page: the sidebar list.
  const UP_PER_PAGE = 6;
  const upPages = Math.max(1,Math.ceil(upcoming.length/UP_PER_PAGE));
  // Clamped on read, not reset by an effect — changing the venue filter to a
  // shorter list would otherwise strand the viewer on an empty page.
  const upPageNow = Math.min(upPage,upPages);
  const upFrom = (upPageNow-1)*UP_PER_PAGE;
  const upcomingShown = upcoming.slice(upFrom,upFrom+UP_PER_PAGE);

  // ── Calendar grid ──
  // Six weeks always, so the card does not change height as you page between a
  // month that needs five rows and one that needs six.
  const MO_FULL = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const DY = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const calFirst = new Date(calYr,calMo,1).getDay();
  const calDim = new Date(calYr,calMo+1,0).getDate();
  const calPrevDim = new Date(calYr,calMo,0).getDate();
  const calCells = [];
  for(let i=calFirst-1;i>=0;i--) calCells.push({d:calPrevDim-i,c:false});
  for(let i=1;i<=calDim;i++) calCells.push({d:i,c:true});
  while(calCells.length<42) calCells.push({d:calCells.length-calFirst-calDim+1,c:false});
  const calDate = cell=>cell.c?`${calYr}-${pad(calMo+1)}-${pad(cell.d)}`:null;
  // Reads `filtered`, so the venue pills above the calendar thin its dots too.
  // Grouped once into a Map rather than re-filtering the whole list per cell
  // — the calendar grid calls evsOn() up to 42 times in one render.
  const evsByDate = useMemo(function(){
    var m = new Map();
    filtered.forEach(function(e){
      var arr = m.get(e.date);
      if (arr) arr.push(e); else m.set(e.date, [e]);
    });
    return m;
  }, [filtered]);
  const evsOn = d => evsByDate.get(d) || NO_EVS;
  const calPrev = ()=>{if(calMo===0){setCalMo(11);setCalYr(y=>y-1);}else setCalMo(m=>m-1);};
  const calNext = ()=>{if(calMo===11){setCalMo(0);setCalYr(y=>y+1);}else setCalMo(m=>m+1);};
  const selEvs = sel?evsOn(sel):[];
  // The summary strip reads safeEvs, not `filtered`. "This month" used to be
  // venue-filtered while "FY total" was not, so picking AE moved one number and
  // left the other — two figures side by side counting different things.
  const monthEvs = safeEvs.filter(e=>(e.date||"").startsWith(`${yr}-${pad(mo+1)}`));

  // The financial year runs April–March, so between January and March it began
  // in the PREVIOUS April. This used to hardcode the current calendar year as
  // the start, which put FY_START in the future for those three months and left
  // the FY total reading 0 every January.
  const fyStartYr = mo>=3 ? yr : yr-1;
  const FY_START=`${fyStartYr}-04-01`, FY_END=`${fyStartYr+1}-03-31`;
  const fyEvs = useMemo(function(){
    return safeEvs.filter(ev=>ev.date>=FY_START&&ev.date<=FY_END);
  }, [safeEvs, FY_START, FY_END]);
  // Menu-type breakdown for the FY total tile's hover tooltip — grouped by the
  // base package name, not describeEventMenu's "+ Addons/+ Swaps" variants,
  // since the ask is "how many functions of each menu type", not how many
  // were customized. Keyed on `lang`, not `T2` — T2 is a brand-new closure
  // every render, which would defeat this memo every time regardless of
  // whether fyEvs/lang actually changed.
  const fyMenuBreakdown = useMemo(function(){
    var fyMenuCounts = {};
    var custom = T("Custom", lang);
    fyEvs.forEach(function(ev){ var name=ev.menuPackage||custom; fyMenuCounts[name]=(fyMenuCounts[name]||0)+1; });
    return Object.entries(fyMenuCounts).sort((a,b)=>b[1]-a[1]);
  }, [fyEvs, lang]);


  // Kitchen stats
  const kt = kitchenTracking&&typeof kitchenTracking==="object"?kitchenTracking:{};


  // Helpers
  // V80 fix: used to derive the next id from the max numeric suffix seen in
  // locally-loaded events — but soft-deleted (tombstoned) events are excluded
  // from local state (see App.jsx boot load), so a freshly generated id could
  // collide with an existing, possibly-tombstoned row. The upsert would then
  // silently merge into that row, leaving its is_deleted:true untouched, and
  // the very event just created would vanish the moment its realtime echo
  // arrived. A timestamp+random id needs no knowledge of existing ids at all.
  function genId(){ return `FP-${Date.now()}-${Math.random().toString(36).slice(2,8)}`; }
  // Switching the menu package here used to only ever touch events.menu/
  // menu_package (the Kitchen-only mirror) — event_items, the actual source
  // of truth Booked Functions' Items tab reads, never heard about it, so the
  // new package silently never showed up there.
  //
  // RESEEDS the package-sourced portion of the menu from scratch against the
  // NEW package's own filtered defaults (user-requested fix, 2026-11-25) —
  // a dish survives a package switch only because the NEW package itself
  // still wants it, never merely because it happened to share a name with
  // something the OLD package had. The original version only dropped a dish
  // that was EXCLUSIVELY in the old package's raw dish list — so a dish
  // common to both packages' raw lists always survived, even one that's a
  // no-auto-select pick (Soup-Station-style) the new package never actually
  // defaults to on its own: "old package stuff" bleeding into the newly
  // assigned package. Genuine custom add-ons (`is_addon:true` — a one-off
  // dish the admin added beyond any package) are a separate, package-
  // independent concern and are ALWAYS preserved across a switch, exactly as
  // before — they were never part of "old package stuff" to begin with.
  async function syncEventItemsOnPackageChange(eventId, prevPkgName, nextPkgName, eventType){
    const newDishes = MENU_PACKAGES[nextPkgName]||[];
    if(newDishes.length===0) return;
    try{
      // A locked Function Plan freezes the menu entirely (see EventMenuBuilderView's
      // blockIfMenuLocked) — don't silently rewrite it out from under that lock.
      const {data:fpRow} = await supabase.from('event_function_plans').select('locked').eq('event_id',eventId).maybeSingle();
      if(fpRow&&fpRow.locked) return;
      const {data:rows,error} = await supabase.from('event_items').select('dish_name,is_addon').eq('event_id',eventId);
      if(error) throw error;
      const existing = rows||[];
      // A per-event sectionOverrides tag can point at the OLD package's own
      // (package-local) section/subsection id. If the NEW package doesn't
      // also happen to share that id (package-local ids are NOT always
      // unique across packages — see menuSectionOverrides.js's own header
      // comment), the tag now resolves to nothing anywhere
      // (resolveOverrideToCatalogueSectionId/effectiveSectionIdByDish find
      // no match for it), so the dish silently strands as a mislabeled
      // "Extras" pill with no indication why. A tag pointing at something
      // else entirely — a real catalogue section/subsection id, or
      // '__extras__' — is a deliberate, catalogue-level placement
      // independent of which package is active, and must NOT be touched
      // just because the package changed.
      const {data:evRow,error:evErr} = await supabase.from('events').select('menu_section_overrides').eq('id',eventId).maybeSingle();
      if(evErr) throw evErr;
      const overridesResult = overridesWithoutOldPackageLocalIds((evRow && evRow.menu_section_overrides) || {}, MENU_PACKAGE_SECTIONS[prevPkgName], MENU_PACKAGE_SECTIONS[nextPkgName]);
      if(overridesResult.changed){
        const {error:ovErr} = await supabase.from('events').update({menu_section_overrides:overridesResult.overrides}).eq('id',eventId);
        if(ovErr) throw ovErr;
      }
      // Soup-Station-style "pick any 2-3 of these 8-10" sections never get
      // bulk-added as defaults when a package is first assigned/switched —
      // same filterAutoSeedable policy EventMenuBuilderView's initial seed
      // and "Load defaults" already follow.
      const seedDishes = await filterAutoSeedable(newDishes, nextPkgName, eventType);
      const {toRemove,toAdd} = computePackageSwitchDiff(existing, seedDishes);
      if(toRemove.length){
        const {error:delErr} = await supabase.from('event_items').delete().eq('event_id',eventId).in('dish_name',toRemove);
        if(delErr) throw delErr;
      }
      const remainingCount = existing.length-toRemove.length;
      if(toAdd.length){
        const insRows = toAdd.map((d,i)=>({event_id:eventId,dish_name:d,is_addon:false,ordering:remainingCount+i}));
        const {error:insErr} = await supabase.from('event_items').insert(insRows);
        if(insErr) throw insErr;
      }
      if(toRemove.length||toAdd.length){
        await supabase.from('events').update({event_items_initialized:true}).eq('id',eventId);
        // Same orphaned-kitchen_tracking-rows cleanup this session's
        // Investigation 2 fix established for every other dish-removal path
        // (EventMenuBuilderView's toggleDish/removeWholeSection/
        // loadPackageDefaults) — without it, re-switching back to a package
        // that still serves one of these dishes would resurrect its old
        // ready/step progress from before this switch, looking already done.
        clearKitchenTrackingForRemovedDishes(setKitchenTracking,eventId,toRemove);
      }
    }catch(e){
      console.error('[Dashboard] syncEventItemsOnPackageChange failed:',e);
      alert('Menu package saved, but the dish list may not have updated to match it: '+(e.message||e)+'. Check the Booked Functions Items tab for this event.');
    }
  }
  function openAdd(dt){setForm({guest:"",venue:"Ambria Pushpanjali",date:dt||"",time:"7:30 PM",type:"Wedding",pax:"",veg:"",nonveg:"",menuPackage:"",menu:"",special:"",odc_location:"",odc_address:"",odc_contact_phone:"",odc_lead:"Gopal",site_recce:"Not done",external_caterer:false,external_caterer_name:""});setOrigForm(null);setEditId(null);setShowMenuEditor(false);setMenuEditorDishes([]);setOrigMenuEditorDishes([]);setShowForm(true);}
  // The form's `type` dropdown is seeded from events.type at openEdit time
  // and often never touched by a human — but for an LMS-synced event,
  // events.type itself is frequently a generic "Function" fallback
  // (lms-sync's own resolution gap) even when the raw LMS code clearly says
  // "Wedding". Every filterAutoSeedable call below must agree with the SAME
  // effective type the Function Plan print view shows in its "FUNCTION"
  // header, or a genuine Wedding can silently lose its Assembly/Phera Menu
  // auto-selection — reported live, 2026-12-10. Looks up the full raw event
  // row (carries lms_raw; `form` itself doesn't) for an existing event being
  // edited; a brand-new event (no editId yet) has no lms_raw at all, so
  // form.type (whatever the human picked) is used as-is.
  function effectiveFormType(){
    const rawEv = editId ? (events||[]).find(e=>e.id===editId) : null;
    return resolveEffectiveFunctionType({ lms_raw: rawEv && rawEv.lms_raw, type: form.type });
  }
  function openEdit(ev){const mp=ev.menuPackage||"";const resolvedPkg=MENU_PACKAGES[mp]?mp:"(Custom)";const evIsODC=ev.venue==="Outdoor Catering (ODC)";const f={guest:ev.guest||"",venue:ev.venue||"Ambria Pushpanjali",date:ev.date||"",time:ev.time||"7:30 PM",type:ev.type||"Wedding",pax:String(ev.pax||""),veg:String(ev.veg||""),nonveg:String(ev.nonveg||""),menuPackage:mp&&MENU_PACKAGES[mp]?mp:"",menu:resolvedPkg==="(Custom)"?(ev.menu||[]).join(", "):"",special:ev.special||"",odc_location:ev.odc_location||"",odc_address:ev.odc_address||"",odc_contact_phone:ev.odc_contact_phone||"",odc_lead:ev.odc_lead||"Gopal",site_recce:ev.site_recce||"Not done",external_caterer:!!ev.external_caterer,external_caterer_name:ev.external_caterer_name||""};const med=Array.isArray(ev.menu)?[...ev.menu]:[];setForm(f);setOrigForm(f);setEditId(ev.id);setShowMenuEditor(evIsODC);setMenuEditorDishes(med);setOrigMenuEditorDishes(med);setShowForm(true);}
  async function saveForm(){
    if(!form.guest||!form.date||!form.pax||savingEvent)return;
    setSavingEvent(true);
    try{
    const formIsODC = form.venue==="Outdoor Catering (ODC)";
    // For ODC with MenuEditor open, use menuEditorDishes; otherwise standard
    // logic. A package's dish list is run through filterAutoSeedable here —
    // same as every other "assign this package's dishes" path already does
    // (loadPackageDefaults, syncEventItemsOnPackageChange) — instead of the
    // raw, unfiltered MENU_PACKAGES[...] list. Found by user report: this was
    // the one remaining path writing a package's COMPLETE raw dish list
    // (Soup-Station-style "pick 2-3 of 8-10" choices included) straight into
    // events.menu. For a brand-new event, event_items is empty and
    // event_items_initialized is false, so the Items tab's own one-time
    // legacy-menu migration (EventMenuBuilderView.jsx's
    // seedFromLegacyMenuIfNeeded) finds this non-empty events.menu and
    // copies it VERBATIM into event_items — it only ever applies
    // filterAutoSeedable itself when events.menu was empty, since a non-empty
    // legacy menu is otherwise assumed to be an already-curated, deliberate
    // selection that must not be re-filtered. That assumption doesn't hold
    // for a value THIS form just wrote moments ago, which was never curated
    // by anyone — so every never-auto-select dish in the package silently
    // ended up pre-selected the very first time the Items tab was opened.
    const mi = formIsODC && showMenuEditor && menuEditorDishes.length > 0
      ? menuEditorDishes
      : form.menuPackage && MENU_PACKAGES[form.menuPackage]
        ? await filterAutoSeedable(MENU_PACKAGES[form.menuPackage], form.menuPackage, effectiveFormType())
        : (form.menu||"").split(",").map(s=>s.trim()).filter(Boolean);
    const d = {...form, pax:+form.pax, veg:+form.veg||0, nonveg:+form.nonveg||0, menu:mi,
      external_caterer_name: form.external_caterer ? (form.external_caterer_name||null) : null,
      ...(formIsODC ? {odc_location:form.odc_location, odc_address:form.odc_address, odc_contact_phone:form.odc_contact_phone, odc_lead:form.odc_lead, site_recce:form.site_recce, odc_menu_confirmed:mi.length>0} : {})
    };
    if(editId){
      const prevPkg = (events||[]).find(e=>e.id===editId)?.menuPackage||"";
      // `d` above is built from EVERY field in `form`, whether the user
      // touched it or not. Sending all of it straight into the merge would
      // silently revert any field someone else changed on this event (on
      // another device) while this modal sat open, back to the stale
      // open-time value -- and setEvents' own sync-diff then pushes that
      // stale revert to the server too, clobbering the other device's
      // change there as well. Only carry a field through when the raw form
      // value actually differs from the snapshot taken in openEdit.
      const of = origForm || form;
      // For ODC, `mi` comes from menuEditorDishes -- local-only state that
      // openEdit seeds once and only the in-modal MenuEditor ever changes.
      // Forcing this true for every ODC save (formIsODC alone) meant an
      // admin saving an unrelated field (e.g. site recce) while never
      // touching the Menu Editor still sent the stale open-time dish list,
      // overwriting any concurrent server-side dish change -- exactly the
      // race this whole safeD mechanism exists to prevent. Only force it
      // when the dish list itself actually changed in this modal session.
      const menuEditorTouched = formIsODC && JSON.stringify(menuEditorDishes)!==JSON.stringify(origMenuEditorDishes||[]);
      const menuTouched = menuEditorTouched || form.menuPackage!==of.menuPackage || form.menu!==of.menu;
      const caterTouched = form.external_caterer!==of.external_caterer || form.external_caterer_name!==of.external_caterer_name;
      const safeD = {};
      Object.keys(d).forEach(k=>{
        if(k==='menu'||k==='odc_menu_confirmed'){ if(menuTouched) safeD[k]=d[k]; return; }
        if(k==='external_caterer_name'){ if(caterTouched) safeD[k]=d[k]; return; }
        if(!(k in of) || form[k]!==of[k]) safeD[k]=d[k];
      });
      setEvents(p=>(p||[]).map(e=>e.id!==editId?e:{...e,...safeD}));
      logActivity('system','Event updated: '+form.guest+' ('+editId+')','event_edit',{evId:editId,guest:form.guest,venue:form.venue,date:form.date},currentUser?.id);
      if(form.menuPackage&&form.menuPackage!==prevPkg&&MENU_PACKAGES[form.menuPackage]) syncEventItemsOnPackageChange(editId,prevPkg,form.menuPackage,effectiveFormType());
    }else{const nid=genId();setEvents(p=>[...(p||[]),{id:nid,...d,extras:[]}]);logActivity('system','Event created: '+form.guest+' ('+nid+')','event_create',{evId:nid,guest:form.guest,venue:form.venue,date:form.date,pax:+form.pax},currentUser?.id);}
    setShowForm(false);setShowMenuEditor(false);setMenuEditorDishes([]);setOrigMenuEditorDishes([]);setEditId(null);setOrigForm(null);
    }finally{setSavingEvent(false);}
  }
  // ODC's embedded Menu Editor (MenuEditor.jsx, shared with MenuPackagesView's
  // "Build Menu" tab) has TWO of its own places that used to hand it a
  // package's COMPLETE RAW dish list — the same bug class fixed above in
  // saveForm/commitMenu, found separately here since this screen wires
  // MenuEditor's onChange straight to a plain setState instead of a branching
  // handler like commitMenu's.
  //
  // 1. Opening the editor for the first time with a package already picked
  //    in the form (below) used to seed menuEditorDishes with
  //    MENU_PACKAGES[form.menuPackage] verbatim.
  // 2. MenuEditor's own "Quick start from package" button calls
  //    onChange(rawDishes, {action:'package', pkgName}) — wiring that
  //    straight to setMenuEditorDishes (a plain useState setter) silently
  //    drops the second `delta` argument, so the raw list landed in state
  //    with no filtering at all, exactly like the 'add'/'remove' per-dish
  //    deltas correctly do NOT get filtered (a human's deliberate single
  //    pick should never be blocked by no_auto_select) but a bulk
  //    package-assignment delta should.
  // Guards the real network round-trip filterAutoSeedable does inside both
  // functions below — found by adversarial review: without this, a second
  // click on "Open menu editor" while the first's await was still pending
  // could re-enter it, and worse, a quick single-dish add/remove clicked
  // inside the editor during a pending "Quick start from package" filter
  // would land first (synchronously) only to be silently clobbered the
  // moment the package filter's await resolved and overwrote
  // menuEditorDishes wholesale. Passed to MenuEditor as `disabled` (distinct
  // from `locked` — no "FP is locked" alert, just a silent block) so every
  // mutation in the editor is inert for the brief window either await is in
  // flight, and the outer toggle button is disabled too.
  const [menuEditorBusy, setMenuEditorBusy] = useState(false);
  async function openMenuEditor(){
    if (menuEditorBusy) return;
    if (form.menuPackage && MENU_PACKAGES[form.menuPackage]) {
      setMenuEditorBusy(true);
      try { setMenuEditorDishes(await filterAutoSeedable(MENU_PACKAGES[form.menuPackage], form.menuPackage, effectiveFormType())); }
      finally { setMenuEditorBusy(false); }
    } else if (menuEditorDishes.length === 0) {
      setMenuEditorDishes((form.menu||"").split(",").map(s=>s.trim()).filter(Boolean));
    }
    setShowMenuEditor(true);
  }
  async function onMenuEditorChange(dishes, delta){
    if (!delta || delta.action !== 'package') { setMenuEditorDishes(dishes); return; }
    if (menuEditorBusy) return;
    setMenuEditorBusy(true);
    try { setMenuEditorDishes(await filterAutoSeedable(dishes, delta.pkgName, effectiveFormType())); }
    finally { setMenuEditorBusy(false); }
  }
  function delEv(id){const ev=(events||[]).find(e=>e.id===id);setEvents(p=>(p||[]).filter(e=>e.id!==id));logActivity('system','Event deleted: '+(ev?.guest||id)+' ('+id+')','event_delete',{evId:id,guest:ev?.guest||''},currentUser?.id);setDeleteId(null);}

  // The shared field. White on the modal's ivory rather than the old grey-on-
  // grey, so an input reads as somewhere you type. .kh-planinput carries the
  // hover and the brand focus ring.
  const fld={width:"100%",padding:"10px 13px",borderRadius:10,border:`1px solid ${K.cardWarmLine}`,
    fontFamily:K.fontBody,fontSize:13.5,color:K.hdrTitle,background:"#FFFFFF",boxSizing:"border-box"};
  const lbl=FIELD_LABEL;
  const daysDiff = (d) => Math.round((new Date(d+"T00:00")-new Date(TODAY+"T00:00"))/(864e5));
  const daysLabel = (n) => n===0?"Today":n===1?"Tomorrow":n+"d";


  return (
    <div>
      {/* ── Shared Dish Mapping modal, opened from the no-SOP banner's "Map dish" button ── */}
      <DishMappingModal
        dishName={mapDishName}
        lang={lang}
        currentUser={currentUser}
        onClose={()=>setMapDishName('')}
        onChange={()=>{}}
        allowDeactivate={false}
      />

      {/* ── Delete modal ── */}
      {deleteId&&(()=>{
        // This dialog was still on the old cool-grey tokens while the Edit
        // modal right below it had moved to the warm system — two dialogs a
        // line apart in the same file looking like two different apps.
        const del = safeEvs.find(e=>e.id===deleteId) || {};
        const dp = gp(del.venue);
        return(
        <div style={{position:"fixed",inset:0,background:K.modalScrim,zIndex:1000,
          display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
          <div style={{position:"relative",background:K.modalBg,borderRadius:K.modalRadius,
            border:`1px solid ${K.modalLine}`,width:"100%",maxWidth:420,overflow:"hidden",
            boxShadow:K.shadowLift,padding:"24px 26px"}}>
            <ModalWatermark/>
            <div style={{position:"relative",zIndex:1}}>
              <div style={{display:"flex",alignItems:"flex-start",gap:15}}>
                <span style={{width:46,height:46,borderRadius:14,flexShrink:0,background:K.dangerBg,
                  border:`1px solid ${K.dangerBorder}`,color:K.danger,
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="trash" size={21} strokeWidth={1.9}/>
                </span>
                <div style={{minWidth:0}}>
                  <div style={{...type.sectionHead,fontSize:23,fontWeight:700,color:K.hdrTitle}}>
                    {T2("Delete this function?")}
                  </div>
                  <div style={{...type.body,fontSize:13,color:K.hdrMeta,marginTop:3}}>
                    {T2("This cannot be undone.")}
                  </div>
                </div>
              </div>
              {/* Which function, spelled out. A name on its own is not enough
                  to act on when two guests share one — deleting the wrong
                  booking is not something a second click can take back. */}
              <div style={{marginTop:16,padding:"13px 15px",borderRadius:14,background:"#FFFFFF",
                border:`1px solid ${K.cardWarmLine}`,display:"flex",alignItems:"center",gap:13}}>
                {del.date&&evDateTile(del.date,dp)}
                <div style={{minWidth:0}}>
                  <div style={{fontFamily:K.fontBody,fontSize:14.5,fontWeight:700,color:K.hdrTitle,
                    overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                    {del.guest||T2("Function")}
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:7,marginTop:4,
                    fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta,minWidth:0}}>
                    <span style={{width:7,height:7,borderRadius:"50%",background:dp.c,flexShrink:0}}/>
                    <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                      {del.venue||"—"}{del.time?` · ${del.time}`:""}{del.pax?` · ${del.pax} ${T2("pax")}`:""}
                    </span>
                  </div>
                </div>
              </div>
              {/* Cancel first and Delete last, so the destructive one is not
                  where the thumb lands by reflex. */}
              <div style={{display:"flex",gap:11,justifyContent:"flex-end",marginTop:20}}>
                <button onClick={()=>setDeleteId(null)} className="kh-calnav"
                  style={{padding:"11px 22px",borderRadius:999,background:"#FFFFFF",
                    border:`1px solid ${K.cardWarmLine}`,color:K.textBody,fontFamily:K.fontBody,
                    fontSize:13,fontWeight:600,cursor:"pointer"}}>{T2("Cancel")}</button>
                <button onClick={()=>delEv(deleteId)} className="kh-rip" onPointerDown={ripple}
                  style={{display:"inline-flex",alignItems:"center",gap:8,padding:"11px 22px",borderRadius:999,
                    background:K.danger,color:"#FFFFFF",border:"none",fontFamily:K.fontBody,
                    fontSize:13,fontWeight:600,cursor:"pointer"}}>
                  <Icon name="trash" size={15} strokeWidth={2}/>{T2("Delete")}
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ── Add/Edit modal ── */}
      {/* kh-fm-*: on a phone (theme.js) this dialog becomes a bottom sheet -
          sticky header and Save bar, label-over-input fields two-up. */}
      {showForm&&(
        <div className="kh-fm-scrim" style={{position:"fixed",inset:0,background:K.modalScrim,zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
          <div className="kh-fm" style={{position:"relative",background:K.modalBg,borderRadius:K.modalRadius,border:`1px solid ${K.modalLine}`,
            width:"100%",maxWidth:showMenuEditor?980:880,maxHeight:"94vh",overflow:"auto",
            boxShadow:K.shadowLift,transition:"max-width .2s"}}>
            <ModalWatermark/>
            {/* The header sticks while the form scrolls, so it has to be opaque
                — the modal's own face is a gradient, and a transparent bar let
                the fields slide up underneath the title. */}
            <div className="kh-fm-head" style={{position:"relative",zIndex:1,padding:"18px 22px 14px",display:"flex",
              justifyContent:"space-between",alignItems:"flex-start",gap:12}}>
              {/* Phone: the dialog's corner art (its watermark is hidden
                  there) moves into the sticky header, like the other sheets. */}
              {isMobile&&sheetLeaves}
              <div style={{display:"flex",alignItems:"flex-start",gap:15,minWidth:0}}>
                <span className="kh-fm-ico" style={{width:52,height:52,borderRadius:16,flexShrink:0,background:K.sageBg,
                  border:`1px solid ${K.sageBorder}`,color:K.brand,
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="utensils" size={24} strokeWidth={1.8}/>
                </span>
                <div style={{minWidth:0}}>
                  <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                    <span className="kh-fm-title" style={{...type.sectionHead,fontSize:27,fontWeight:700,color:K.hdrTitle}}>
                      {editId?T2("Edit Function"):T2("New Function")}
                    </span>
                    {isODC&&<span style={badgeStyle(K.brandText,K.brandBg,K.brandBorder)}>ODC</span>}
                  </div>
                  <div className="kh-fm-sub" style={{...type.body,fontSize:13,color:K.hdrMeta,marginTop:3}}>
                    {T2("Update the event details and preferences.")}
                  </div>
                </div>
              </div>
              <button onClick={()=>{if(savingEvent)return;setShowForm(false);setShowMenuEditor(false);setEditId(null);}}
                disabled={savingEvent}
                aria-label={T2("Close")} className="kh-calnav"
                style={{background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,borderRadius:999,
                  cursor:savingEvent?"not-allowed":"pointer",color:K.hdrMeta,padding:9,display:"flex",flexShrink:0,opacity:savingEvent?0.5:1}}>
                <Icon name="close" size={16} strokeWidth={2.2}/>
              </button>
            </div>
            <div className="kh-fm-body" style={{position:"relative",zIndex:1,padding:"0 22px 18px"}}>
              <div className="kh-formgrid" style={{marginBottom:10}}>
                <FieldCard icon="contact" label={T2("Guest name")} required full>
                  <input value={form.guest} onChange={e=>setForm(p=>({...p,guest:e.target.value}))} placeholder="e.g. Sharma Wedding" style={fld} className="kh-planinput" autoFocus={!isMobile}/>
                </FieldCard>
                {[{l:"Venue",k:"venue",t:"sel",o:VENUES,ic:"building"},
                  {l:"Type",k:"type",t:"sel",o:["Wedding","Reception","Corporate","Birthday","Other"],ic:"tag"},
                  {l:"Date",k:"date",t:"date",req:true,ic:"calendar"},
                  {l:"Time",k:"time",ph:"7:30 PM",ic:"clock"},
                  {l:"Total pax",k:"pax",t:"number",ph:"0",req:true,ic:"users"},
                  {l:"Veg",k:"veg",t:"number",ph:"0",ic:"apple"},
                  {l:"Non-veg",k:"nonveg",t:"number",ph:"0",ic:"flame"},
                  {l:"Menu package",k:"menuPackage",t:"sel",o:["(Custom)",...Object.keys(MENU_PACKAGES)],ic:"plate"}].map(f=>(
                  <FieldCard key={f.k} icon={f.ic} label={T2(f.l)} required={f.req} wide={f.k==="venue"||f.k==="menuPackage"}>
                    {f.t==="sel"?<select value={form[f.k]} onChange={e=>setForm(p=>({...p,[f.k]:e.target.value}))} style={fld} className="kh-planinput">{f.o.map(o=><option key={o}>{o}</option>)}</select>
                    :<input type={f.t||"text"} value={form[f.k]||""} onChange={e=>setForm(p=>({...p,[f.k]:e.target.value}))} placeholder={f.ph} style={fld} className="kh-planinput"/>}
                  </FieldCard>
                ))}
                {form.menuPackage&&form.menuPackage!=="(Custom)"&&<div style={{gridColumn:"1/-1",backgroundColor:K.sageBg,border:`1px solid ${K.sageBorder}`,borderRadius:12,padding:"11px 15px",fontFamily:K.fontBody,fontSize:12.5,color:K.sageText,fontWeight:600}}>{(MENU_PACKAGES[form.menuPackage]||[]).length} {T2("dishes")} — {form.menuPackage}</div>}
                {(!form.menuPackage||form.menuPackage==="(Custom)")&&!showMenuEditor&&(
                  <FieldCard icon="book" label={T2("Custom menu")} full>
                    <textarea value={form.menu} onChange={e=>setForm(p=>({...p,menu:e.target.value}))} placeholder="Dal Makhni, Paneer Tikka…" style={{...fld,height:44,resize:"none"}} className="kh-planinput"/>
                  </FieldCard>
                )}
                <FieldCard icon="note" label={T2("Special instructions")} full>
                  <input value={form.special} onChange={e=>setForm(p=>({...p,special:e.target.value}))} placeholder="Jain, no onion-garlic…" style={fld} className="kh-planinput"/>
                </FieldCard>
              </div>

              {/* ── External caterer (third party catering AT our venue — the reverse
                   of ODC) so kitchen knows to be present and observe, not cook ── */}
              <div style={{marginBottom:12,padding:"14px 16px",borderRadius:15,backgroundColor:form.external_caterer?K.warnBg:"#FFFDF8",border:`1px solid ${form.external_caterer?K.warnBorder:K.cardWarmLine}`}}>
                <label style={{display:"flex",alignItems:"center",gap:13,cursor:"pointer",fontFamily:K.fontBody,fontSize:13,fontWeight:600,color:K.hdrTitle}}>
                  <input type="checkbox" checked={form.external_caterer} onChange={e=>setForm(p=>({...p,external_caterer:e.target.checked}))} style={{width:19,height:19,cursor:"pointer",accentColor:K.brand,flexShrink:0}}/>
                  <span style={{display:"inline-flex",alignItems:"center",gap:9}}>
                    <span style={{color:K.gold,display:"flex"}}><Icon name="eye" size={17} strokeWidth={1.9}/></span>
                    {T2("Third-party caterer on-site (kitchen to observe only, not cook)")}
                  </span>
                </label>
                {form.external_caterer&&<div style={{marginTop:11}}><div style={lbl}>{T2("Caterer name")}</div><input value={form.external_caterer_name} onChange={e=>setForm(p=>({...p,external_caterer_name:e.target.value}))} placeholder="e.g. Spice Route Catering" style={fld} className="kh-planinput"/></div>}
              </div>

              {/* ── ODC-specific fields ── */}
              {isODC&&(
                <div style={{marginBottom:14,padding:"16px",borderRadius:14,backgroundColor:K.brandBg,border:`1px solid ${K.brandBorder}`}}>
                  <div style={{...type.label,fontSize:10.5,letterSpacing:.7,color:K.brandText,marginBottom:11}}>{T2("ODC details")}</div>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
                    <div style={{gridColumn:"1/-1"}}><div style={lbl}>Client location *</div><input value={form.odc_location} onChange={e=>setForm(p=>({...p,odc_location:e.target.value}))} placeholder="e.g. GNH Convention Centre" style={fld} className="kh-planinput"/></div>
                    <div style={{gridColumn:"1/-1"}}><div style={lbl}>Client address</div><input value={form.odc_address} onChange={e=>setForm(p=>({...p,odc_address:e.target.value}))} placeholder="Sector 48, Gurgaon" style={fld} className="kh-planinput"/></div>
                    <div><div style={lbl}>Client contact phone</div><input value={form.odc_contact_phone} onChange={e=>setForm(p=>({...p,odc_contact_phone:e.target.value}))} placeholder="98XXXXXXXX" style={fld} className="kh-planinput"/></div>
                    <div><div style={lbl}>ODC lead</div><select value={form.odc_lead} onChange={e=>setForm(p=>({...p,odc_lead:e.target.value}))} style={fld} className="kh-planinput"><option>Gopal</option><option>Yatender</option><option>Other</option></select></div>
                    <div><div style={lbl}>Site recce</div><select value={form.site_recce} onChange={e=>setForm(p=>({...p,site_recce:e.target.value}))} style={fld} className="kh-planinput"><option>Not done</option><option>Scheduled</option><option>Done</option></select></div>
                  </div>
                </div>
              )}

              {/* ── ODC Menu Editor toggle ── */}
              {isODC&&(
                <div style={{marginBottom:12}}>
                  {/* Brand green + a drawn icon (was a one-off purple with emoji);
                      full width on a phone. Same toggle, same labels. */}
                  <button onClick={()=>{if(menuEditorBusy)return;if(!showMenuEditor){openMenuEditor();}else{setShowMenuEditor(false);}}} disabled={menuEditorBusy}
                    className={menuEditorBusy?undefined:(showMenuEditor?"kh-calnav":"kh-rip")} onPointerDown={showMenuEditor?undefined:ripple}
                    style={{display:"inline-flex",alignItems:"center",justifyContent:"center",gap:8,padding:"10px 18px",minHeight:42,
                      width:isMobile?"100%":undefined,boxSizing:"border-box",borderRadius:999,
                      background:showMenuEditor?"#FFFFFF":K.brand,color:showMenuEditor?K.brand:"#FFFFFF",
                      border:`1px solid ${showMenuEditor?K.brandBorder:K.brand}`,fontFamily:K.fontBody,fontSize:13,fontWeight:600,
                      cursor:menuEditorBusy?"not-allowed":"pointer",opacity:menuEditorBusy?0.6:1}}>
                    {menuEditorBusy?"…":<>
                      <Icon name={showMenuEditor?"close":"utensils"} size={15} strokeWidth={2}/>
                      {showMenuEditor?"Close menu editor":"Open menu editor — confirm dishes for ODC"}
                    </>}
                  </button>
                  {showMenuEditor&&<div style={{marginTop:2,fontSize:11,color:menuEditorDishes.length>0?C.green:C.red,fontWeight:600}}>{menuEditorDishes.length>0?`✓ ${menuEditorDishes.length} dishes selected`:"⚠ No dishes — menu must be confirmed before kitchen can prep"}</div>}
                </div>
              )}
              {showMenuEditor&&(
                <div style={{marginBottom:14}}>
                  <MenuEditor selected={menuEditorDishes} onChange={onMenuEditorChange} disabled={menuEditorBusy} lang={lang}/>
                </div>
              )}

              {/* Saving needs a guest, a date and a headcount. The button used
                  to go half-opaque and keep its pointer cursor, so a click that
                  did nothing looked like a broken save — now it is painted as
                  disabled and says which field is still missing. */}
              {(()=>{
                const missing=[!form.guest&&T2("guest name"),!form.date&&T2("date"),!form.pax&&T2("total pax")].filter(Boolean);
                const blocked=missing.length>0;
                return(
                <div className="kh-fm-foot" style={{display:"flex",gap:12,justifyContent:"flex-end",alignItems:"center",
                  flexWrap:"wrap",paddingTop:16,borderTop:`1px solid ${K.modalLine}`}}>
                  {blocked&&(
                    <span className="kh-fm-need" style={{marginRight:"auto",display:"inline-flex",alignItems:"center",gap:7,
                      fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta}}>
                      <Icon name="alert" size={14} strokeWidth={1.9}/>
                      {T2("Still needed")}: {missing.join(", ")}
                    </span>
                  )}
                  <button onClick={()=>{if(savingEvent)return;setShowForm(false);setShowMenuEditor(false);setEditId(null);}}
                    disabled={savingEvent}
                    className="kh-calnav kh-fm-cancel"
                    style={{padding:"11px 22px",borderRadius:999,background:"#FFFFFF",
                      border:`1px solid ${K.cardWarmLine}`,color:K.textBody,fontFamily:K.fontBody,
                      fontSize:13,fontWeight:600,cursor:savingEvent?"not-allowed":"pointer",opacity:savingEvent?0.5:1}}>{T2("Cancel")}</button>
                  <button onClick={saveForm} disabled={blocked||savingEvent}
                    className={"kh-fm-save"+((blocked||savingEvent)?"":" kh-rip")} onPointerDown={ripple}
                    style={{display:"inline-flex",alignItems:"center",gap:8,padding:"11px 24px",borderRadius:999,
                      background:(blocked||savingEvent)?"#F0EEE7":K.brand,color:(blocked||savingEvent)?K.textFaint:"#FFFFFF",
                      border:`1px solid ${(blocked||savingEvent)?K.cardWarmLine:K.brand}`,
                      fontFamily:K.fontBody,fontSize:13,fontWeight:600,
                      cursor:(blocked||savingEvent)?"not-allowed":"pointer"}}>
                    <Icon name="check" size={15} strokeWidth={2.2}/>
                    {savingEvent?T2("Saving…"):editId?T2("Save changes"):T2("Add function")}
                  </button>
                </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ══ TOP BAR ══
          Title and date on the left, the two running totals, then the two
          actions — one row, no plate behind it. */}
      {(()=>{ const topBar=isMobile?(
      /* Phone/tablet: a slim app bar only - the totals strip renders in the
         page below (it scrolls; this header row does not).
         The slot sits beside the shell's Expand (sidebar) button in
         App.jsx's .ash-hdrrow. On a phone that slot is display:contents
         (theme.js, .ash-hdrrow-dash), so this bar lines up with the Expand
         button on one 40px line. It used to be a 2x2 grid of four pills,
         with the Expand button floating beside it and centred against two
         rows. Same Sync LMS and Add Event buttons and handlers. */
      <>
        <style>{`@keyframes lms-spin{to{transform:rotate(360deg)}}`}</style>
        <div className="dash-mbar" style={{flex:"1 1 0",minWidth:0,display:"flex",alignItems:"center",gap:8,minHeight:40,marginBottom:topSlot?0:10}}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{...type.pageTitle,fontSize:21,lineHeight:1.1,color:K.hdrTitle,
              whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{T2("Dashboard")}</div>
            <div style={{fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta,marginTop:2,
              whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
              {new Date(todayStr+"T00:00").toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"})}
              {/* Last LMS sync: the line already says the date, so a sync from
                  today shows its time alone, after a small sync mark - the full
                  "Synced 17 Dec, 10:43 am" did not fit beside the title. */}
              {currentUser?.role==='admin'&&lmsLastSync&&<span title={`${T2("Synced")} ${lmsLastSync}`}> · <Icon name="refresh" size={10} strokeWidth={2.2} style={{display:"inline-block",verticalAlign:"-1px",marginRight:3}}/>{(()=>{
                const dm=new Date().toLocaleString('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'});
                return lmsLastSync.startsWith(dm+", ")?lmsLastSync.slice(dm.length+2):lmsLastSync;
              })()}</span>}
            </div>
          </div>
          {currentUser?.role==='admin'&&(
            <div style={{position:"relative",flexShrink:0}}>
              <button onClick={syncLms} disabled={lmsSyncing} className={lmsSyncing?"kh-tapmin":"kh-calnav kh-tapmin"}
                title={lmsSyncing?T2("Syncing…"):T2("Sync LMS")} aria-label={lmsSyncing?T2("Syncing…"):T2("Sync LMS")}
                style={{width:40,height:40,display:"inline-flex",alignItems:"center",justifyContent:"center",
                  padding:0,boxSizing:"border-box",borderRadius:12,
                  backgroundColor:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,
                  color:lmsSyncing?K.textFaint:K.hdrTitle,cursor:lmsSyncing?"wait":"pointer"}}>
                {lmsSyncing
                  ? <span style={{display:"inline-block",width:15,height:15,border:`2px solid ${K.textFaint}`,borderTopColor:"transparent",borderRadius:"50%",animation:"lms-spin .8s linear infinite"}}/>
                  : <Icon name="refresh" size={17} strokeWidth={1.9}/>}
              </button>
              {lmsReviewCount>0&&(
                <button onClick={(e)=>{e.stopPropagation();setShowLmsReview(true);}} title={T2("LMS sync needs review")}
                  style={{position:"absolute",top:-4,right:-4,minWidth:16,height:16,padding:"0 4px",borderRadius:999,
                    background:"#C4790C",border:"2px solid #FFFFFF",color:"#fff",fontSize:9.5,fontWeight:800,
                    display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer"}}>
                  {lmsReviewCount>9?"9+":lmsReviewCount}
                </button>
              )}
            </div>
          )}
          <button onClick={()=>openAdd(todayStr)} className="kh-rip" onPointerDown={ripple}
            style={{display:"inline-flex",alignItems:"center",justifyContent:"center",gap:6,padding:"0 14px",height:40,flexShrink:0,
              boxSizing:"border-box",borderRadius:12,background:K.brand,color:"#FFFFFF",border:"none",
              fontFamily:K.fontBody,boxShadow:K.shadowCard,fontSize:13,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"}}>
            <Icon name="plus" size={15} strokeWidth={2.3}/>{T2("Add Event")}
          </button>
        </div>
      </>
      ):(
      <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap",marginBottom:topSlot?0:18}}>
        {/* Title and today's date on the left, on the same small frosted
            card as the totals beside it - the page photo shows through here
            and made bare text (even with a glow) hard to read. Its auto
            margin still pushes the totals and actions to the right. */}
        <div style={{marginRight:"auto",minWidth:0,display:"flex",alignItems:"center",gap:11,
          padding:"6px 18px 6px 7px",borderRadius:13,
          backgroundColor:"rgba(251,250,245,.82)",backdropFilter:"blur(10px)",WebkitBackdropFilter:"blur(10px)",
          border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard}}>
          <span style={{width:32,height:32,borderRadius:10,flexShrink:0,background:K.sageBg,
            border:`1px solid ${K.sageBorder}`,color:K.brand,
            display:"flex",alignItems:"center",justifyContent:"center"}}>
            <Icon name="home" size={15} strokeWidth={1.8}/>
          </span>
          <div style={{minWidth:0}}>
            <div style={{...type.pageTitle,fontSize:21,lineHeight:1,color:K.hdrTitle,letterSpacing:"-0.2px",whiteSpace:"nowrap"}}>{T2("Dashboard")}</div>
            <div style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,marginTop:3,whiteSpace:"nowrap"}}>
              {new Date(todayStr+"T00:00").toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}
            </div>
          </div>
        </div>
        {[{id:"month",label:T2("Events this month"),icon:"calendar",n:monthEvs.length},
          {id:"fy",label:`${T2("FY total")} · ${String(fyStartYr).slice(2)}–${String(fyStartYr+1).slice(2)}`,icon:"chart",n:fyEvs.length}
         ].map(s=>(
          <div key={s.label}
            onMouseEnter={s.id==="fy"?()=>setFyTipOpen(true):undefined}
            onMouseLeave={s.id==="fy"?()=>setFyTipOpen(false):undefined}
            style={{display:"flex",alignItems:"center",gap:10,position:"relative",
            padding:"6px 16px 6px 7px",
            borderRadius:13,backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard}}>
            {s.id==="fy"&&fyTipOpen&&(
              <div style={{position:"absolute",top:"100%",right:0,marginTop:8,zIndex:20,minWidth:220,
                backgroundColor:"#fff",border:`1px solid ${K.cardWarmLine}`,borderRadius:14,boxShadow:K.shadowLift,
                padding:"12px 14px"}}>
                <div style={{fontFamily:K.fontBody,fontSize:10.5,fontWeight:700,letterSpacing:0.5,textTransform:"uppercase",
                  color:K.textFaint,marginBottom:8}}>{T2("By menu type")}</div>
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  {fyMenuBreakdown.map(([name,count])=>(
                    <div key={name} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:14}}>
                      <span style={{fontFamily:K.fontBody,fontSize:12.5,color:K.hdrTitle,overflow:"hidden",
                        textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{name}</span>
                      <span style={{fontFamily:K.fontBody,fontSize:12.5,fontWeight:700,color:K.brand,
                        fontVariantNumeric:"tabular-nums",flexShrink:0}}>{count}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <span style={{width:32,height:32,borderRadius:10,flexShrink:0,background:K.sageBg,
              border:`1px solid ${K.sageBorder}`,color:K.brand,
              display:"flex",alignItems:"center",justifyContent:"center"}}>
              <Icon name={s.icon} size={15} strokeWidth={1.8}/>
            </span>
            <div>
              <div style={{fontFamily:K.fontBody,fontSize:17,fontWeight:700,color:K.hdrTitle,lineHeight:1,
                letterSpacing:"-0.5px",fontVariantNumeric:"tabular-nums"}}>{s.n.toLocaleString()}</div>
              <div style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,marginTop:2,whiteSpace:"nowrap"}}>{s.label}</div>
            </div>
          </div>
        ))}
        <style>{`@keyframes lms-spin{to{transform:rotate(360deg)}}`}</style>
        {currentUser?.role==='admin'&&(
          <div style={{position:"relative",flexShrink:0}}>
            <button onClick={syncLms} disabled={lmsSyncing} className={lmsSyncing?undefined:"kh-calnav"}
              style={{display:"inline-flex",alignItems:"center",gap:10,padding:"0 16px",minHeight:42,boxSizing:"border-box",borderRadius:13,
                backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard,
                color:lmsSyncing?K.textFaint:K.textBody,fontFamily:K.fontBody,fontSize:13,fontWeight:600,
                cursor:lmsSyncing?"wait":"pointer",whiteSpace:"nowrap"}}>
              {lmsSyncing
                ? <span style={{display:"inline-block",width:15,height:15,border:`2px solid ${K.textFaint}`,borderTopColor:"transparent",borderRadius:"50%",animation:"lms-spin .8s linear infinite"}}/>
                : <Icon name="refresh" size={16} strokeWidth={1.9}/>}
              {lmsSyncing?T2("Syncing…"):T2("Sync LMS")}
              {lmsLastSync&&<span style={{fontSize:11.5,fontWeight:500,color:K.hdrMeta}}>{lmsLastSync}</span>}
            </button>
            {lmsReviewCount>0&&(
              <button onClick={(e)=>{e.stopPropagation();setShowLmsReview(true);}} title={T2("LMS sync needs review")}
                style={{position:"absolute",top:-6,right:-6,minWidth:18,height:18,padding:"0 5px",borderRadius:999,
                  background:"#C4790C",border:"2px solid #FFFFFF",color:"#fff",fontSize:10.5,fontWeight:800,
                  display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer"}}>
                {lmsReviewCount>9?"9+":lmsReviewCount}
              </button>
            )}
          </div>
        )}
        <button onClick={()=>openAdd(todayStr)} className="kh-rip" onPointerDown={ripple}
          style={{display:"inline-flex",alignItems:"center",gap:9,padding:"0 20px",minHeight:42,boxSizing:"border-box",borderRadius:13,
            background:K.brand,color:"#FFFFFF",border:"none",fontFamily:K.fontBody,boxShadow:K.shadowCard,
            fontSize:13,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"}}>
          <Icon name="plus" size={15} strokeWidth={2.2}/>{T2("Add Event")}
        </button>
      </div>
      ); return topSlot?createPortal(topBar,topSlot):topBar; })()}
      {/* Phone totals: one card, two halves, so they read as a pair of numbers
          rather than two more buttons. Rendered here in the page, NOT in the
          portalled top bar: the shell's header row does not scroll, so up
          there they stayed pinned over the calendar. Only the slim app bar
          (menu, title, Sync, Add Event) stays put. */}
      {isMobile&&(
        <div className="dash-mstats" style={{flex:"1 1 100%",display:"grid",gridTemplateColumns:"minmax(0,1fr) minmax(0,1fr)",
          backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:14,boxShadow:K.shadowCard,
          marginBottom:10,overflow:"hidden"}}>
          {[{label:T2("Events this month"),icon:"calendar",n:monthEvs.length},
            {label:`${T2("FY total")} · ${String(fyStartYr).slice(2)}–${String(fyStartYr+1).slice(2)}`,icon:"chart",n:fyEvs.length}
           ].map((s,i)=>(
            <div key={s.label} style={{display:"flex",alignItems:"center",gap:10,minWidth:0,padding:"10px 12px",
              borderLeft:i?`1px solid ${K.cardWarmLine}`:"none"}}>
              <span style={{width:30,height:30,borderRadius:9,flexShrink:0,background:K.sageBg,
                border:`1px solid ${K.sageBorder}`,color:K.brand,
                display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name={s.icon} size={14} strokeWidth={1.8}/>
              </span>
              <div style={{minWidth:0}}>
                <div style={{fontFamily:K.fontBody,fontSize:18,fontWeight:700,color:K.hdrTitle,lineHeight:1,
                  letterSpacing:"-0.5px",fontVariantNumeric:"tabular-nums"}}>{s.n.toLocaleString()}</div>
                <div style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta,marginTop:3,lineHeight:1.2,
                  overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{s.label}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Phone: both alerts as one 2-column row of tiles; tapping one opens
          its list in a bottom sheet (theme.js .dash-alerts: a lone tile spans
          both columns, none hides the row).
          Desktop: display:contents, so nothing changes there. */}
      <div className="dash-alerts" style={isMobile
        ? {display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:10,marginBottom:12}
        : {display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:18,marginBottom:18}}>
      {/* ══ UNCONFIRMED MENU ALERTS (grouped by timeframe) ══ */}
      {(()=>{
        const isCustom=ev=>!ev.custom_menu_confirmed&&(!ev.menuPackage||ev.menuPackage==="(Custom)"||ev.menuPackage==="Custom");
        const isODCUnconfirmed=ev=>ev.venue==="Outdoor Catering (ODC)"&&!ev.odc_menu_confirmed;
        // ODC functions never carry a menuPackage — they're bespoke by design —
        // so isCustom(ev) was permanently true for every one of them regardless
        // of odc_menu_confirmed. Saving "Edit function" correctly set the flag,
        // but the isCustom branch kept re-flagging the event anyway, so it
        // could never actually leave this list. ODC events are judged solely by
        // odc_menu_confirmed; only non-ODC events are judged by isCustom, which
        // also respects custom_menu_confirmed (set via KitchenHub's "Mark menu
        // as built" action) so a confirmed custom menu drops off this list too.
        const candidates = safeEvs.filter(ev=>ev.date>=todayStr && (ev.venue==="Outdoor Catering (ODC)" ? isODCUnconfirmed(ev) : isCustom(ev)));
        // Dedup by id (guard LMS sync duplicates); fallback to guest+date+venue for id-less rows
        const seen=new Set();
        const unconfirmed = candidates.filter(ev=>{
          const k=ev.id?String(ev.id):`${ev.guest}|${ev.date}|${ev.venue}`;
          if(seen.has(k)) return false;
          seen.add(k);
          return true;
        }).sort((a,b)=>a.date.localeCompare(b.date));
        // Last one confirmed while the list was open: drop the open flag too,
        // or the dialog / sheet would pop up by itself the next time a menu
        // needs confirming. (A guarded same-component update during render.)
        if(unconfirmed.length===0){ if(mcOpen) setMcOpen(false);
          return clearTile(T2("All menus confirmed"),T2("Nothing waiting for confirmation"),T2("Menus to confirm")); }

        // ── filter → sort → page ──────────────────────────────────────────
        // The three collapsible urgency buckets are gone. Two of them were
        // closed by default, so most of the list was invisible and the counts
        // in the headers were the only thing anyone read.
        const q=mcQuery.trim().toLowerCase();
        const rows=unconfirmed.filter(ev=>{
          const dd=daysDiff(ev.date);
          if(mcFrame==="week"&&dd>7) return false;
          if(mcFrame==="month"&&(dd<=7||dd>21)) return false;
          if(mcFrame==="later"&&dd<=21) return false;
          if(mcVenue!=="All"&&ev.venue!==mcVenue) return false;
          if(q&&!(`${ev.guest||""} ${ev.venue||""} ${ev.odc_location||""}`.toLowerCase().includes(q))) return false;
          return true;
        });
        const val=(ev,k)=>k==="guest"?String(ev.guest||"").toLowerCase()
          :k==="venue"?String(ev.venue||"").toLowerCase()
          :k==="pax"?(+ev.pax||0)
          // "in" and "date" order identically — days-away is a function of the
          // date — so both sort on the date and stay consistent with each other.
          :String(ev.date||"");
        const sorted=[...rows].sort((a,b)=>{
          const x=val(a,mcSort.k), y=val(b,mcSort.k);
          return (x<y?-1:x>y?1:0)*mcSort.dir;
        });
        const pages=Math.max(1,Math.ceil(sorted.length/MC_PER_PAGE));
        // Filtering can strand the viewer past the end of a shorter list, so
        // the page is clamped on read rather than reset by an effect.
        const page=Math.min(mcPage,pages);
        const from=(page-1)*MC_PER_PAGE;
        const pageRows=sorted.slice(from,from+MC_PER_PAGE);
        const sortBtn=(k,label,align)=>(
          <button onClick={()=>setSortKey(k)} className="kh-sorth"
            style={{display:"inline-flex",alignItems:"center",gap:5,background:"none",border:"none",padding:0,
              cursor:"pointer",font:"inherit",color:"inherit",letterSpacing:"inherit",
              textTransform:"inherit",justifyContent:align==="right"?"flex-end":"flex-start",width:"100%"}}>
            {label}
            <span style={{display:"flex",opacity:mcSort.k===k?1:.32,
              transform:mcSort.k===k&&mcSort.dir<0?"rotate(180deg)":"none"}}>
              <Icon name="chevronD" size={11} strokeWidth={2.6}/>
            </span>
          </button>
        );
        const FRAMES=[{k:"all",l:T2("All dates")},{k:"week",l:T2("This week")},{k:"month",l:T2("Next 2 weeks")},{k:"later",l:T2("Later")}];
        // asTile: the phone's closed tile. sheet: the same card inside the
        // phone's bottom sheet - its header sticks while the rows scroll, and
        // it closes with the X rather than by tapping the header.
        // asTile: the closed card (phone: count tile, desktop: deskTile).
        // !asTile: the open list - phone bottom sheet / desktop dialog.
        const mcCard=(asTile)=>{ const sheet=!asTile; return(
          <div className={asTile?"dash-atile":undefined} style={{marginBottom:0,backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,
            borderRadius:isMobile?14:16,boxShadow:K.shadowCard,overflow:"hidden",borderLeft:isMobile?`1px solid ${K.cardWarmLine}`:`3px solid ${K.danger}`,
            ...(sheet?{border:"none",borderLeft:"none",borderRadius:0,boxShadow:"none",overflow:"visible",background:"transparent"}:null)}}>
            {/* ── Section header: what it is, and the controls over it ──
                The whole bar toggles. role/tabIndex/onKeyDown rather than a
                <button>, because when this is open it contains the filter
                buttons and a button cannot be nested inside a button. */}
            {sheet&&isMobile&&sheetHandle}
            <div {...(sheet?{}:{onClick:()=>setMcOpen(v=>!v),role:"button",tabIndex:0,"aria-expanded":mcOpen,
                onKeyDown:e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setMcOpen(v=>!v);}},className:"kh-secrow"})}
              style={{display:"flex",alignItems:"center",gap:isMobile?12:14,flexWrap:"wrap",padding:isMobile?(asTile?"10px 12px":"12px 14px"):(asTile?"15px 18px":"16px 22px"),
                cursor:sheet?"default":"pointer",userSelect:"none",
                ...(sheet?{position:"sticky",top:0,zIndex:3,background:"rgba(251,250,245,.9)",
                  backdropFilter:"blur(10px)",WebkitBackdropFilter:"blur(10px)",borderBottom:`1px solid ${K.cardWarmLine}`}:null)}}>
              {sheet&&sheetLeaves}
              {asTile ? (isMobile ? alertTile(unconfirmed.length,
                unconfirmed.length===1?T2("Menu to confirm"):T2("Menus to confirm"),
                `${T2("earliest")} ${new Date(unconfirmed[0].date+"T00:00").toLocaleString("en",{day:"numeric",month:"short"})}`)
                : deskTile(`${unconfirmed.length} ${unconfirmed.length===1?T2("menu needs confirmation"):T2("menus need confirmation")}`,
                  `${T2("Earliest")} ${new Date(unconfirmed[0].date+"T00:00").toLocaleString("en",{day:"numeric",month:"short"})} · ${T2("open to confirm each menu")}`)) : (<>
              <span style={{width:36,height:36,borderRadius:11,flexShrink:0,background:K.dangerBg,
                border:`1px solid ${K.dangerBorder}`,color:K.danger,
                display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="alert" size={17} strokeWidth={2}/>
              </span>
              {isMobile?(
                /* Phone: title over date in one column beside the icon, so
                   the date doesn't wrap onto Review's line on its own. */
                <span style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",gap:2}}>
                  <span style={{fontFamily:K.fontBody,fontSize:14,fontWeight:600,color:K.hdrTitle,lineHeight:1.25}}>
                    {unconfirmed.length} {unconfirmed.length===1?T2("menu needs confirmation"):T2("menus need confirmation")}
                  </span>
                  <span style={{fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>
                    {T2("earliest")} {new Date(unconfirmed[0].date+"T00:00").toLocaleString("en",{day:"numeric",month:"short"})}
                  </span>
                </span>
              ):(<>
              <span style={{fontFamily:K.fontBody,fontSize:14,fontWeight:600,color:K.hdrTitle,whiteSpace:"nowrap"}}>
                {unconfirmed.length} {unconfirmed.length===1?T2("menu needs confirmation"):T2("menus need confirmation")}
              </span>
              <span style={{fontFamily:K.fontBody,fontSize:13,color:K.hdrMeta,whiteSpace:"nowrap"}}>
                — {T2("earliest")} {new Date(unconfirmed[0].date+"T00:00").toLocaleString("en",{day:"numeric",month:"short"})}
              </span>
              </>)}
              {sheet?sheetClose(()=>{setMcOpen(false);setMcFrameMenu(false);}):(
              <span style={{marginLeft:mcOpen&&!isMobile?0:"auto",display:"inline-flex",alignItems:"center",gap:5,flexShrink:0,
                fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:K.danger}}>
                {mcOpen?T2("Hide"):T2("Review")}
                <Icon name={mcOpen?"chevronD":"chevronR"} size={14} strokeWidth={2.4}/>
              </span>)}
              {/* The filters sit inside the toggle, so they have to swallow
                  their own clicks — otherwise picking a venue would fold the
                  table it was filtering. */}
              {/* kh-mc*: on a phone (theme.js) search + date range share one
                  row and the venue chips become one sideways-scrolling row,
                  instead of three wrapped lines. */}
              {mcOpen&&<div onClick={e=>e.stopPropagation()} className="kh-mcfilters"
                style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:9,flexWrap:"wrap",cursor:"default",
                  ...(isMobile||sheet?{flex:"1 1 100%",marginLeft:0}:null)}}>
                {isMobile?(
                  <div ref={mcFrameRef} className="kh-mcsel" style={{position:"relative"}}>
                    <button type="button" onClick={()=>setMcFrameMenu(o=>!o)} aria-haspopup="listbox" aria-expanded={mcFrameMenu}
                      style={{display:"inline-flex",alignItems:"center",justifyContent:"space-between",gap:8,height:40,width:"100%",
                        padding:"0 12px 0 14px",boxSizing:"border-box",borderRadius:999,cursor:"pointer",whiteSpace:"nowrap",
                        border:`1px solid ${mcFrameMenu||mcFrame!=="all"?K.brand:K.cardWarmLine}`,
                        background:mcFrame!=="all"?K.sageSel:"#FFFFFF",color:K.hdrTitle,
                        fontFamily:K.fontBody,fontSize:12.5,fontWeight:600,WebkitTapHighlightColor:"transparent"}}>
                      <span style={{display:"inline-flex",alignItems:"center",gap:6}}>
                        <Icon name="calendar" size={13} strokeWidth={2}/>{(FRAMES.find(f=>f.k===mcFrame)||FRAMES[0]).l}
                      </span>
                      <span style={{display:"flex",color:K.hdrMeta,transform:mcFrameMenu?"rotate(180deg)":"none",transition:"transform .15s ease"}}>
                        <Icon name="chevronD" size={14} strokeWidth={2.3}/>
                      </span>
                    </button>
                    {mcFrameMenu&&(
                      <div role="listbox" aria-label={T2("Dates")} className="dash-menu-pop"
                        style={{position:"absolute",top:"calc(100% + 6px)",right:0,zIndex:20,width:168,padding:4,
                          background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,borderRadius:12,
                          boxShadow:"0 12px 28px rgba(20,28,22,.14), 0 2px 6px rgba(20,28,22,.06)"}}>
                        <div style={{...type.label,fontSize:9.5,color:K.textFaint,padding:"6px 10px 4px"}}>{T2("Show")}</div>
                        {FRAMES.map(f=>{const on=mcFrame===f.k; return(
                          <button key={f.k} type="button" role="option" aria-selected={on}
                            onClick={()=>{setMcFrame(f.k);setMcPage(1);setMcFrameMenu(false);}}
                            className={"dash-menu-opt"+(on?" is-on":"")}
                            style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,width:"100%",
                              minHeight:34,padding:"0 10px",borderRadius:8,border:"none",cursor:"pointer",textAlign:"left",
                              background:on?K.sageSel:"transparent",color:on?K.brand:K.textBody,
                              fontFamily:K.fontBody,fontSize:13,fontWeight:on?600:500,WebkitTapHighlightColor:"transparent"}}>
                            {f.l}
                            {on&&<Icon name="tick" size={14} strokeWidth={2.4}/>}
                          </button>
                        );})}
                      </div>
                    )}
                  </div>
                ):(
                <select value={mcFrame} onChange={e=>{setMcFrame(e.target.value);setMcPage(1);}}
                  className="kh-planinput kh-mcsel"
                  style={{padding:"8px 12px",borderRadius:999,border:`1px solid ${K.cardWarmLine}`,
                    background:"#FFFFFF",fontFamily:K.fontBody,fontSize:12.5,fontWeight:600,
                    color:K.textBody,cursor:"pointer"}}>
                  {FRAMES.map(f=><option key={f.k} value={f.k}>{f.l}</option>)}
                </select>
                )}
                <div className="kh-mcchips" style={{display:"contents"}}>
                {["All",...VENUES].map(v=>{
                  const on=mcVenue===v, c=v==="All"?null:gp(v).c;
                  return(
                    <button key={v} onClick={()=>{setMcVenue(v);setMcPage(1);}} className={on?undefined:"kh-calnav"}
                      style={{display:"inline-flex",alignItems:"center",gap:6,padding:"8px 14px",borderRadius:999,
                        fontFamily:K.fontBody,fontSize:12.5,fontWeight:on?700:600,cursor:"pointer",
                        background:on?K.brand:"#FFFFFF",color:on?"#FFFFFF":K.textBody,
                        border:`1px solid ${on?K.brand:K.cardWarmLine}`,whiteSpace:"nowrap"}}>
                      {c&&<span style={{width:7,height:7,borderRadius:"50%",background:c,flexShrink:0}}/>}
                      {v==="All"?T2("All"):(VP[v]||{}).code||v.slice(0,3)}
                    </button>
                  );
                })}
                </div>
                <span className="kh-mcsearch" style={{position:"relative",display:"inline-flex",alignItems:"center"}}>
                  <span style={{position:"absolute",left:13,display:"flex",color:K.textFaint,pointerEvents:"none"}}>
                    <Icon name="search" size={14} strokeWidth={1.9}/>
                  </span>
                  <input value={mcQuery} onChange={e=>{setMcQuery(e.target.value);setMcPage(1);}}
                    placeholder={T2("Search guest or venue…")} className="kh-planinput"
                    style={{width:210,padding:"8px 13px 8px 34px",borderRadius:999,
                      border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
                      fontFamily:K.fontBody,fontSize:12.5,color:K.hdrTitle}}/>
                </span>
              </div>}
              </>)}
            </div>

            {mcOpen&&!asTile&&(<div className={sheet&&isMobile?"kh-mcrows":undefined}
              style={sheet?{margin:isMobile?"12px 12px 0":"16px 22px 0",borderRadius:16,overflow:"hidden",border:`1px solid ${K.cardWarmLine}`,
                background:"rgba(255,255,255,.78)",boxShadow:K.shadowCard}:{display:"contents"}}>
            {/* ── Column heads ── */}
            <div className="kh-mchead" style={{background:"#F4F2EC",
              borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`,
              padding:"10px 18px 10px 22px",...type.label,fontSize:10,color:K.hdrMeta}}>
              {sortBtn("date",T2("Date"))}
              {sortBtn("guest",T2("Guest name"))}
              {sortBtn("venue",T2("Venue"))}
              <span>{T2("Type")}</span>
              <span>{T2("Package")}</span>
              {sortBtn("pax",T2("Pax"),"right")}
              {sortBtn("in",T2("In"),"right")}
              <span style={{textAlign:"right"}}>{T2("Actions")}</span>
            </div>

            {/* ── Rows ── */}
            {pageRows.length===0&&(
              <div style={{padding:"28px 18px",textAlign:"center",fontFamily:K.fontBody,
                fontSize:13,color:K.hdrMeta,background:"#FFFFFF"}}>
                {T2("No menus match these filters.")}
              </div>
            )}
            {pageRows.map(ev=>{
              const isODC=ev.venue==="Outdoor Catering (ODC)";
              const dd=daysDiff(ev.date);
              const p=gp(ev.venue);
              // The urgency that used to be a bucket heading is now a spine on
              // the row itself, so it travels with the function instead of
              // living in a header two rows up.
              const spine=dd<=7?K.danger:dd<=21?K.warn:K.ok;
              return(
                <div key={ev.id||`${ev.guest}-${ev.date}`} className="kh-mcrow"
                  style={{borderTop:`1px solid ${K.lineSoft}`,background:"#FFFFFF",
                    padding:"11px 18px 11px 22px",position:"relative"}}>
                  <span style={{position:"absolute",left:0,top:0,bottom:0,width:4,background:spine}}/>
                  {evDateTile(ev.date,p)}
                  <div style={{minWidth:0}}>
                    <div style={{fontFamily:K.fontBody,fontSize:13.5,fontWeight:700,color:K.hdrTitle,
                      overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{niceName(ev.guest)}</div>
                    <div style={{display:"inline-flex",alignItems:"center",gap:5,marginTop:3,
                      fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta}}>
                      <Icon name="clock" size={12} strokeWidth={1.9}/>{(VP[ev.venue]||{}).code||"EV"} · {ev.time}
                    </div>
                  </div>
                  <div style={{minWidth:0,display:"inline-flex",alignItems:"center",gap:6,
                    fontFamily:K.fontBody,fontSize:12.5,color:K.textBody}}>
                    <span style={{color:p.c,display:"flex",flexShrink:0}}><Icon name="building" size={13} strokeWidth={1.9}/></span>
                    <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                      {isODC?(ev.odc_location||T2("Location TBD")):ev.venue}
                    </span>
                  </div>
                  <div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textBody,
                    overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.type||"—"}</div>
                  <div style={{minWidth:0}}>
                    <div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.textBody,
                      overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{describeEventMenu(ev)}</div>
                    {ev.lms_source&&<span style={{...badgeStyle(K.hdrMeta,"#FFFFFF",K.cardWarmLine),marginTop:5}}>LMS</span>}
                  </div>
                  <div style={{textAlign:"right"}}>
                    <div style={{fontFamily:K.fontBody,fontSize:18,fontWeight:700,color:K.hdrTitle,
                      lineHeight:1.1,letterSpacing:"-0.4px",fontVariantNumeric:"tabular-nums"}}>{ev.pax}</div>
                    <div style={{fontFamily:K.fontBody,fontSize:11,color:K.hdrMeta}}>{T2("pax")}</div>
                  </div>
                  <div style={{textAlign:"right"}}>
                    <span style={dd<=1
                      ? badgeStyle(K.danger,K.dangerBg,K.dangerBorder)
                      : {fontFamily:K.fontBody,fontSize:12.5,fontWeight:600,color:K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>
                      {daysLabel(dd)}
                    </span>
                  </div>
                  <div style={{display:"flex",justifyContent:"flex-end",gap:8}}>
                    <button onClick={()=>openEdit(ev)} className="kh-calnav"
                      style={{display:"inline-flex",alignItems:"center",gap:6,padding:"8px 15px",borderRadius:999,
                        background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.textBody,
                        fontFamily:K.fontBody,fontSize:12,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"}}>
                      {T2("Confirm")}<Icon name="chevronR" size={13} strokeWidth={2.2}/>
                    </button>
                  </div>
                </div>
              );
            })}

            {/* ── Pagination — the same Pager the upcoming cards use ──
                Skipped on a single page: with no buttons to hold it is a
                footer that only restates the count already in the header. */}
            {pages>1&&(
              <div style={{display:"flex",padding:"12px 18px",borderTop:`1px solid ${K.cardWarmLine}`}}>
                <Pager page={page} pages={pages} onPage={setMcPage}
                  from={from} shown={MC_PER_PAGE} total={sorted.length} T2={T2}/>
              </div>
            )}
            </div>)}
          </div>
        );};
        const closeMc=()=>{setMcOpen(false);setMcFrameMenu(false);};
        return(<>{mcCard(true)}{mcOpen&&(isMobile
          ? alertSheet(T2("Menus to confirm"),closeMc,mcCard(false))
          : alertModal(T2("Menus to confirm"),closeMc,mcCard(false)))}</>);
      })()}

      {/* ══ NO-SOP DISH ALERTS ══ A dish added to an upcoming function's menu
          (via Booked Functions or Build Menu) that has no recipe at all.
          Kitchen Hub's Planning tab already flags this per-event (the
          "Unmapped" bucket), but that only gets seen by whoever opens that
          one event's Planning tab — this is the page everyone opens first,
          so it's where a brand-new custom dish reliably gets noticed days
          before the function, not discovered at D-1. Same "has a recipe OR
          is issued from store" definition Planning's Unmapped bucket uses,
          so the two never disagree about what counts as missing. */}
      {(()=>{
        // Scanning all ~280 upcoming functions' full menus on every Dashboard
        // render was the actual cost — narrowed to the next 7 days (where a
        // missing SOP is actually urgent) instead of every booked function.
        const weekOut = relDate(7);
        // findRecipeForDish re-scans the whole recipe catalogue on every call
        // (no caching) — the actual cost was calling it once per (event, dish)
        // pair across ~280 functions' full menus. Collect every distinct dish
        // first, THEN run the expensive lookup once per unique name — popular
        // package dishes repeat across many functions, so this alone cuts the
        // call count far more than the 7-day window does on its own.
        const byDish = new Map(); // dish name -> events that need it
        safeEvs.filter(ev=>ev.date>=todayStr && ev.date<=weekOut).forEach(ev=>{
          const menu = Array.isArray(ev.menu) ? ev.menu : [];
          if(menu.length===0) return;
          const outsourced = Array.isArray(ev.outsourced_dishes) ? new Set(ev.outsourced_dishes) : null;
          menu.forEach(dish=>{
            if(!dish || (outsourced && outsourced.has(dish))) return;
            if(!byDish.has(dish)) byDish.set(dish, []);
            const list = byDish.get(dish);
            if(!list.some(e=>e.id===ev.id)) list.push(ev);
          });
        });
        const entries = [...byDish.entries()]
          .filter(([dish])=>!findRecipeForDish(dish) && !resolveDishStore(dish) && !isDishNoSopMarked(dish))
          .sort((a,b)=>a[0].localeCompare(b[0]));
        // As above: the last dish mapped while the list was open closes it.
        if(entries.length===0){ if(noSopOpen) setNoSopOpen(false);
          return clearTile(T2("Every dish has an SOP"),T2("On menus in the next 7 days"),T2("Dishes without SOP")); }
        // asTile / sheet: as for the menus card above.
        // Who needs the dish: EVERY function, full name and its date, soonest
        // first, wrapping onto as many lines as it takes (was the first 3
        // names, cut off with an ellipsis, then "+6 more"). Display only.
        const sopWho=(evs)=>{
          const list=[...evs].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
          return(<>
            <div style={{fontWeight:600,color:K.danger,fontVariantNumeric:"tabular-nums"}}>
              {evs.length} {evs.length===1?T2("function"):T2("functions")}
            </div>
            {/* One chip per function - its date, then the full name - so
                a long list scans instead of reading as a paragraph. */}
            <div style={{display:"flex",flexWrap:"wrap",gap:5,marginTop:6}}>
              {list.map((e,i)=>(
                <span key={e.id||i} style={{display:"inline-flex",alignItems:"baseline",gap:6,maxWidth:"100%",boxSizing:"border-box",
                  padding:"3px 9px",borderRadius:8,background:"#F6F4EE",border:`1px solid ${K.cardWarmLine}`,lineHeight:1.35}}>
                  {e.date&&<span style={{color:K.textFaint,fontSize:11,fontWeight:600,whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums"}}>
                    {new Date(e.date+"T00:00").toLocaleString("en",{day:"numeric",month:"short"})}
                  </span>}
                  <span style={{color:K.textBody,minWidth:0}}>{e.guest?niceName(e.guest):e.venue}</span>
                </span>
              ))}
            </div>
          </>);
        };
        const sopCard=(asTile)=>{ const sheet=!asTile; return (
          /* Phone: the same card and row as "menus need confirmation" above -
             warm card, red icon tile, "N things" title over one short line,
             Review/Hide at the right - so the two alerts read as a pair
             instead of a striped card on top of a pink one. */
          <div className={asTile?"dash-atile":undefined} style={{marginBottom:0,borderRadius:isMobile?14:16,backgroundColor:K.cardWarm,
            border:`1px solid ${K.cardWarmLine}`,borderLeft:isMobile?`1px solid ${K.cardWarmLine}`:`3px solid ${K.danger}`,boxShadow:K.shadowCard,overflow:"hidden",
            ...(sheet?{border:"none",borderLeft:"none",borderRadius:0,boxShadow:"none",overflow:"visible",background:"transparent"}:null)}}>
            {sheet&&isMobile&&sheetHandle}
            <div {...(sheet?{}:{onClick:()=>setNoSopOpen(o=>!o),role:"button",tabIndex:0,"aria-expanded":noSopOpen,
                onKeyDown:e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setNoSopOpen(o=>!o);}},
                className:"kh-secrow"})}
              style={{padding:isMobile?(asTile?"10px 12px":"12px 14px"):(asTile?"15px 18px":"16px 22px"),display:"flex",alignItems:"center",gap:isMobile?12:14,
                cursor:sheet?"default":"pointer",userSelect:isMobile?"none":undefined,
                ...(sheet?{position:"sticky",top:0,zIndex:3,background:"rgba(251,250,245,.9)",
                  backdropFilter:"blur(10px)",WebkitBackdropFilter:"blur(10px)",marginBottom:4}:null)}}>
              {sheet&&sheetLeaves}
              {asTile ? (isMobile ? alertTile(entries.length,
                entries.length===1?T2("Dish without SOP"):T2("Dishes without SOP"), T2("Add before D-1"))
                : deskTile(`${entries.length} ${entries.length===1?T2("dish with no SOP"):T2("dishes with no SOP")}`,
                  T2("On menus in the next 7 days · add the SOP before D-1"))) : (<>
              <span style={{width:36,height:36,borderRadius:11,flexShrink:0,background:K.dangerBg,
                border:`1px solid ${K.dangerBorder}`,color:K.danger,
                display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="alert" size={isMobile?17:18} strokeWidth={2}/>
              </span>
              {isMobile?(
                <span style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",gap:2}}>
                  <span style={{fontFamily:K.fontBody,fontSize:14,fontWeight:600,color:K.hdrTitle,lineHeight:1.25}}>
                    {entries.length} {entries.length===1?T2("dish with no SOP"):T2("dishes with no SOP")}
                  </span>
                  <span style={{fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>{T2("Add the SOP before D-1")}</span>
                </span>
              ):(
              <div style={{flex:1,minWidth:0,display:"flex",alignItems:"baseline",gap:10,flexWrap:"wrap",rowGap:2}}>
                {/* Desktop: one line, the same shape as "12 menus need
                    confirmation — earliest Dec 19" above it (was a serif
                    title, a red count pill and a second line on a pink card). */}
                <span style={{fontFamily:K.fontBody,fontSize:14,fontWeight:600,color:K.hdrTitle,whiteSpace:"nowrap"}}>
                  {entries.length} {entries.length===1?T2("dish with no SOP"):T2("dishes with no SOP")}
                </span>
                <span style={{fontFamily:K.fontBody,fontSize:13,color:K.hdrMeta}}>
                  — {T2("on menus in the next 7 days · add the SOP before D-1")}
                </span>
              </div>
              )}
              {sheet?sheetClose(()=>setNoSopOpen(false)):isMobile?(
                <span style={{display:"inline-flex",alignItems:"center",gap:5,flexShrink:0,
                  fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:K.danger}}>
                  {noSopOpen?T2("Hide"):T2("Review")}
                  <Icon name={noSopOpen?"chevronD":"chevronR"} size={14} strokeWidth={2.4}/>
                </span>
              ):(
              <span style={{display:"inline-flex",alignItems:"center",gap:5,flexShrink:0,
                fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:K.danger}}>
                {noSopOpen?T2("Hide"):T2("Review")}
                <Icon name={noSopOpen?"chevronD":"chevronR"} size={14} strokeWidth={2.4}/>
              </span>
              )}
              </>)}
            </div>
            {noSopOpen && !asTile && (
              <div style={isMobile?{padding:"0 12px 12px",display:"flex",flexDirection:"column",gap:8}:{padding:"6px 22px 4px"}}>
                {/* Desktop: every dish in one white panel split by hairlines,
                    two columns on a wide screen, capped at ~6 rows and
                    scrolling inside (16 full-width pink cards pushed the
                    calendar a whole screen down). The grid sits 1px wider and
                    taller than its clip so the outer edge lines are hidden. */}
                {!isMobile&&(
                <div style={{background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,borderRadius:14,overflow:"hidden"}}>
                {/* No overflow of its own: overflow-x:hidden here made the
                    browser turn overflow-y to auto, and the grid's 1px offset
                    gave it a second, inner scroller inside the dialog's. The
                    panel above (overflow:hidden) clips that offset already. */}
                <div className="dash-soplist">
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(min(440px,100%),1fr))",margin:"0 -1px -1px 0"}}>
                {entries.map(([dish,evs])=>{
                  return(
                  <div key={dish} style={{display:"flex",alignItems:"flex-start",gap:14,minWidth:0,padding:"12px 16px",
                    borderRight:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontFamily:K.fontBody,fontSize:13.5,fontWeight:600,color:K.hdrTitle,lineHeight:1.3,overflowWrap:"anywhere"}}>{dish}</div>
                      <div style={{marginTop:4,fontFamily:K.fontBody,fontSize:12,lineHeight:1.55,color:K.hdrMeta,overflowWrap:"anywhere"}}>
                        {sopWho(evs)}
                      </div>
                    </div>
                    {/* Opens the shared Dish Mapping modal right here — link it to an
                        existing SOP, link it to a store item instead, or mark it as
                        deliberately needing no SOP — so this banner is where the gap
                        actually gets closed, not just where it gets noticed. */}
                    <button onClick={()=>setMapDishName(dish)} className="kh-calnav"
                      style={{display:"inline-flex",alignItems:"center",gap:6,padding:"0 12px",minHeight:32,borderRadius:999,flexShrink:0,
                        background:"#FFFFFF",border:`1px solid ${K.dangerBorder}`,color:K.danger,
                        fontFamily:K.fontBody,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap"}}>
                      <Icon name="link" size={13} strokeWidth={2.1}/>{T2("Map dish")}
                    </button>
                  </div>
                  );
                })}
                </div>
                </div>
                </div>
                )}
                {isMobile&&entries.map(([dish,evs])=>(
                  /* Phone: dish name, then one left-aligned line of "N functions
                     · who it's for" under it (wraps in full, never cut), with
                     Map dish beside them instead of on a line of its own.
                     Same text, same button. */
                  <div key={dish} style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) auto",alignItems:"center",columnGap:12,
                    padding:"12px 12px 12px 14px",borderRadius:12,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`}}>
                    {/* Dish name with Map dish beside it; the function chips
                        get the full width of the card underneath. */}
                    <div style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.hdrTitle,lineHeight:1.3,overflowWrap:"anywhere",minWidth:0}}>{dish}</div>
                    <div style={{gridColumn:"1 / -1",gridRow:2,marginTop:6,fontFamily:K.fontBody,fontSize:12,lineHeight:1.5,color:K.hdrMeta,overflowWrap:"anywhere"}}>
                      {sopWho(evs)}
                    </div>
                    <button onClick={()=>setMapDishName(dish)} className="kh-calnav"
                      style={{display:"inline-flex",alignItems:"center",gap:6,padding:"0 12px",minHeight:36,borderRadius:999,
                        background:"#FFFFFF",border:`1px solid ${K.dangerBorder}`,color:K.danger,
                        fontFamily:K.fontBody,fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap"}}>
                      <Icon name="link" size={13} strokeWidth={2.1}/>{T2("Map dish")}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );};
        return(<>{sopCard(true)}{noSopOpen&&(isMobile
          ? alertSheet(T2("Dishes without SOP"),()=>setNoSopOpen(false),sopCard(false))
          : alertModal(T2("Dishes without SOP"),()=>setNoSopOpen(false),sopCard(false)))}</>);
      })()}
      </div>

      <div style={{display:"flex",gap:18,alignItems:"stretch",flexWrap:"wrap",marginBottom:24}}>
      {/* ── Left: calendar, the picked day, today's events ── */}
      <div style={{flex:"1 1 640px",minWidth:0,display:"flex",flexDirection:"column",gap:18}}>

        {/* ══ CALENDAR ══ */}
        {(()=>{
          const dStr = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
          const wkStart = new Date(weekAnchor+"T00:00"); wkStart.setDate(wkStart.getDate()-wkStart.getDay());
          const wkDays = Array.from({length:7},(_,i)=>{const d=new Date(wkStart);d.setDate(d.getDate()+i);return d;});
          const wkPrev = ()=>{const d=new Date(wkStart);d.setDate(d.getDate()-7);setWeekAnchor(dStr(d));};
          const wkNext = ()=>{const d=new Date(wkStart);d.setDate(d.getDate()+7);setWeekAnchor(dStr(d));};
          const wkTitle = `${wkDays[0].getDate()} ${T2(MO_FULL[wkDays[0].getMonth()]).slice(0,3)} – ${wkDays[6].getDate()} ${T2(MO_FULL[wkDays[6].getMonth()]).slice(0,3)} ${wkDays[6].getFullYear()}`;
          // Phone: the full "13 Dec – 19 Dec 2026" did not fit beside ‹ Today ›
          // and cut to "13 Dec – 19 Dec …"; there it reads "13–19 Dec" (or
          // "29 Dec – 4 Jan" across a month end), full range kept as a tooltip.
          const wkM0=T2(MO_FULL[wkDays[0].getMonth()]).slice(0,3), wkM6=T2(MO_FULL[wkDays[6].getMonth()]).slice(0,3);
          const wkTitleShort = wkDays[0].getMonth()===wkDays[6].getMonth()
            ? `${wkDays[0].getDate()}–${wkDays[6].getDate()} ${wkM6}`
            : `${wkDays[0].getDate()} ${wkM0} – ${wkDays[6].getDate()} ${wkM6}`;
          const monthPrefix = `${calYr}-${pad(calMo+1)}`;
          const monthList = filtered.filter(e=>e.date.startsWith(monthPrefix)).sort((a,b)=>a.date.localeCompare(b.date)||String(a.time||"").localeCompare(String(b.time||"")));
          const navBtn = {width:34,height:34,borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",
            cursor:"pointer",color:K.textBody,display:"flex",alignItems:"center",justifyContent:"center"};
          const goToday = ()=>{setCalYr(today.getFullYear());setCalMo(today.getMonth());setWeekAnchor(todayStr);setSel(null);};
          // Month grid: rows actually needed (5 or 6) - a trailing row that
          // is all next-month days carries no events and was dead space.
          const calRows = Math.ceil((calFirst+calDim)/7);
          // Desktop cells stretch to the side column's height, so they show
          // up to 3 functions (2 in a 6-row month) before "+N more".
          const chipMax = isMobile ? 1 : (calRows<=5 ? 3 : 2);
          const evChip = (ev,full) => {
            const vc=gp(ev.venue);
            return(
              <button key={ev.id} onClick={e=>{e.stopPropagation();openEdit(ev);}}
                title={`${ev.guest||""} · ${ev.time||""}`}
                style={{display:"flex",alignItems:"center",gap:6,width:"100%",padding:full?"7px 9px":"3px 7px",borderRadius:7,
                  border:"none",background:vc.bg,cursor:"pointer",textAlign:"left",minWidth:0,
                  fontFamily:K.fontBody,fontSize:11.5,fontWeight:500,color:K.hdrTitle}}>
                <span style={{width:6,height:6,borderRadius:"50%",background:vc.c,flexShrink:0}}/>
                <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest?niceName(ev.guest):T2("Function")}</span>
              </button>
            );
          };
          return(
        <div style={{backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:20,
          overflow:"hidden",boxShadow:K.shadowCard,
          ...(isMobile?null:{flex:"1 0 auto",display:"flex",flexDirection:"column"})}}>
          {/* Phone: month + "‹ Today ›" on one line, the view switch full
              width under it (flex order only — same buttons, same handlers). */}
          <div style={{display:"flex",alignItems:"center",gap:isMobile?8:10,padding:isMobile?"14px 14px 12px":"18px 22px 16px",flexWrap:"wrap",rowGap:isMobile?12:10}}>
            <div style={{...type.sectionHead,fontSize:isMobile?22:27,fontWeight:700,color:K.hdrTitle,letterSpacing:"-0.4px",marginRight:isMobile?0:8,
              ...(isMobile?{flex:"1 1 0",minWidth:118,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",order:0,
                fontVariantNumeric:"lining-nums"}:null)}} title={calView==="week"?wkTitle:undefined}>
              {calView==="week" ? (isMobile?wkTitleShort:wkTitle) : <KStableLabel labels={MO_FULL.map(m=>`${T2(m)} ${calYr}`)}>{`${T2(MO_FULL[calMo])} ${calYr}`}</KStableLabel>}
            </div>
            <button onClick={calView==="week"?wkPrev:calPrev} className="kh-calnav kh-tapmin" aria-label={T2("Previous")} style={isMobile?{...navBtn,order:1}:navBtn}>
              <Icon name="chevronL" size={15} strokeWidth={2.1}/>
            </button>
            <button onClick={calView==="week"?wkNext:calNext} className="kh-calnav kh-tapmin" aria-label={T2("Next")} style={isMobile?{...navBtn,order:3}:navBtn}>
              <Icon name="chevronR" size={15} strokeWidth={2.1}/>
            </button>
            <button onClick={goToday} className="kh-calnav"
              style={{marginLeft:isMobile?0:4,padding:isMobile?"0 14px":"8px 20px",borderRadius:999,background:"#FFFFFF",
                ...(isMobile?{order:2,height:40,flexShrink:0}:null),
                border:`1px solid ${K.cardWarmLine}`,color:K.textBody,fontFamily:K.fontBody,
                fontSize:13,fontWeight:700,cursor:"pointer"}}>{T2("Today")}</button>
            {venFil!=="All"&&(
              <button onClick={()=>setVenFil("All")} className="kh-calnav"
                style={{display:"inline-flex",alignItems:"center",gap:7,padding:isMobile?"0 12px 0 14px":"8px 14px",order:isMobile?4:undefined,
                  ...(isMobile?{height:40,boxSizing:"border-box",flexShrink:0}:null),
                  borderRadius:999,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.textBody,
                  fontFamily:K.fontBody,fontSize:12.5,fontWeight:600,cursor:"pointer"}}>
                <span style={{width:8,height:8,borderRadius:"50%",background:gp(venFil).c}}/>
                {(VP[venFil]||{}).code||venFil}
                <Icon name="close" size={12} strokeWidth={2.4}/>
              </button>
            )}
            {/* Month / Week / List. Phone: 40px tall like the buttons above
                it and the venue chip beside it; theme.js .dash-seg drops the
                focus ring a tap left stuck on a segment (keyboard keeps one). */}
            <div className="dash-seg" style={{marginLeft:"auto",display:"inline-flex",padding:3,borderRadius:12,background:"#F0EEE7",
              border:`1px solid ${K.cardWarmLine}`,...(isMobile?{order:5,flex:"1 1 180px",marginLeft:0}:null)}}>
              {[{k:"month",l:T2("Month")},{k:"week",l:T2("Week")},{k:"list",l:T2("List")}].map(o=>{
                const on=calView===o.k;
                return(
                  <button key={o.k} onClick={()=>{setCalView(o.k);if(o.k==="week")setWeekAnchor(sel||(calYr===today.getFullYear()&&calMo===today.getMonth()?todayStr:`${calYr}-${pad(calMo+1)}-01`));}}
                    style={{padding:"7px 16px",borderRadius:9,border:"none",cursor:"pointer",fontFamily:K.fontBody,flex:isMobile?1:undefined,minHeight:isMobile?32:undefined,
                      fontSize:13,fontWeight:on?700:500,background:on?"#FFFFFF":"transparent",
                      color:on?K.hdrTitle:K.hdrMeta,boxShadow:on?"0 1px 3px rgba(0,0,0,.08)":"none"}}>{o.l}</button>
                );
              })}
            </div>
          </div>

          {calView==="month"&&(<>
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",background:"#F4F2EC",
            borderTop:`1px solid ${K.cardWarmLine}`,borderBottom:`1px solid ${K.cardWarmLine}`}}>
            {DY.map(d=><div key={d} style={{textAlign:"center",fontFamily:K.fontBody,fontSize:11,letterSpacing:.8,
              textTransform:"uppercase",fontWeight:600,color:K.hdrMeta,padding:"10px 0"}}>{T2(d)}</div>)}
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",
            ...(isMobile?null:{flex:"1 1 auto",gridAutoRows:"1fr"})}}>
            {calCells.slice(0,calRows*7).map((cell,i)=>{
              const dt=calDate(cell);
              const evs2=dt?evsOn(dt):[];
              const isT=dt===todayStr, isS=dt===sel;
              const shownEvs=evs2.slice(0,chipMax);
              // Phone width: a text chip (venue dot + guest name) has no
              // room to breathe in a ~50px cell — the actual source of a
              // janky mobile calendar, not the grid itself. Below it becomes
              // a row of plain venue-colored dots (no text); .kh-calchips/
              // .kh-caldots (theme.js) toggle which renders, by viewport
              // width, so this is CSS-only and needs no resize listener.
              const dotEvs=evs2.slice(0,3);
              const dotMore=evs2.length-dotEvs.length;
              return(
                <div key={i} onClick={()=>{if(dt)setSel(isS?null:dt);}}
                  onDoubleClick={()=>{if(dt)openAdd(dt);}}
                  className={`kh-calcellbox${dt?" kh-calcell":""}`}
                  title={dt?T2("Double-click to add a function"):undefined}
                  style={{padding:"8px 8px 6px",cursor:dt?"pointer":"default",minWidth:0,overflow:"hidden",
                    borderBottom:`1px solid ${K.lineSoft}`,borderRight:(i%7)<6?`1px solid ${K.lineSoft}`:"none",
                    background:isS?K.sageSel:isT?"#F8F0DC":"transparent",
                    opacity:cell.c?1:.32}}>
                  <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:6,minHeight:22,minWidth:0}}>
                    <span style={{minWidth:22,height:22,padding:"0 5px",borderRadius:999,boxSizing:"border-box",flexShrink:0,
                      display:"inline-flex",alignItems:"center",justifyContent:"center",
                      fontFamily:K.fontBody,fontSize:13,fontVariantNumeric:"tabular-nums",
                      fontWeight:isT||isS?700:500,
                      background:isT?K.brand:"transparent",
                      color:isT?"#FFFFFF":isS?K.sageText:K.textBody}}>{cell.d}</span>
                    {/* The "TODAY" tag itself doesn't fit a phone-width cell —
                        the tinted background and filled date circle already
                        mark today without it. */}
                    {isT&&!isMobile&&<span style={{fontFamily:K.fontBody,fontSize:10,fontWeight:700,letterSpacing:.7,color:K.gold,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{T2("TODAY")}</span>}
                  </div>
                  <div className="kh-calchips" style={{flexDirection:"column",gap:4}}>
                    {shownEvs.map(ev=>evChip(ev,false))}
                    {evs2.length>shownEvs.length&&(
                      <span style={{fontFamily:K.fontBody,fontSize:11,fontWeight:600,color:K.hdrMeta,paddingLeft:2}}>
                        +{evs2.length-shownEvs.length} {T2("more")}
                      </span>
                    )}
                  </div>
                  <div className="kh-caldots" style={{alignItems:"center",gap:3,height:7}}>
                    {dotEvs.map(ev=>{
                      const vc=gp(ev.venue);
                      return <span key={ev.id} title={ev.guest||""} style={{width:5,height:5,borderRadius:"50%",background:vc.c,flexShrink:0,display:"block"}}/>;
                    })}
                    {dotMore>0 && (<span style={{fontFamily:K.fontBody,fontSize:8.5,fontWeight:700,color:K.hdrMeta,lineHeight:1}}>+{dotMore}</span>)}
                  </div>
                </div>
              );
            })}
          </div>
          </>)}

          {calView==="week"&&(
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",
            borderTop:`1px solid ${K.cardWarmLine}`,...(isMobile?null:{flex:"1 1 auto"})}}>
            {wkDays.map((d,i)=>{
              const ds=dStr(d), evs2=evsOn(ds), isT=ds===todayStr;
              return(
                <div key={ds} onDoubleClick={()=>openAdd(ds)} title={T2("Double-click to add a function")}
                  style={{minHeight:260,minWidth:0,padding:"10px 8px",background:isT?"#F8F0DC":"transparent",
                    borderRight:i<6?`1px solid ${K.lineSoft}`:"none"}}>
                  <div style={{textAlign:"center",marginBottom:10}}>
                    <div style={{fontFamily:K.fontBody,fontSize:11,letterSpacing:.8,textTransform:"uppercase",fontWeight:600,color:K.hdrMeta}}>{T2(DY[d.getDay()])}</div>
                    <div style={{display:"inline-flex",alignItems:"center",justifyContent:"center",minWidth:28,height:28,marginTop:4,borderRadius:999,
                      fontFamily:K.fontBody,fontSize:15,fontWeight:700,fontVariantNumeric:"tabular-nums",
                      background:isT?K.brand:"transparent",color:isT?"#FFFFFF":K.hdrTitle}}>{d.getDate()}</div>
                  </div>
                  {/* A 7-column week at phone width is ~45px/day — even less
                      room than Month's cells, so the full guest+time card
                      below (unchanged on tablet/desktop) can't render at all
                      there. Unlike Month's dots (visual-only — Month has its
                      own day-click-to-select drill-in), Week has no other
                      way to reach a day's functions, so these dots stay
                      clickable buttons, same onClick as the full card. */}
                  <div className="kh-calchips" style={{flexDirection:"column",gap:6}}>
                    {evs2.map(ev=>{
                      const vc=gp(ev.venue);
                      return(
                        <button key={ev.id} onClick={()=>openEdit(ev)} style={{display:"flex",flexDirection:"column",gap:3,
                          width:"100%",padding:"8px 9px",borderRadius:9,border:"none",background:vc.bg,cursor:"pointer",
                          textAlign:"left",minWidth:0,fontFamily:K.fontBody}}>
                          <span style={{display:"flex",alignItems:"center",gap:6,minWidth:0,fontSize:12,fontWeight:700,color:K.hdrTitle}}>
                            <span style={{width:6,height:6,borderRadius:"50%",background:vc.c,flexShrink:0}}/>
                            <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest?niceName(ev.guest):T2("Function")}</span>
                          </span>
                          <span style={{fontSize:11,color:K.hdrMeta}}>{ev.time||"—"} · {ev.pax} {T2("pax")}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="kh-caldots" style={{flexWrap:"wrap",gap:4,justifyContent:"center"}}>
                    {evs2.map(ev=>{
                      const vc=gp(ev.venue);
                      return <button key={ev.id} onClick={()=>openEdit(ev)} title={`${ev.guest||""} · ${ev.time||""}`}
                        style={{width:11,height:11,borderRadius:"50%",background:vc.c,border:"none",padding:0,cursor:"pointer",flexShrink:0}}/>;
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          )}

          {/* List: the month's functions grouped under one header per day
              (date, Today/Tomorrow, how many and total pax), each row time |
              name over venue + menu | pax. Was one full-width row per
              function with the same date tile repeated for every function
              that day. Same rows, same tap to edit. */}
          {calView==="list"&&(()=>{
            const groups=[];
            monthList.forEach(ev=>{ const g=groups[groups.length-1];
              if(g&&g.date===ev.date) g.evs.push(ev); else groups.push({date:ev.date,evs:[ev]}); });
            const padX=isMobile?14:22;
            return(
          <div style={{borderTop:`1px solid ${K.cardWarmLine}`}}>
            {monthList.length===0&&(
              <div style={{padding:"28px 22px",textAlign:"center",fontFamily:K.fontBody,fontSize:13,color:K.hdrMeta}}>{T2("Nothing booked this month.")}</div>
            )}
            {groups.map((g,gi)=>{
              const dd=daysDiff(g.date), past=dd<0;
              const evs=[...g.evs].sort((a,b)=>timeMins(a.time)-timeMins(b.time));
              const pax=evs.reduce((n,e)=>n+(+e.pax||0),0);
              return(
                <div key={g.date}>
                  <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",rowGap:2,
                    padding:`9px ${padX}px`,background:dd===0?"#F8F0DC":"#F4F2EC",
                    borderTop:gi>0?`1px solid ${K.cardWarmLine}`:"none",borderBottom:`1px solid ${K.cardWarmLine}`}}>
                    <span style={{fontFamily:K.fontBody,fontSize:13,fontWeight:700,color:past?K.hdrMeta:K.hdrTitle,
                      fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap"}}>
                      {new Date(g.date+"T00:00").toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"})}
                    </span>
                    {(dd===0||dd===1)&&<span style={dd===0
                      ? badgeStyle(K.brand,K.sageBg,K.sageBorder)
                      : badgeStyle(K.warn,K.warnBg,K.warnBorder)}>{daysLabel(dd)}</span>}
                    <span style={{fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta,fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap"}}>
                      {evs.length} {evs.length===1?T2("function"):T2("functions")} · {pax.toLocaleString()} {T2("pax")}
                    </span>
                  </div>
                  {evs.map((ev,i)=>{
                    const vc=gp(ev.venue);
                    const isODC=ev.venue==="Outdoor Catering (ODC)";
                    return(
                      <button key={ev.id} onClick={()=>openEdit(ev)} className="kh-calnav"
                        style={{display:"grid",gridTemplateColumns:isMobile?"62px minmax(0,1fr) auto":"92px minmax(0,1fr) auto",
                          alignItems:"center",columnGap:isMobile?10:16,width:"100%",padding:`10px ${padX}px`,
                          background:"transparent",border:"none",borderTop:i>0?`1px solid ${K.lineSoft}`:"none",
                          cursor:"pointer",textAlign:"left",minWidth:0,opacity:past?.62:1}}>
                        <span style={{fontFamily:K.fontBody,fontSize:13,fontWeight:600,color:K.hdrTitle,
                          fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                          {niceTime(ev.time)||"—"}
                        </span>
                        <span style={{minWidth:0}}>
                          <span style={{display:"flex",alignItems:"center",gap:8,minWidth:0}}>
                            <span style={{width:8,height:8,borderRadius:"50%",background:vc.c,flexShrink:0}}/>
                            <span style={{fontFamily:K.fontBody,fontSize:14,fontWeight:600,color:K.hdrTitle,
                              overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{niceName(ev.guest)}</span>
                          </span>
                          <span style={{display:"block",marginTop:2,paddingLeft:16,fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta,
                            overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                            {(VP[ev.venue]||{}).code||"EV"} · {isODC?(ev.odc_location||ev.venue):ev.venue} · {describeEventMenu(ev)}
                          </span>
                        </span>
                        <span style={{fontFamily:K.fontBody,textAlign:"right",whiteSpace:"nowrap"}}>
                          <span style={{fontSize:15,fontWeight:700,color:K.hdrTitle,fontVariantNumeric:"tabular-nums"}}>{ev.pax}</span>
                          <span style={{fontSize:11.5,color:K.hdrMeta,marginLeft:4}}>{T2("pax")}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
            );
          })()}
          {/* Phone: the Venues key lives here, under the grid whose dots
              it explains - same counts (the month on show), same tap-to-filter.
              Label on its own line, then one equal-width tile per venue (count
              over dot + code) so all five sit on one row instead of wrapping
              chips. The separate Venues card in the side column is
              skipped on a phone; it was a whole tall card, below Today's
              events, far from the calendar. */}
          {isMobile&&(
            <div style={{padding:"10px 12px 12px",borderTop:`1px solid ${K.cardWarmLine}`}}>
              <div style={{...type.label,fontSize:10,color:K.hdrMeta,marginBottom:8}}>{T2("Venues")}</div>
              <div style={{display:"grid",gridTemplateColumns:`repeat(${VENUES.length},minmax(0,1fr))`,gap:6}}>
              {VENUES.map(v=>{
                const on=venFil===v;
                const n=safeEvs.filter(e=>e.venue===v&&e.date.startsWith(`${calYr}-${pad(calMo+1)}`)).length;
                return(
                  <button key={v} onClick={()=>setVenFil(on?"All":v)} title={v} aria-pressed={on}
                    className={on?undefined:"kh-calnav"}
                    style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:3,
                      minWidth:0,minHeight:52,padding:"7px 4px",borderRadius:12,cursor:"pointer",fontFamily:K.fontBody,
                      background:on?K.sageSel:"#FFFFFF",border:`1px solid ${on?K.brand:K.cardWarmLine}`,color:K.textBody}}>
                    <span style={{fontSize:17,lineHeight:1,fontWeight:700,color:n>0?K.hdrTitle:K.textFaint,
                      fontVariantNumeric:"tabular-nums lining-nums"}}>{n}</span>
                    <span style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:11,lineHeight:1.1,
                      fontWeight:on?700:600,color:on?K.hdrTitle:K.hdrMeta,maxWidth:"100%"}}>
                      <span style={{width:7,height:7,borderRadius:"50%",background:gp(v).c,flexShrink:0}}/>
                      <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{(VP[v]||{}).code||v.slice(0,3)}</span>
                    </span>
                  </button>
                );
              })}
              </div>
            </div>
          )}
        </div>
          );
        })()}

        {/* The picked day. Not shown for today while "Today's events" below
            lists the same functions - on a desktop. On a phone it opens as a
            bottom sheet over the page instead of a block under the calendar
            (that block pushed everything below it down a whole screen), so
            there it opens for today too. Same rows, same Edit/Delete. */}
        {sel&&(isMobile||!(sel===todayStr&&todayEvs.length>0))&&(()=>{
          const dp=String(sel).split("-");
          const dObj=new Date(+dp[0],(+dp[1])-1,+dp[2]);
          const WD=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
          const dayTitle=`${T2(WD[dObj.getDay()])}, ${dObj.getDate()} ${T2(MO_FULL[dObj.getMonth()])} ${dObj.getFullYear()}`;
          const dayInner=(<>
            {isMobile?(
              /* Phone sheet: date over its count, close on the right - the
                 three used to wrap and leave the close button on a line of
                 its own under a long date. */
              <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:12}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{...type.sectionHead,fontSize:21,lineHeight:1.15,color:K.hdrTitle}}>{dayTitle}</div>
                  <div style={{fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta,marginTop:3,fontVariantNumeric:"tabular-nums"}}>
                    {selEvs.length} {selEvs.length===1?T2("function"):T2("functions")}
                    {selEvs.length>0&&<> · {selEvs.reduce((t,e)=>t+(+e.pax||0),0).toLocaleString()} {T2("pax")}</>}
                  </div>
                </div>
                <button onClick={()=>setSel(null)} aria-label={T2("Close")} className="kh-calnav"
                  style={{flexShrink:0,width:38,height:38,borderRadius:999,background:"#FFFFFF",
                    border:`1px solid ${K.cardWarmLine}`,color:K.textMuted,cursor:"pointer",padding:0,
                    display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <Icon name="close" size={15} strokeWidth={2.3}/>
                </button>
              </div>
            ):(
            <div style={{display:"flex",alignItems:"baseline",gap:10,flexWrap:"wrap",marginBottom:12}}>
              <span style={{...type.sectionHead,fontSize:22,color:K.hdrTitle}}>
                {dayTitle}
              </span>
              <span style={{fontFamily:K.fontBody,fontSize:13,color:K.hdrMeta}}>
                {selEvs.length} {selEvs.length===1?T2("function"):T2("functions")}
              </span>
              <button onClick={()=>setSel(null)} aria-label={T2("Close")} className="kh-calnav"
                style={{marginLeft:"auto",width:28,height:28,borderRadius:999,background:"#FFFFFF",
                  border:`1px solid ${K.cardWarmLine}`,color:K.textFaint,cursor:"pointer",padding:0,
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                <Icon name="close" size={13} strokeWidth={2.4}/>
              </button>
            </div>
            )}
            {selEvs.length===0
              ? <div style={{padding:"14px 16px",borderRadius:14,border:`1px dashed ${K.cardWarmLine}`,
                  background:"rgba(251,250,245,.72)",textAlign:"center",
                  fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta}}>
                  {T2("Nothing booked on this day.")}
                </div>
              : isMobile ? (
                /* Phone: one list in one white card, rows split by hairlines,
                   ordered by time (display only). Time leads each row with the
                   venue code under it, so the day reads top-down like a
                   schedule; the name wraps in full; venue + pax under it; a
                   quiet delete at the end. Tap the row to edit - same
                   openEdit/setDeleteId as the desktop rows. */
                <div style={{background:"rgba(255,255,255,.74)",border:`1px solid ${K.cardWarmLine}`,borderRadius:16,overflow:"hidden"}}>
                  {(()=>{
                    // "19:00" and "7:30 PM" both occur, so order by minutes, not text.
                    const mins=t=>{const m=String(t||"").trim().match(/^(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/);
                      if(!m) return 9999; let h=+m[1]%24; const ap=(m[3]||"").toUpperCase();
                      if(ap==="PM"&&h<12) h+=12; if(ap==="AM"&&h===12) h=0; return h*60+(+m[2]);};
                    return [...selEvs].sort((a,b)=>mins(a.time)-mins(b.time));
                  })().map((ev,i)=>{
                    const vc=gp(ev.venue);
                    return(
                      <div key={ev.id} style={{display:"flex",alignItems:"center",gap:4,
                        borderTop:i?`1px solid ${K.lineSoft}`:"none"}}>
                        <button onClick={()=>openEdit(ev)} className="kh-fncard kh-rip" onPointerDown={ripple}
                          style={{flex:1,minWidth:0,display:"flex",alignItems:"center",gap:12,padding:"13px 4px 13px 14px",
                            background:"transparent",border:"none",cursor:"pointer",textAlign:"left",color:K.textBody}}>
                          <div style={{width:58,flexShrink:0,display:"flex",flexDirection:"column",alignItems:"flex-start",gap:5}}>
                            <span style={{fontFamily:K.fontBody,fontSize:14.5,fontWeight:700,color:K.hdrTitle,lineHeight:1,whiteSpace:"nowrap",
                              fontVariantNumeric:"tabular-nums"}}>{ev.time||"—"}</span>
                            <span style={{padding:"2px 7px",borderRadius:6,fontFamily:K.fontBody,fontSize:10,fontWeight:700,
                              letterSpacing:.4,background:vc.c+"1A",color:vc.c}}>{(VP[ev.venue]||{}).code||"EV"}</span>
                          </div>
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{display:"flex",alignItems:"center",gap:7,flexWrap:"wrap"}}>
                              <span style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.hdrTitle,lineHeight:1.3,
                                overflowWrap:"anywhere"}}>{ev.guest?niceName(ev.guest):T2("Function")}</span>
                              {ev.lms_source&&<span style={badgeStyle(K.hdrMeta,"#FFFFFF",K.cardWarmLine)}>LMS</span>}
                            </div>
                            <div style={{display:"flex",alignItems:"center",gap:6,marginTop:4,minWidth:0,
                              fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>
                              {/* ODC shares one generic venue value; its site is odc_location. */}
                              <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",minWidth:0}}>
                                {ev.venue==="Outdoor Catering (ODC)"?(ev.odc_location||T2("Location TBD")):(ev.venue||"—")}
                              </span>
                              <span style={{flexShrink:0}}>·</span>
                              <span style={{flexShrink:0,display:"inline-flex",alignItems:"center",gap:4,fontVariantNumeric:"tabular-nums"}}>
                                <Icon name="users" size={12} strokeWidth={1.9}/>{ev.pax} {T2("pax")}
                              </span>
                            </div>
                          </div>
                          <span style={{flexShrink:0,color:K.textFaint,display:"flex"}}><Icon name="chevronR" size={15} strokeWidth={2.1}/></span>
                        </button>
                        <button onClick={()=>setDeleteId(ev.id)} aria-label={T2("Delete")} className="kh-calnav"
                          style={{flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",width:40,height:40,
                            marginRight:6,borderRadius:12,background:"transparent",border:"none",
                            color:K.textFaint,cursor:"pointer"}}>
                          <Icon name="trash" size={16} strokeWidth={1.9}/>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )
              : <div style={{display:"flex",flexDirection:"column",gap:10}}>
                  {selEvs.map(ev=>{
                    const vc=gp(ev.venue);
                    return(
                      <div key={ev.id} style={{display:"flex",alignItems:"center",gap:4,width:"100%",
                        borderRadius:14,overflow:"hidden",
                        background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`}}>
                        <button onClick={()=>openEdit(ev)}
                          className="kh-fncard kh-rip" onPointerDown={ripple}
                          style={{display:"flex",alignItems:"center",gap:12,flex:1,minWidth:0,padding:"14px 10px 14px 0",
                            cursor:"pointer",textAlign:"left",overflow:"hidden",
                            background:"transparent",color:K.textBody,border:"none"}}>
                          <span style={{width:5,alignSelf:"stretch",background:vc.c,flexShrink:0}}/>
                          <div style={{minWidth:0,flex:1,paddingLeft:4}}>
                            <div style={{display:"flex",alignItems:"center",gap:7,minWidth:0}}>
                              <span style={{fontFamily:K.fontBody,fontSize:14,fontWeight:700,color:K.hdrTitle,
                                overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ev.guest?niceName(ev.guest):T2("Function")}</span>
                              {ev.lms_source&&<span style={{...badgeStyle(K.hdrMeta,"#FFFFFF",K.cardWarmLine),flexShrink:0}}>LMS</span>}
                            </div>
                            <div style={{display:"flex",gap:14,flexWrap:"wrap",marginTop:6,
                              fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>
                              <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="clock" size={13} strokeWidth={1.9}/>{ev.time||"—"}</span>
                              <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="users" size={13} strokeWidth={1.9}/>{ev.pax} {T2("pax")}</span>
                              <span style={{display:"inline-flex",alignItems:"center",gap:5}}><Icon name="building" size={13} strokeWidth={1.9}/>{ev.venue||"—"}</span>
                            </div>
                          </div>
                          <span style={{flexShrink:0,padding:"4px 10px",borderRadius:8,fontFamily:K.fontBody,
                            fontSize:10.5,fontWeight:700,letterSpacing:.4,background:vc.c+"1A",color:vc.c}}>{(VP[ev.venue]||{}).code||"EV"}</span>
                          <span style={{flexShrink:0,color:K.textFaint,display:"flex"}}><Icon name="chevronR" size={15} strokeWidth={2.1}/></span>
                        </button>
                        <button onClick={()=>setDeleteId(ev.id)} aria-label={T2("Delete")} className="kh-calnav"
                          style={{flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",width:38,height:38,
                            marginRight:10,borderRadius:999,background:"transparent",border:`1px solid ${K.cardWarmLine}`,
                            color:K.hdrMeta,cursor:"pointer"}}>
                          <Icon name="trash" size={15} strokeWidth={1.9}/>
                        </button>
                      </div>
                    );
                  })}
                </div>}
          </>);
          if(!isMobile) return(
          <div style={{padding:"16px 20px",borderRadius:20,backgroundColor:K.cardWarm,
            border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowCard}}>
            {dayInner}
          </div>
          );
          // Phone: bottom sheet. Rendered in place, not portalled, at z 990 -
          // under this screen's own Edit/Delete dialogs (z 1000, also in
          // place), so Edit opens on top of the sheet and closing it lands
          // back on the same day. Tap the scrim or the close button to shut.
          return(
          <div className="dash-daysheet" onClick={()=>setSel(null)}
            style={{position:"fixed",inset:0,zIndex:990,background:K.modalScrim,
              display:"flex",flexDirection:"column",justifyContent:"flex-end"}}>
            {/* Faint brand art, the same leaves and toque glyphs as the app's
                other dialogs (KitchenUI ModalWatermark), sized for a tall
                sheet. It sits on the non-scrolling outer panel so it stays put
                while the list scrolls; the rows card is translucent so the art
                shows faintly behind the rows. */}
            <div role="dialog" aria-modal="true" aria-label={dayTitle} onClick={e=>e.stopPropagation()}
              className="dash-daysheet-panel"
              style={{position:"relative",width:"100%",boxSizing:"border-box",maxHeight:"80vh",overflow:"hidden",
                display:"flex",flexDirection:"column",
                background:K.cardWarm,borderRadius:"22px 22px 0 0",boxShadow:"0 -10px 30px rgba(10,16,12,.18)"}}>
              {sheetArt()}
              <div style={{position:"relative",zIndex:1,flex:"1 1 auto",minHeight:0,overflowY:"auto",overscrollBehavior:"contain",
                padding:"8px 14px calc(16px + env(safe-area-inset-bottom, 0px))"}}>
              <div aria-hidden="true" style={{width:38,height:4,borderRadius:999,background:K.cardWarmLine,margin:"2px auto 12px"}}/>
              {dayInner}
              {/* Touch has no double-click, which is how a desktop adds a
                  function on a date - so the sheet offers the same action. */}
              {/* Sticks to the sheet's foot while a long day scrolls under it. */}
              <div style={{position:"sticky",bottom:"calc(-16px - env(safe-area-inset-bottom, 0px))",margin:"0 -14px",
                padding:"12px 14px calc(16px + env(safe-area-inset-bottom, 0px))",marginBottom:"calc(-16px - env(safe-area-inset-bottom, 0px))",
                background:`linear-gradient(to bottom, rgba(251,250,245,0), ${K.cardWarm} 14px)`}}>
                <button onClick={()=>openAdd(sel)} className="kh-rip" onPointerDown={ripple}
                  style={{width:"100%",minHeight:46,display:"flex",alignItems:"center",justifyContent:"center",gap:8,
                    borderRadius:14,background:K.brand,color:"#FFFFFF",border:"none",cursor:"pointer",
                    fontFamily:K.fontBody,fontSize:13.5,fontWeight:600,boxShadow:K.shadowCard}}>
                  <Icon name="plus" size={15} strokeWidth={2.3}/>{T2("Add function on this day")}
                </button>
              </div>
              </div>
            </div>
          </div>
          );
        })()}

      {/* ══ TODAY'S EVENTS ══ */}
      {todayEvs.length>0&&(
        <div style={{backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:20,
          boxShadow:K.shadowCard,padding:isMobile?"14px 14px":"18px 20px"}}>
          <div style={{display:"flex",alignItems:"baseline",gap:isMobile?"2px 10px":12,flexWrap:"wrap",marginBottom:isMobile?12:14}}>
            <span style={{...type.sectionHead,fontSize:isMobile?20:22,fontWeight:700,color:K.hdrTitle}}>{T2("Today's events")}</span>
            <span style={{fontFamily:K.fontBody,fontSize:13,fontWeight:600,color:K.hdrMetaStrong||K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>
              {todayEvs.length} {todayEvs.length===1?T2("function"):T2("functions")} · {todayEvs.reduce((s,e)=>s+(+e.pax||0),0).toLocaleString()} {T2("pax")}
            </span>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            {todayEvs.map(ev=>{
              const p=gp(ev.venue);
              const evMenu = kitchenTrackableDishes(ev);
              const evReady = evMenu.filter(name=>isKitchenDishReady(kt,ev.id,name)).length;
              const allReady = evMenu.length>0&&evReady>=evMenu.length;
              return(
                // Not a click target itself — Edit and Delete sit on the card.
                <div key={ev.id}
                  style={{position:"relative",backgroundColor:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,
                    borderRadius:16,overflow:"hidden",padding:isMobile?"12px 14px":"14px 20px",
                    display:"flex",alignItems:"center",gap:isMobile?12:20,flexWrap:"wrap"}}>
                  {/* Phone: date tile and name share the first line, the
                      readiness bar takes its own, then pax + Edit/Delete. */}
                  {evDateTile(ev.date,p)}
                  <div style={{minWidth:0,flex:isMobile?"1 1 calc(100% - 90px)":"1 1 220px"}}>
                    <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                      <span style={{fontFamily:K.fontBody,fontSize:16,fontWeight:700,color:K.hdrTitle,
                        overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{niceName(ev.guest)}</span>
                      <span style={badgeStyle(K.danger,K.dangerBg,K.dangerBorder)}>{T2("Today")}</span>
                    </div>
                    <div style={{display:"flex",alignItems:"center",gap:7,marginTop:4,
                      fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta,minWidth:0}}>
                      <span style={{width:7,height:7,borderRadius:"50%",background:p.c,flexShrink:0}}/>
                      <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                        {/* ODC events all share the same generic venue value
                            ("Outdoor Catering (ODC)") — the actual site name
                            lives in odc_location (the field ODCModule labels
                            "Location"), so show that too or this line reads
                            identically for every outdoor function. */}
                        {ev.venue}{ev.venue==="Outdoor Catering (ODC)"?" — "+(ev.odc_location||"Location TBD"):""} · {ev.time} · {describeEventMenu(ev)}
                      </span>
                    </div>
                    {(ev.lms_source||ev.external_caterer||ev.special)&&(
                      <div style={{display:"flex",gap:7,flexWrap:"wrap",alignItems:"center",marginTop:7}}>
                        {ev.lms_source&&<span style={badgeStyle(K.hdrMeta,"#FFFFFF",K.cardWarmLine)}>LMS</span>}
                        {ev.external_caterer&&<span style={badgeStyle(K.warn,K.warnBg,K.warnBorder)}>{ev.external_caterer_name||T2("External caterer")}</span>}
                        {ev.special&&<span style={{display:"inline-flex",alignItems:"center",gap:6,
                          fontFamily:K.fontBody,fontSize:12,color:K.danger}}>
                          <Icon name="alert" size={13} strokeWidth={2}/>{ev.special}</span>}
                      </div>
                    )}
                  </div>
                  {/* Readiness as a bar, not a chip. "12/40 ready" is the one
                      thing about a function being cooked right now that you
                      want to read across the room, and a proportion is a
                      length before it is a pair of numbers. */}
                  {evMenu.length>0&&(
                    <div style={isMobile?{flex:"1 1 100%",minWidth:0}:{flex:"0 1 200px",minWidth:150}}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",
                        marginBottom:6,fontFamily:K.fontBody,fontSize:12}}>
                        <span style={{color:K.hdrMeta}}>{T2("Dishes ready")}</span>
                        <span style={{fontWeight:700,fontVariantNumeric:"tabular-nums",
                          color:allReady?K.ok:K.hdrTitle}}>{evReady}/{evMenu.length}</span>
                      </div>
                      <div style={{height:8,background:K.lineSoft,borderRadius:999,overflow:"hidden"}}>
                        <div style={{height:"100%",borderRadius:999,
                          width:Math.round(evReady/evMenu.length*100)+"%",
                          background:allReady?K.ok:K.warn}}/>
                      </div>
                    </div>
                  )}
                  <div style={isMobile?{display:"flex",alignItems:"baseline",gap:5,marginRight:"auto",flexShrink:0}:{textAlign:"right",flexShrink:0}}>
                    <div style={{fontFamily:K.fontBody,fontSize:isMobile?21:24,fontWeight:700,color:K.hdrTitle,
                      lineHeight:1.1,letterSpacing:"-0.6px",fontVariantNumeric:"tabular-nums"}}>{ev.pax}</div>
                    <div style={{fontFamily:K.fontBody,fontSize:11.5,color:K.hdrMeta,marginTop:isMobile?0:1}}>{T2("pax")}</div>
                  </div>
                  {/* Inline, not behind a click. There are only ever a handful
                      of these and they are the ones being cooked, so hiding
                      Edit and Delete behind an expand cost a click for nothing. */}
                  <div style={{display:"flex",gap:9,flexShrink:0}}>
                    <button onClick={()=>openEdit(ev)} className="kh-rip" onPointerDown={ripple}
                      style={{display:"inline-flex",alignItems:"center",gap:7,padding:"10px 18px",borderRadius:999,
                        background:K.brand,color:"#FFFFFF",border:"none",fontFamily:K.fontBody,
                        fontSize:12.5,fontWeight:600,cursor:"pointer"}}>
                      <Icon name="settings" size={14} strokeWidth={1.9}/>{T2("Edit")}
                    </button>
                    <button onClick={()=>setDeleteId(ev.id)} aria-label={T2("Delete")} className="kh-calnav"
                      style={{display:"inline-flex",alignItems:"center",justifyContent:"center",padding:10,
                        borderRadius:999,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,
                        color:K.hdrMeta,cursor:"pointer"}}>
                      <Icon name="trash" size={15} strokeWidth={1.9}/>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      </div>

      {/* ── Right: event types, upcoming ── */}
      <div style={{flex:isMobile?"1 1 100%":"0 1 330px",minWidth:isMobile?0:300,display:"flex",flexDirection:"column",gap:18}}>

        {/* Event types — the venue key and the venue filter in one. Counts are
            for the month the calendar is showing; clicking a row filters the
            calendar and the upcoming list to that venue. */}
        {!isMobile&&(
        <div style={{backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:20,
          boxShadow:K.shadowCard,padding:"20px 22px"}}>
          <div style={{...type.sectionHead,fontSize:22,fontWeight:700,color:K.hdrTitle,marginBottom:8}}>{T2("Venues")}</div>
          <div style={{display:"flex",flexDirection:"column"}}>
            {VENUES.map(v=>{
              const on=venFil===v;
              const n=safeEvs.filter(e=>e.venue===v&&e.date.startsWith(`${calYr}-${pad(calMo+1)}`)).length;
              return(
                <button key={v} onClick={()=>setVenFil(on?"All":v)} title={v}
                  className={on?undefined:"kh-calnav"}
                  style={{display:"flex",alignItems:"center",gap:12,padding:"9px 8px",borderRadius:10,cursor:"pointer",
                    background:on?K.sageSel:"transparent",border:"none",
                    fontFamily:K.fontBody,fontSize:14,color:K.textBody,textAlign:"left"}}>
                  <span style={{width:9,height:9,borderRadius:"50%",background:gp(v).c,flexShrink:0}}/>
                  <span style={{fontWeight:on?700:500}}>{(VP[v]||{}).code||v.slice(0,3)}</span>
                  <span style={{marginLeft:"auto",fontWeight:n>0?600:400,color:n>0?K.hdrTitle:K.textFaint,fontVariantNumeric:"tabular-nums"}}>{n}</span>
                </button>
              );
            })}
          </div>
        </div>
        )}

        {/* Upcoming — as tall as its rows, pager right under the last one (it
            used to fill the column with the pager pinned to the foot, leaving a
            tall empty gap to scroll past on a short page). */}
        <div style={{flex:"0 1 auto",display:"flex",flexDirection:"column",backgroundColor:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,
          borderRadius:20,boxShadow:K.shadowCard,padding:"20px 22px"}}>
          <div style={{display:"flex",alignItems:"baseline",gap:10,marginBottom:6}}>
            <span style={{...type.sectionHead,fontSize:22,fontWeight:700,color:K.hdrTitle}}>{T2("Upcoming Events")}</span>
            <span style={{marginLeft:"auto",fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta,fontVariantNumeric:"tabular-nums"}}>
              {upcoming.length} {upcoming.length===1?T2("function"):T2("functions")}
            </span>
          </div>
          {upcomingShown.length===0&&(
            <div style={{padding:"14px 0",fontFamily:K.fontBody,fontSize:12.5,color:K.hdrMeta}}>{T2("Nothing to show")}</div>
          )}
          {upcomingShown.map((ev,i)=>{
            const p=gp(ev.venue);const dd=daysDiff(ev.date);
            const d=new Date(ev.date+"T00:00");
            // Display only - the stored values are untouched. LMS names arrive
            // as "SUSHIL KUMAR JI" or "mr. kirit singh"; a name that is all one
            // case is shown in Title Case (a mixed-case name is left as typed).
            // "19:00" reads as "7:00 PM", and "83d" as "in 83 days".
            const g=String(ev.guest||"");
            const guestShown=(g===g.toUpperCase()||g===g.toLowerCase())
              ? g.toLowerCase().replace(/(^|[\s/(.-])([a-z])/g,(m,a,b)=>a+b.toUpperCase()) : g;
            const tm=/^(\d{1,2}):(\d{2})$/.exec(String(ev.time||"").trim());
            const timeShown=tm?`${(+tm[1])%12||12}:${tm[2]} ${+tm[1]>=12?"PM":"AM"}`:ev.time;
            const daysShown=dd<=1?daysLabel(dd):`in ${dd} days`;
            const vCode=(VP[ev.venue]||{}).code;
            return(
              <div key={ev.id} style={{display:"flex",alignItems:"center",gap:2,width:"100%",
                borderTop:i>0?`1px solid ${K.lineSoft}`:"none"}}>
                <button onClick={()=>openEdit(ev)} title={T2("Edit function")} className="kh-calnav"
                  style={{display:"flex",alignItems:"center",gap:12,flex:1,minWidth:0,padding:"12px 2px",background:"transparent",
                    border:"none",cursor:"pointer",textAlign:"left"}}>
                  <div style={{width:46,height:50,borderRadius:12,background:"#F6EFDD",flexShrink:0,display:"flex",
                    flexDirection:"column",alignItems:"center",justifyContent:"center"}}>
                    <span style={{fontFamily:K.fontBody,fontSize:10,fontWeight:700,color:K.hdrMeta,textTransform:"uppercase",letterSpacing:.6}}>{d.toLocaleString("en",{month:"short"})}</span>
                    {/* Body font, lining figures: the display serif's old-style
                        numerals dropped a "9" below the "18" beside it. */}
                    <span style={{fontFamily:K.fontBody,fontSize:19,fontWeight:700,color:K.hdrTitle,lineHeight:1.1,marginTop:1,fontVariantNumeric:"lining-nums tabular-nums"}}>{d.getDate()}</span>
                  </div>
                  {/* The full name always shows (it wraps, never cuts off), and the
                      venue dot sits on the menu line so both lines start at the
                      same edge. Time and days-away right-aligned beside them. */}
                  <div style={{minWidth:0,flex:1}} title={ev.guest}>
                    <div style={{fontFamily:K.fontBody,fontSize:14,fontWeight:500,color:K.hdrTitle,lineHeight:1.35,
                      overflowWrap:"anywhere"}}>{guestShown}</div>
                    <div style={{display:"flex",alignItems:"center",gap:6,marginTop:4,minWidth:0,
                      fontFamily:K.fontBody,fontSize:12,color:K.hdrMeta}}>
                      <span style={{width:7,height:7,borderRadius:"50%",background:p.c,flexShrink:0}}/>
                      {vCode&&<span style={{fontWeight:500,color:K.textBody,flexShrink:0}}>{vCode}</span>}
                      {vCode&&<span aria-hidden="true" style={{flexShrink:0}}>·</span>}
                      <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{describeEventMenu(ev)}</span>
                    </div>
                  </div>
                  <div style={{textAlign:"right",flexShrink:0,fontFamily:K.fontBody,alignSelf:"stretch",
                    display:"flex",flexDirection:"column",justifyContent:"center"}}>
                    <div style={{fontSize:13,fontWeight:500,color:K.hdrTitle,lineHeight:1.3,whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums"}}>{timeShown}</div>
                    <div style={{fontSize:11.5,marginTop:3,whiteSpace:"nowrap",fontWeight:dd<=1?600:400,color:dd<=1?K.warn:K.hdrMeta}}>{daysShown}</div>
                  </div>
                </button>
                <button onClick={()=>setDeleteId(ev.id)} aria-label={T2("Delete")} className="kh-calnav"
                  style={{flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",width:32,height:32,
                    borderRadius:999,background:"transparent",border:"none",color:K.textFaint,cursor:"pointer"}}>
                  <Icon name="trash" size={14} strokeWidth={1.9}/>
                </button>
              </div>
            );
          })}
          <div style={{marginTop:14,paddingTop:14,borderTop:`1px solid ${K.lineSoft}`,display:"flex"}}>
            <Pager page={upPageNow} pages={upPages} onPage={setUpPage}
              from={upFrom} shown={upcomingShown.length} total={upcoming.length} T2={T2}/>
          </div>
        </div>
      </div>
      </div>

      {/* Sync result. Kept short on purpose — the counts are the whole message,
          and KToast clears itself (4.5s, 7s for a failure so it can be read). */}
      <KToast
        open={!!lmsResult}
        toneName={lmsResult&&lmsResult.status==='success'?"ok":"danger"}
        title={lmsResult&&lmsResult.status==='success'
          ? `${T2("Synced")} ${(lmsResult.events_upserted||0).toLocaleString()} ${T2("events")}`
          : T2("Sync failed")}
        body={lmsResult&&lmsResult.status==='success'
          ? `${lmsResult.venue_rows||0} ${T2("venue")} · ${lmsResult.catering_rows||0} ${T2("catering")}`
          : (lmsResult&&lmsResult.message)||T2("Unknown error")}
        onClose={()=>setLmsResult(null)}
      />
      {showLmsReview && <LmsReviewPanel lang={lang} currentUser={currentUser} onClose={()=>setShowLmsReview(false)} />}
    </div>
  );
}

export { Dashboard };

