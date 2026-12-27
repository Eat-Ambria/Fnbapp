// Ambria FnB — Transport & Dispatch
import React, { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { C, VEHICLES, COLD_ITEMS, AMBRIA_VENUES } from '../data/constants.js';
import { T } from '../data/translations.js';
import { TODAY, TOMORROW, DAY_AFTER, safeArr, safePct, calcDispatch, localDateStr } from '../utils/helpers.js';
import { Card, Btn, Chip } from './SharedUI.jsx';
import { dbLoad, dbUpsert, dbDelete, dbSubscribe } from '../lib/db.js';
import { getCatIdForDish, RECIPE_DB } from '../data/recipeData.js';
import { isExcludedFromKitchenTracking } from '../lib/kitchenDishKey.js';
import { pinnedDeptForDish } from '../data/salesConfig.js';
import { describeEventMenu } from '../data/menuPackages.js';
import { logActivity } from './ActivityLog.jsx';
import { K, type } from '../utils/theme.js';
import { Icon } from './Icons.jsx';
import { KModal } from './KitchenUI.jsx';
import { getScreenAccess } from '../data/permissions.js';

// A plain controlled <input> shows whatever `value` the parent passes on
// every render — fine normally, but once a realtime echo (another device's
// save, or even this tab's own save arriving back out of order) can push a
// new `value` at any moment, an echo landing while this exact field is
// focused used to stomp whatever was mid-keystroke. Holding a local draft
// and only re-syncing from `value` while the field is NOT focused keeps an
// active edit safe from a remote update, without ever blocking the remote
// value once the user moves on to something else. Debouncing the commit
// (rather than firing an upsert on every keystroke) also means far fewer
// echoes are in flight to begin with.
function DraftInput({ value, onCommit, ...rest }) {
  const [draft, setDraft] = useState(value || "");
  const focusedRef = useRef(false);
  const timerRef = useRef(null);
  useEffect(() => { if (!focusedRef.current) setDraft(value || ""); }, [value]);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
  return (
    <input
      {...rest}
      value={draft}
      onFocus={() => { focusedRef.current = true; }}
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => { timerRef.current = null; onCommit(v); }, 400);
      }}
      onBlur={() => {
        focusedRef.current = false;
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; onCommit(draft); }
      }}
    />
  );
}

// Phone layout (<=640px) for this screen. Layout only: every tile, button
// and field is the same element as on a laptop; these rules only resize and
// reflow them. Inline styles win over classes, hence !important.
var TD_PHONE_CSS = '@media (max-width:640px){' +
  // Today's Plan / Fleet: one tray, two equal halves (same tray as Menu's tabs).
  // Same tray as Menu's tabs (.mp-tabs): 3px inset, 38px tabs, dark active.
  '.td-tabs{display:grid !important;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:3px !important;padding:3px !important;margin-bottom:12px !important;' +
    'border:1px solid ' + K.cardWarmLine + ' !important;border-radius:16px;background:rgba(251,250,245,.9);box-shadow:' + K.shadowCard + '}' +
  '.td-tabs > button{justify-content:center;gap:6px !important;padding:5px 8px !important;min-height:38px;font-size:12.5px !important;border:none !important;border-radius:12px !important;box-shadow:none !important}' +
  '.td-tabs > button.is-on{background:' + K.tabActiveBg + ' !important;color:' + K.tabActiveText + ' !important}' +
  '.td-tabs > button:not(.is-on){background:transparent !important}' +
  '.td-tabs > button svg{width:15px;height:15px}' +
  // KPI tiles: 3 across (fleet / all events / today), then 2 (today's dishes / vehicles).
  '.td-kpis{grid-template-columns:repeat(6,minmax(0,1fr)) !important;gap:8px !important;margin-bottom:14px !important}' +
  '.td-kpis > div{grid-column:span 2;flex-direction:column;align-items:flex-start !important;gap:8px !important;padding:11px 11px 10px !important;border-radius:15px !important}' +
  '.td-kpis > div:nth-child(n+4){grid-column:span 3;flex-direction:row;align-items:center !important;gap:10px !important}' +
  '.td-kpis > div > span:first-child{width:30px !important;height:30px !important;border-radius:9px !important}' +
  '.td-kpis > div > span:first-child svg{width:16px;height:16px}' +
  '.td-kpis > div > div > div:first-child{font-size:20px !important}' +
  '.td-kpis > div > div > div:nth-child(2){font-size:11.5px !important;line-height:1.3;margin-top:1px !important}' +
  // Event summary: date tile beside the name + venue, everything else full width under them.
  '.td-evsum{display:grid !important;grid-template-columns:58px minmax(0,1fr);column-gap:12px !important;row-gap:4px !important;align-items:center !important;padding:14px !important;border-radius:18px !important}' +
  '.td-evsum > div:first-child{grid-row:span 2;width:58px !important;border-radius:11px !important;align-self:start}' +
  '.td-evsum > div:first-child > div:nth-child(1){font-size:10px !important;padding:3px 0 !important;letter-spacing:.8px !important}' +
  '.td-evsum > div:first-child > div:nth-child(2){font-size:22px !important;padding-top:2px !important}' +
  '.td-evsum > div:first-child > div:nth-child(3){font-size:8.5px !important;padding-bottom:5px !important;letter-spacing:.3px !important}' +
  '.td-evinfo{display:contents}' +
  '.td-evname{align-self:end;gap:8px !important}' +
  '.td-evname > span:first-child{font-size:20px !important;line-height:1.15 !important}' +
  '.td-evvenue{align-self:start;margin-top:0 !important;font-size:13px !important;gap:6px !important;min-width:0}' +
  '.td-evvenue svg{width:14px;height:14px;flex-shrink:0}' +
  '.td-evmeta{grid-column:1 / -1;margin-top:8px !important;gap:8px 12px !important;font-size:13px !important;padding:10px 0 0;border-top:1px solid ' + K.cardWarmLine + '}' +
  '.td-evmeta svg{width:15px;height:15px}' +
  '.td-evstats{grid-column:1 / -1;margin-top:8px;padding:10px 0 0 !important;border-left:none !important;border-top:1px solid ' + K.cardWarmLine + ';gap:14px !important;min-height:0 !important;flex-wrap:nowrap !important}' +
  '.td-evstats > div:first-child{min-width:0 !important}' +
  '.td-evstats svg{width:18px;height:18px}' +
  '.td-evveh{padding-left:14px !important;flex-shrink:0}' +
  // Dispatch Plan / Ready for Transport cards.
  '.td-card{padding:14px !important;border-radius:18px !important}' +
  '.td-cardhd{gap:10px;margin-bottom:12px !important}' +
  '.td-cardhd > span:first-child{gap:9px !important;font-size:11.5px !important;letter-spacing:1px !important}' +
  '.td-cardhd > span:first-child svg{width:17px;height:17px}' +
  '.td-addveh{padding:9px 14px !important;font-size:13px !important;gap:6px !important;flex-shrink:0}' +
  '.td-asgn{padding:12px !important}' +
  '.td-asgnhd{gap:8px !important}' +
  '.td-asgnno{width:26px !important;height:26px !important;font-size:12.5px !important}' +
  '.td-asgntruck{display:none !important}' +
  '.td-asgnst{padding:4px 9px !important;font-size:11.5px !important}' +
  '.td-asgnact{gap:6px !important}' +
  '.td-asgnact > button{font-size:13px !important;padding-left:6px !important;padding-right:6px !important}' +
  // Ready for Transport: station tiles two per row.
  '.td-stchips{grid-template-columns:repeat(2,minmax(0,1fr)) !important;gap:6px !important}' +
  '.td-sttile{padding:8px 9px !important;column-gap:8px !important;grid-template-columns:28px minmax(0,1fr) !important}' +
  '.td-sttile > span:first-child{width:28px !important;height:28px !important;font-size:14px !important;border-radius:8px !important}' +
  '.td-sttile > span:nth-child(2) > span:first-child{font-size:12px !important}' +
  '.td-readynote{padding:10px 12px !important;font-size:12px !important}' +
  '.td-sthead{flex-wrap:wrap;row-gap:8px !important}' +
  '.td-sthead > div:first-child{flex:1 1 auto;min-width:0}' +
  '.td-sthead > div:first-child > span:nth-child(2){white-space:nowrap}' +
  '.td-sthead > select{margin-left:0 !important;max-width:none !important;flex:1 1 100%;padding:8px 12px !important;font-size:13px !important}' +
  // Add / Edit Vehicle: 16px fields so iOS does not zoom into them.
  '.td-vehform input,.td-vehform select{font-size:16px !important}' +
  // Fleet on a phone: two cards per row. Each card stacks: icon + status
  // pill, plate, type, a 2-line note, the route inset, then Edit / Delete
  // as two equal icon buttons pinned to the bottom (margin-top:auto) so
  // both cards in a row line their buttons up.
  '.td-fleethd{gap:8px !important;margin-bottom:12px !important}' +
  '.td-fleetadd{padding:9px 14px !important;font-size:13px !important;min-height:38px}' +
  '.td-fleetgrid{grid-template-columns:repeat(2,minmax(0,1fr)) !important;gap:10px !important}' +
  '.td-vcard{padding:10px !important;gap:8px !important;border-radius:16px !important;min-width:0}' +
  '.td-vtop{display:grid !important;grid-template-columns:auto minmax(0,1fr);grid-template-areas:"tile stat" "name name" "type type" "note note";align-items:center;gap:0 !important;row-gap:3px !important}' +
  '.td-vtop > div,.td-vnamerow{display:contents !important}' +
  '.td-vtile{grid-area:tile;width:34px !important;height:34px !important;border-radius:10px !important;font-size:17px !important;margin-bottom:4px}' +
  '.td-vstat{grid-area:stat;justify-self:end;padding:2px 7px !important;font-size:10.5px !important;gap:4px !important;max-width:100%}' +
  '.td-vname{grid-area:name;font-size:14px !important;letter-spacing:.1px !important}' +
  '.td-vtype{grid-area:type;margin-top:0 !important}' +
  '.td-vnote{grid-area:note;font-size:11.5px !important;margin-top:1px !important;line-height:1.35 !important;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}' +
  '.td-vroute{padding:7px 8px !important;gap:4px !important;font-size:11.5px !important;border-radius:10px !important}' +
  '.td-vroute > div{gap:6px !important}' +
  '.td-vdest{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}' +
  // Actions: a hairline above, then a full-width labelled Edit and a square
  // neutral Delete (red only on press) -- calmer than two equal slabs.
  '.td-vact{margin-top:auto !important;gap:6px !important;padding-top:8px;border-top:1px solid ' + K.cardWarmLine + '}' +
  '.td-vact > button{height:40px;padding:0 !important;justify-content:center;border-radius:10px !important}' +
  '.td-vact > .td-vedit{flex:1 1 auto;gap:6px !important;font-size:13px !important}' +
  '.td-vact > .td-del{flex:0 0 40px;width:40px}' +
  '.td-vact > button:active{transform:scale(.97)}' +
  '.td-vact > .td-del:active{background:' + K.danger + ' !important;border-color:' + K.danger + ' !important;color:#FFFFFF !important}' +
  '}';

// Hover / press feedback for Transport. Only on devices that really hover,
// so a phone tap never leaves a card stuck in its lifted state.
var TD_HOVER_CSS =
  '.td-kpi,.td-vcard{transition:transform .18s cubic-bezier(.2,.7,.3,1),box-shadow .18s ease,border-color .18s ease}' +
  '.td-vtile{transition:transform .2s cubic-bezier(.2,.7,.3,1)}' +
  '.td-del,.td-press,.td-dish,.td-stcol{transition:background-color .15s ease,color .15s ease,border-color .15s ease,box-shadow .15s ease,transform .15s ease,filter .15s ease}' +
  '.td-press:active,.td-dish:active{transform:scale(.97)}' +
  '.td-card select,.td-vehform select,.td-vehform input{transition:border-color .15s ease,box-shadow .15s ease}' +
  '.td-vehform input:focus,.td-vehform select:focus,.td-card select:focus{border-color:' + K.brand + ' !important;box-shadow:0 0 0 3px ' + K.brandBg + '}' +
  '.td-fpill{transition:background-color .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease,transform .15s ease}' +
  '.td-fpill:active{transform:scale(.96)}' +
  '.td-vpick{transition:border-color .15s ease,box-shadow .15s ease}.td-vopt{transition:background-color .12s ease}' +
  '.td-vpick:focus-visible{outline:none;border-color:' + K.brand + ' !important;box-shadow:0 0 0 3px ' + K.brandBg + ' !important}' +
  '.td-fpill:focus-visible,.td-del:focus-visible,.td-press:focus-visible,.td-fleetadd:focus-visible{outline:2px solid ' + K.brand + ';outline-offset:2px}' +
  '@media (hover:hover){' +
    '.td-kpi:hover,.td-vcard:hover{transform:translateY(-2px);box-shadow:0 8px 22px rgba(17,28,51,.10) !important;border-color:' + K.brandBorder + ' !important}' +
    '.td-vcard:hover .td-vtile{transform:scale(1.06)}' +
    '.td-fpill[aria-pressed="false"]:hover{box-shadow:0 2px 8px rgba(17,28,51,.12);filter:brightness(.97)}' +
    '.td-del:hover{background:' + K.danger + ' !important;border-color:' + K.danger + ' !important;color:#FFFFFF !important}' +
    '.td-dish:hover{box-shadow:0 3px 10px rgba(17,28,51,.12);filter:brightness(.97)}' +
    '.td-stcol:hover{box-shadow:0 3px 10px rgba(17,28,51,.08);filter:brightness(.98)}' +
    '.td-press:hover{filter:brightness(.94);box-shadow:0 3px 10px rgba(17,28,51,.12)}' +
    '.td-vpick:not(:disabled):hover{border-color:' + K.brandBorder + ' !important}' +
    '.td-card select:hover,.td-vehform select:hover,.td-vehform input:hover{border-color:' + K.brandBorder + ' !important}' +
  '}' +
  '@media (prefers-reduced-motion:reduce){' +
    '.td-kpi,.td-vcard,.td-vtile,.td-del,.td-press,.td-dish,.td-stcol,.td-fpill{transition:none !important}' +
    '.td-kpi:hover,.td-vcard:hover,.td-vcard:hover .td-vtile,.td-press:active,.td-dish:active,.td-fpill:active{transform:none !important}' +
  '}';

// Fleet tab: tone per vehicle status (the strings getVehicleLocation returns)
// and per vehicle type. Display only.
function vehStatusTone(st) {
  if (st === "En Route") return { fg: "#1B5EAB", bg: "#EAF1FB", bd: "#C9DBF3", dot: "#1B5EAB" };
  if (st === "At Venue" || st === "Completed") return { fg: K.ok, bg: K.okBg, bd: K.okBorder, dot: K.ok };
  if (st === "Loaded" || st === "Planning") return { fg: K.warn, bg: K.warnBg, bd: K.warnBorder, dot: K.warn };
  return { fg: K.hdrMeta, bg: "#F1EFE9", bd: K.cardWarmLine, dot: "#A3A39A" };
}
var VEH_TYPE = {
  dry:   { label: "Dry goods",      icon: "box",       fg: K.brandText, bg: K.brandBg, bd: K.brandBorder },
  cold:  { label: "Refrigerated",   icon: "snowflake", fg: "#0369A1",   bg: K.infoBg,  bd: K.infoBorder },
  quick: { label: "Quick delivery", icon: "clock",     fg: K.warn,      bg: K.warnBg,  bd: K.warnBorder },
};

// Dispatch Plan: which truck fills a slot. Replaces the browser's native
// <select> (its open list is a plain OS menu that cannot be styled) with a
// trigger + portalled list: type tile, name, type label, and the same two
// notes the old option text carried ("in slot N" = disabled, "also on X
// today" = allowed but confirmed by the caller). Display only: picking a row
// calls onPick(id) exactly where the select's onChange used to act.
// options: [{ id, name, icon, type, slot, alsoOn }]
function VehiclePicker({ value, options, locked, lockedTitle, onPick, T2 }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [hi, setHi] = useState(-1);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const listRef = useRef(null);
  const cur = options.find(o => o.id === value);
  const curTy = VEH_TYPE[(cur && cur.type)] || VEH_TYPE.dry;
  const pickable = i => i >= 0 && i < options.length && !options[i].slot;
  const coarse = typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

  function openList() {
    if (locked) return;
    setHi(Math.max(0, options.findIndex(o => o.id === value)));
    setOpen(true);
  }
  function close(refocus) { setOpen(false); if (refocus && btnRef.current) btnRef.current.focus(); }
  function choose(o) {
    if (!o || o.slot) return;
    close(true);
    if (o.id !== value) onPick(o.id);
  }
  function step(dir) {
    setHi(h => { let i = h; for (let n = 0; n < options.length; n++) { i += dir; if (i < 0 || i >= options.length) return h; if (pickable(i)) return i; } return h; });
  }

  useEffect(() => {
    if (!open) return undefined;
    function place() {
      if (!btnRef.current) return;
      const r = btnRef.current.getBoundingClientRect();
      const w = Math.min(Math.max(r.width, 280), 360, window.innerWidth - 16);
      const estH = Math.min(options.length * 50 + 64, 420);
      const below = window.innerHeight - r.bottom > estH || r.top < estH;
      const next = below ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 };
      next.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      next.width = w;
      next.maxHeight = Math.max(200, (below ? window.innerHeight - r.bottom : r.top) - 18);
      setPos(next);
    }
    place();
    function onDocDown(e) {
      if (btnRef.current && btnRef.current.contains(e.target)) return;
      if (popRef.current && popRef.current.contains(e.target)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("touchstart", onDocDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("touchstart", onDocDown);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, options.length]);
  useEffect(() => { if (open && pos && listRef.current) listRef.current.focus(); }, [open, pos]);
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector('[data-i="' + hi + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(options[hi]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Tab') setOpen(false);
  }
  const freeCount = options.filter(o => !o.slot && !o.alsoOn && o.id !== value).length;

  return (
    <div className="td-vpickwrap" style={{flex:"1 1 100%",order:9,minWidth:0}}>
      <button ref={btnRef} type="button" className="td-vpick" aria-haspopup="listbox" aria-expanded={open}
        aria-label={T2("Vehicle")+': '+(cur?cur.name:value)} disabled={locked} title={locked?lockedTitle:undefined}
        onClick={() => { if (open) close(false); else openList(); }}
        onKeyDown={e => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); openList(); } }}
        style={{width:"100%",display:"flex",alignItems:"center",gap:9,padding:"5px 10px 5px 5px",minHeight:42,boxSizing:"border-box",borderRadius:11,
          border:`1px solid ${open?K.brand:K.cardWarmLine}`,background:"#FFFFFF",boxShadow:open?`0 0 0 3px ${K.brandBg}`:"none",
          cursor:locked?"not-allowed":"pointer",opacity:locked?0.75:1,fontFamily:K.fontBody,textAlign:"left"}}>
        <span aria-hidden="true" style={{width:30,height:30,borderRadius:8,flexShrink:0,background:curTy.bg,border:`1px solid ${curTy.bd}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,lineHeight:1}}>{(cur&&cur.icon)||"🚛"}</span>
        <span style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",lineHeight:1.15}}>
          <span style={{fontSize:14,fontWeight:700,color:K.hdrTitle,letterSpacing:.3,fontVariantNumeric:"tabular-nums",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{cur?cur.name:value}</span>
          <span style={{fontSize:11,fontWeight:600,color:curTy.fg,marginTop:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{T2(curTy.label)}</span>
        </span>
        <span aria-hidden="true" style={{display:"flex",flexShrink:0,color:locked?K.textFaint:K.hdrMeta,transform:open?"rotate(180deg)":"none",transition:"transform .15s"}}>
          <Icon name={locked?"lock":"chevronD"} size={14} strokeWidth={2}/>
        </span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} onKeyDown={onKey} className="td-vpop"
          style={{position:"fixed",zIndex:9500,top:pos.top,bottom:pos.bottom,left:pos.left,width:pos.width,maxHeight:pos.maxHeight,display:"flex",flexDirection:"column",
            background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,borderRadius:14,boxShadow:K.shadowLift,boxSizing:"border-box",fontFamily:K.fontBody,overflow:"hidden"}}>
          <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",gap:8,padding:"11px 14px 9px",borderBottom:`1px solid ${K.cardWarmLine}`}}>
            <span style={{fontSize:11,fontWeight:700,letterSpacing:1,textTransform:"uppercase",color:K.hdrMeta}}>{T2("Choose vehicle")}</span>
            <span style={{fontSize:11.5,fontWeight:600,color:K.ok}}>{freeCount} {T2("free")}</span>
          </div>
          <div ref={listRef} role="listbox" tabIndex={-1} aria-label={T2("Choose vehicle")}
            style={{overflowY:"auto",outline:"none",overscrollBehavior:"contain",padding:6}}>
            {options.map((o,i) => {
              const sel = o.id === value;
              const ty = VEH_TYPE[o.type] || VEH_TYPE.dry;
              const isHi = i === hi && !o.slot;
              return (
                <div key={o.id} role="option" aria-selected={sel} aria-disabled={!!o.slot} data-i={i} className="td-vopt"
                  onMouseEnter={() => { if (!o.slot) setHi(i); }}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => choose(o)}
                  title={o.slot ? T2("Already in slot")+' '+o.slot : undefined}
                  style={{display:"flex",alignItems:"center",gap:10,minHeight:coarse?52:46,boxSizing:"border-box",padding:"6px 8px",borderRadius:10,
                    cursor:o.slot?"not-allowed":"pointer",opacity:o.slot?0.55:1,
                    background:sel?K.brandBg:(isHi?"#F6F4EE":"transparent"),boxShadow:sel?`inset 0 0 0 1px ${K.brandBorder}`:"none"}}>
                  <span aria-hidden="true" style={{width:32,height:32,borderRadius:9,flexShrink:0,background:ty.bg,border:`1px solid ${ty.bd}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,lineHeight:1,filter:o.slot?"grayscale(1)":"none"}}>{o.icon||"🚛"}</span>
                  <span style={{flex:1,minWidth:0,display:"flex",flexDirection:"column",lineHeight:1.2}}>
                    <span style={{fontSize:14,fontWeight:sel?800:700,color:sel?K.brandText:K.hdrTitle,letterSpacing:.3,fontVariantNumeric:"tabular-nums",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{o.name}</span>
                    {o.alsoOn
                      ? <span style={{display:"flex",alignItems:"center",gap:4,fontSize:11.5,fontWeight:600,color:K.warn,marginTop:2,minWidth:0}}>
                          <Icon name="alert" size={11} strokeWidth={2.2}/><span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{T2("also on")} {o.alsoOn} {T2("today")}</span>
                        </span>
                      : <span style={{fontSize:11.5,fontWeight:500,color:K.hdrMeta,marginTop:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{T2(ty.label)}</span>}
                  </span>
                  {o.slot
                    ? <span style={{display:"inline-flex",alignItems:"center",gap:4,flexShrink:0,padding:"3px 8px",borderRadius:999,background:"#F1EFE9",border:`1px solid ${K.cardWarmLine}`,fontSize:11,fontWeight:700,color:K.hdrMeta}}><Icon name="lock" size={10} strokeWidth={2.2}/>{T2("in slot")} {o.slot}</span>
                    : sel
                      ? <span style={{display:"flex",flexShrink:0,color:K.brand}}><Icon name="tick" size={17} strokeWidth={2.4}/></span>
                      : o.alsoOn
                        ? <span style={{flexShrink:0,padding:"3px 8px",borderRadius:999,background:K.warnBg,border:`1px solid ${K.warnBorder}`,fontSize:11,fontWeight:700,color:K.warn}}>{T2("Busy")}</span>
                        : <span style={{flexShrink:0,padding:"3px 8px",borderRadius:999,background:K.okBg,border:`1px solid ${K.okBorder}`,fontSize:11,fontWeight:700,color:K.ok}}>{T2("Free")}</span>}
                </div>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

function TransportDispatch({events, kitchenTracking={}, setKitchenTracking=null, lang="en", currentUser=null, transportQueue=[], setTransportQueue}) {
  const T2 = s => T(s, lang||"en");
  // Only work with events in a rolling window (today - 2d to future). Past events don't need dispatch state — they froze the mount when the queue included all 179+ historical events.
  const DISPATCH_CUTOFF = localDateStr(new Date(Date.now() - 2*864e5));
  const allEventsRaw = Array.isArray(events) ? events : [];
  const safeEvs = allEventsRaw.filter(e => e && e.date && e.date >= DISPATCH_CUTOFF);
  const kt = kitchenTracking && typeof kitchenTracking === "object" ? kitchenTracking : {};
  const VCOL = {dry:"#C07010", cold:"#185FA5", quick:"#2B8A50"};

  // Outsourced (vendor-supplied) dishes never enter the kitchen's own cook
  // list (KitchenHub.jsx/EventDayTab.jsx already exclude them via their own
  // menuArr()), so they should never count toward a vehicle's manifest,
  // loading checklist, or this event's "dishes ready" totals either.
  function menuArr(ev) {
    // A third-party caterer on-site means this kitchen cooked none of this
    // event's menu — nothing of ours exists to load onto a vehicle for it,
    // same reasoning as an outsourced dish below, just at the whole-event level.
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
    // Ice cream / tea / coffee belong to Beverages, even on an event whose menu
    // mirror has not been re-derived yet — same filter KitchenHub.jsx/
    // EventDayTab.jsx already apply; this copy was missing it, so a vehicle
    // manifest could list a Beverages item as kitchen's to load.
    arr = arr.filter(n => !pinnedDeptForDish(n));
    return arr;
  }

  // VEHICLES (data/constants.js) is a ONE-TIME snapshot taken at app boot via
  // hydrateConstants — it never updates again. Seeding fleetList from it and
  // never reloading meant adding/editing/deleting a vehicle here wrote to
  // the `vehicles` table correctly, but the very next navigation away and
  // back (which remounts this component, re-running this useState
  // initializer) silently reverted fleetList back to that stale boot
  // snapshot — an edit looked saved, then undid itself; a deleted vehicle
  // came back; another tablet never saw any of it. Loading + subscribing
  // here directly (the same dbLoad/dbSubscribe pattern dispatchRows below
  // uses) keeps it live, the same way every other table-backed list in this
  // app works. Declared before autoVehicles/dispatches below, which both
  // read it.
  const [fleetList,   setFleetList]   = useState(VEHICLES.map(v=>({...v})));
  useEffect(function(){
    let cancelled = false;
    dbLoad('vehicles', VEHICLES).then(function(rows){
      if(!cancelled && Array.isArray(rows) && rows.length>0) setFleetList(rows.filter(function(r){return r.is_active!==false;}));
    });
    const unsub = dbSubscribe('vehicles', function(payload){
      if(payload.eventType==='DELETE'){
        setFleetList(p=>p.filter(v=>v.id!==payload.old.id));
      } else if(payload.new.is_active===false){
        setFleetList(p=>p.filter(v=>v.id!==payload.new.id));
      } else {
        setFleetList(p=>{
          const idx = p.findIndex(v=>v.id===payload.new.id);
          if(idx<0) return [...p, payload.new];
          const copy=[...p]; copy[idx]=payload.new; return copy;
        });
      }
    });
    return function(){ cancelled=true; unsub(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  function autoVehicles(ev){
    const menu=menuArr(ev);
    const hasCold=menu.some(d=>COLD_ITEMS.some(ci=>d.toLowerCase().includes(ci.toLowerCase())));
    const pax=+ev.pax||0;
    const vids=[];
    vids.push("DL1LAJ1250");
    if(hasCold) vids.push("DL1LAN2125");
    if(pax>400) vids.push("DL1LAN1814");
    // A plate that's been removed from the fleet (Fleet tab delete) must
    // stop being auto-assigned to every event — it used to keep showing up
    // here, and removeAsgn'd deletion of its dispatch row (see removeAsgn's
    // own comment) made it reappear as a fresh "Planning" slot on the very
    // next render even while it was still in the fleet, let alone after it
    // had been deleted entirely.
    return vids.filter(vid=>fleetList.some(v=>v.id===vid));
  }

  // Dispatch status (Planning→Loaded→Dispatched→At Venue→Unloaded, driver,
  // departure time) used to live in plain component state only — never
  // written to Supabase. A refresh, or a second tablet opening Transport &
  // Dispatch, silently regenerated every assignment back to "Planning", so
  // two people could genuinely disagree about whether a truck had left.
  // `dispatchRows` is the persisted, flat source of truth (one row per
  // event+vehicle); `dispatches` below derives the per-event shape the
  // rest of this file already expects, overlaying auto-assigned vehicles
  // with whatever's actually been saved.
  const rowKey = (evId, vehicleId) => evId + "::" + vehicleId;
  function rowToAsgn(r) {
    return { vehicleId: r.vehicle_id, driver: r.driver || "", dispatchTime: r.dispatch_time || "", status: r.status || "Planning",
      dispatchedAt: r.dispatched_at || undefined, arrivedAt: r.arrived_at || undefined, unloadedAt: r.unloaded_at || undefined };
  }
  const [dispatchRows, setDispatchRows] = useState([]);
  // One in-app dialog for the whole screen (replaces the browser's native
  // alert()/confirm() popups). `dlg` holds the KModal props; null = closed.
  // A plain message has no onConfirm, so KModal shows a single OK button.
  const [dlg, setDlg] = useState(null);
  function tellUser(title, body, toneName){
    setDlg({ tone: toneName||'danger', icon: toneName==='warn'?'lock':'alert', title, body });
  }
  // Per-row write queue: without this, firing several patchAsgn calls for the
  // SAME row close together (the debounced driver-name commit landing right
  // after a status change, say) could have their writes actually reach
  // Supabase out of order, so the realtime echo that comes back last isn't
  // necessarily the one holding the most recent edit. Chaining each row's
  // writes through its own promise keeps them committing — and therefore
  // echoing back — in the order they were made.
  const dispatchWriteChainRef = useRef({});
  useEffect(function(){
    let cancelled = false;
    dbLoad('transport_dispatch_assignments', []).then(function(rows){ if(!cancelled) setDispatchRows(rows||[]); });
    const unsub = dbSubscribe('transport_dispatch_assignments', function(payload){
      if(payload.eventType==='DELETE'){
        setDispatchRows(p=>p.filter(r=>r.id!==payload.old.id));
      } else {
        setDispatchRows(p=>{
          const idx = p.findIndex(r=>r.id===payload.new.id);
          if(idx<0) return [...p, payload.new];
          const copy=[...p]; copy[idx]=payload.new; return copy;
        });
      }
    });
    return function(){ cancelled=true; unsub(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  // Optimistic local write + persist. Sending only the changed columns is
  // safe on both branches of the upsert: an existing row's ON CONFLICT only
  // SETs the columns present here, and a brand-new row picks up the schema
  // defaults ('Planning', '') for whatever isn't included.
  function patchAsgn(evId, vehicleId, patch){
    const id = rowKey(evId, vehicleId);
    const prevRow = dispatchRows.find(r=>r.id===id);
    setDispatchRows(p=>{
      const idx = p.findIndex(r=>r.id===id);
      if(idx<0) return [...p, {id, event_id:evId, vehicle_id:vehicleId, driver:"", dispatch_time:"", status:"Planning", dispatched_at:null, arrived_at:null, unloaded_at:null, ...patch}];
      const copy=[...p]; copy[idx]={...copy[idx], ...patch}; return copy;
    });
    const chain = dispatchWriteChainRef.current[id] || Promise.resolve();
    dispatchWriteChainRef.current[id] = chain.then(() =>
      dbUpsert('transport_dispatch_assignments', {id, event_id:evId, vehicle_id:vehicleId, ...patch}, 'id')
    ).catch(e=>{
      console.error('[Transport] dispatch upsert failed:',e);
      setDispatchRows(p=>{
        if(prevRow) return p.map(r=>r.id===id?prevRow:r);
        return p.filter(r=>r.id!==id);
      });
      tellUser(T2('Could not save dispatch update'), String(e.message||e)+'. '+T2('Reverting.'));
    });
  }
  // A truck is LOCKED -- it can no longer be deleted or swapped out -- once its
  // details are filled in (driver) AND it has actually been loaded: its status has
  // moved past Planning (Loaded/Dispatched/At Venue/Unloaded), or dishes have
  // already been ticked onto it. Before that (no driver yet, or nothing loaded) it
  // is still just a plan and removing it is harmless.
  function asgnLocked(evId, vehicleId){
    const r = dispatchRows.find(x=>x.id===rowKey(evId, vehicleId));
    const hasDriver = !!(r && String(r.driver||'').trim());
    const status = (r && r.status) || 'Planning';
    const loaded = (status!=='Planning' && status!=='Removed') || loadedRowsFor(evId, vehicleId).length>0;
    return hasDriver && loaded;
  }
  function removeAsgn(evId, vehicleId){
    if(asgnLocked(evId, vehicleId)){
      tellUser(T2('Truck is locked'), T2('This truck has a driver and is already loaded, so it cannot be deleted.'), 'warn');
      return;
    }
    const ev = safeEvs.find(e=>e.id===evId);
    if(ev && autoVehicles(ev).includes(vehicleId)){
      // autoVehicles() always proposes this plate again for this event (it's
      // rule-based — e.g. "always send the dry truck", "send a cold van
      // when the menu has cold items") — a hard delete here just let the
      // very next render re-add it as a fresh "Planning" slot, so tapping ✕
      // looked like it worked for a moment and then undid itself. A
      // tombstone (status:'Removed', a plain unconstrained text value) is
      // recognized and skipped below instead of being treated as a fresh
      // auto-assignment.
      patchAsgn(evId, vehicleId, {status:'Removed'});
      return;
    }
    const id = rowKey(evId, vehicleId);
    const prevRow = dispatchRows.find(r=>r.id===id);
    setDispatchRows(p=>p.filter(r=>r.id!==id));
    dbDelete('transport_dispatch_assignments', 'id', id).catch(e=>{
      console.error('[Transport] dispatch delete failed:',e);
      if(prevRow) setDispatchRows(p=>p.some(r=>r.id===id)?p:[...p, prevRow]);
      tellUser(T2('Could not remove vehicle assignment'), String(e.message||e)+'. '+T2('Restoring.'));
    });
  }

  const dispatches = safeEvs.map(ev=>{
    const rowsForEv = dispatchRows.filter(r=>r.event_id===ev.id);
    const seen = new Set();
    const assignments = [];
    autoVehicles(ev).forEach(vid=>{
      seen.add(vid);
      const row = rowsForEv.find(r=>r.vehicle_id===vid);
      if(row && row.status==='Removed') return; // explicitly removed by the user -- don't resurrect it
      assignments.push(row ? rowToAsgn(row) : { vehicleId:vid, driver:"", dispatchTime:calcDispatch(ev.time), status:"Planning" });
    });
    rowsForEv.forEach(r=>{ if(!seen.has(r.vehicle_id) && r.status!=='Removed') assignments.push(rowToAsgn(r)); });
    return { evId:ev.id, evGuest:ev.guest, evDate:ev.date, evTime:ev.time, evVenue:ev.venue, menu:menuArr(ev), assignments };
  });

  // One-shot cleanup: drop transport queue items older than 7 days on mount
  // (prevents unbounded growth). This filter is destructive — anything it
  // drops gets dbDelete'd by setTransportQueue's own diff, queued for replay
  // if offline — so it must never fire on data that merely LOOKS empty
  // because of some upstream problem (a bad load, a stale/corrupted cache)
  // rather than genuinely being old. A row is only ever dropped if it's
  // provably well-formed AND past the cutoff; anything malformed is kept,
  // and if more than half the queue looks malformed this bails out entirely
  // instead of treating "half the queue looks broken" as "half the queue is
  // safe to delete."
  useEffect(function(){
    if(!setTransportQueue || !Array.isArray(transportQueue) || transportQueue.length===0) return;
    var cutoffDate = new Date(); cutoffDate.setDate(cutoffDate.getDate()-7);
    var PRUNE_CUTOFF = localDateStr(cutoffDate);
    var malformed = 0;
    var kept = transportQueue.filter(function(item){
      var wellFormed = !!item.id && !!item.dish && typeof item.eventDate==="string" && /^\d{4}-\d{2}-\d{2}$/.test(item.eventDate);
      if(!wellFormed){ malformed++; return true; } // never prune something we can't confirm is old
      return item.eventDate >= PRUNE_CUTOFF;
    });
    if(malformed > transportQueue.length/2){
      console.warn('[TransportDispatch] skipping queue prune — majority of rows look malformed', malformed, '/', transportQueue.length);
      return;
    }
    if(kept.length !== transportQueue.length){
      setTransportQueue(kept);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  const [tdSecOpen, setTdSecOpen] = useState({});
  const [activeTab,  setActiveTab]  = useState("todayplan");
  // Access Manager's granular sub-tab override for the "transport" screen —
  // see KitchenHub.jsx's kitchenTabOverride for the identical pattern. Only
  // hides a tab when an admin has explicitly set an override that excludes
  // it; a plain full-access role (today's default for everyone) leaves both
  // tabs visible exactly as before. Edit-vs-view enforcement inside each tab
  // isn't wired up yet — visibility only, for now.
  const transportScreenAccess = getScreenAccess(currentUser, 'transport');
  const transportTabVisible = (tabKey) => transportScreenAccess.level !== 'partial' || (transportScreenAccess.tabs[tabKey] || 'none') !== 'none';
  // Depend on the precise "is the current tab still visible" boolean, not
  // just transportScreenAccess.level — a live edit that stays 'partial'
  // before and after (e.g. swapping which specific tab is excluded) still
  // needs to re-fire this, which a level-only dependency would miss.
  const isActiveTransportTabVisible = transportTabVisible(activeTab);
  useEffect(function() {
    if (!isActiveTransportTabVisible) setActiveTab(transportTabVisible('todayplan') ? 'todayplan' : 'fleet');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveTransportTabVisible]);
  const [showAddVeh,  setShowAddVeh]  = useState(false);
  const [editVehId,   setEditVehId]   = useState(null);
  const [vehForm,     setVehForm]     = useState({id:"",name:"",icon:"🚛",type:"dry",note:"",base_location:"AP Kitchen"});
  const [delVehId,    setDelVehId]    = useState(null);
  // Fleet tab: tap a status pill ("2 Planning") to show only those vehicles.
  // Display filter only — nothing is written anywhere. null = show all.
  const [fleetFilter, setFleetFilter] = useState(null);
  const [challanFor,  setChallanFor]  = useState(null); // {evId, vehicleId}

  // Items currently tagged to this vehicle for this event that have been
  // picked off "Ready" (i.e. actually loaded), newest-loaded last.
  function loadedRowsFor(evId, vehicleId) {
    const ev = safeEvs.find(e=>e.id===evId);
    if(!ev) return [];
    return (transportQueue||[]).filter(r=>{
      const belongsToEv = r.evId ? r.evId===evId : (r.event===ev.guest && r.eventDate===ev.date);
      return belongsToEv && r.vehicleId===vehicleId && r.status!=="Ready";
    }).sort((a,b)=>(a.sec||"").localeCompare(b.sec||"")||(a.dish||"").localeCompare(b.dish||""));
  }

  function updAsgn(evId,vehicleId,field,val){
    const dbField = field==="dispatchTime" ? "dispatch_time" : field;
    patchAsgn(evId, vehicleId, { [dbField]: val });
  }
  // The fleet is one shared pool of physical vehicles across every event —
  // nothing stopped the same truck being handed to two different events on
  // the same day, since both addVehicle and the per-slot swap below only
  // ever checked for a conflict WITHIN the one event being edited. Returns
  // the other event's guest name if `vehicleId` is already assigned
  // (non-Removed) to a different event on `date`, else null.
  function vehicleBusyElsewhereToday(vehicleId, evId, date) {
    if (!date) return null;
    const other = dispatches.find(d => d.evId !== evId && d.evDate === date && d.assignments.some(a => a.vehicleId === vehicleId));
    return other ? other.evGuest : null;
  }
  function addVehicle(evId){
    const ev=safeEvs.find(e=>e.id===evId);
    // Built from dispatchRows directly, not from `dispatches`'s own
    // `assignments` (which deliberately EXCLUDES a tombstoned auto vehicle —
    // see removeAsgn/dispatches) — using `assignments` here let a vehicle
    // the user just removed count as "spare" again, so tapping Add Vehicle
    // right after removing one silently un-tombstoned and re-added the SAME
    // vehicle instead of offering a genuinely different one.
    const used=new Set(dispatchRows.filter(r=>r.event_id===evId).map(r=>r.vehicle_id));
    const freeFleet = fleetList.filter(v=>!used.has(v.id));
    // The old `||VEHICLES[0]` fallback, when every fleet vehicle was already
    // on this event, picked one of THIS EVENT'S OWN slots and reset it to
    // Planning with a blank driver — silently wiping a truck that might
    // already be Dispatched or At Venue. There is no legitimate case for
    // that, so this now just refuses instead of "adding" by damaging an
    // existing slot — the button itself is also disabled for the same
    // reason (see hasSpare below).
    if(!freeFleet.length){ tellUser(T2('No spare vehicle'), T2('Every fleet vehicle is already assigned to this event — remove one, or add a vehicle in Fleet.'), 'warn'); return; }
    // Prefer a vehicle that isn't already out on a different event today;
    // only offer to double-book one — with an explicit confirm naming the
    // other event — when every remaining vehicle is already committed
    // elsewhere today. On a fully-committed day, declining the first busy
    // candidate used to just give up — tapping Add Vehicle again offered
    // that identical vehicle with no way to reach any other one. Try each
    // remaining free vehicle in turn instead of stopping at the first.
    const free = freeFleet.find(v=>!vehicleBusyElsewhereToday(v.id, evId, ev?.date));
    const assign = spare => patchAsgn(evId, spare.id, { driver:"", dispatch_time:calcDispatch(ev?.time||""), status:"Planning" });
    if(free){ assign(free); return; }
    // Same order as the old confirm() loop: ask about each busy vehicle in
    // turn; "No" moves on to the next one, and after the last one nothing
    // is added.
    const offer = i => {
      if(i>=freeFleet.length){ setDlg(null); return; }
      const v = freeFleet[i];
      const last = i===freeFleet.length-1;
      setDlg({
        tone:'warn', icon:'truck',
        title: v.name+' '+T2('is busy today'),
        body: v.name+' '+T2('is also assigned to')+' "'+vehicleBusyElsewhereToday(v.id, evId, ev?.date)+'" '+T2('today — assign it here as well?'),
        confirmLabel: T2('Assign here'),
        cancelLabel: last ? T2('Cancel') : T2('Next vehicle'),
        onConfirm: ()=>{ setDlg(null); assign(v); },
        onClose: ()=>offer(i+1),
      });
    };
    offer(0);
  }

  // ── Dispatch status flow: Planning → Loaded → Dispatched → At Venue → Unloaded ──
  const STATUS_FLOW = ["Planning","Loaded","Dispatched","At Venue","Unloaded"];
  function advanceStatus(evId,asgn){
    const ci=STATUS_FLOW.indexOf(asgn.status);
    if(ci<0||ci>=STATUS_FLOW.length-1)return;
    const next=STATUS_FLOW[ci+1];
    const now=new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"});
    const patch={status:next};
    if(next==="Dispatched")patch.dispatched_at=now;
    if(next==="At Venue")patch.arrived_at=now;
    if(next==="Unloaded")patch.unloaded_at=now;
    patchAsgn(evId, asgn.vehicleId, patch);
    logActivity('dispatch', 'Transport '+next+': '+(asgn.vehicleId||'vehicle')+' for event '+evId, 'dispatch_'+next.toLowerCase().replace(/ /g,'_'), {evId:evId, vehicle:asgn.vehicleId||'', driver:asgn.driver||'', from:asgn.status, to:next}, currentUser?.id);
  }
  function canAdvance(asgn){
    // Loading/unloading is now tracked per-dish on the "Ready for Transport"
    // chips (see renderCard below), not a separate vehicle checklist — this
    // flow is just the truck's own physical status, confirmed manually.
    if(asgn.status==="Planning"){return true;}
    if(asgn.status==="Loaded"){return !!asgn.driver;}
    if(asgn.status==="Dispatched"){return true;}
    if(asgn.status==="At Venue"){return true;}
    return false;
  }
  function nextLabel(status){
    if(status==="Planning")return "📦 Mark Loaded";
    if(status==="Loaded")return "🚛 Dispatch Now";
    if(status==="Dispatched")return "📍 Arrived at Venue";
    if(status==="At Venue")return "✅ All Unloaded";
    return null;
  }

  // ── Vehicle location derived from dispatch status ──
  function getVehicleLocation(vehicleId) {
    var todayDispatches = dispatches.filter(d => safeEvs.some(e => e.id === d.evId && e.date === TODAY));
    for (var i = 0; i < todayDispatches.length; i++) {
      var dd = todayDispatches[i];
      var ev = safeEvs.find(e => e.id === dd.evId);
      for (var j = 0; j < (dd.assignments || []).length; j++) {
        var a = dd.assignments[j];
        if (a.vehicleId !== vehicleId) continue;
        var src = (fleetList.find(v => v.id === vehicleId) || {}).base_location || "AP Kitchen";
        var dest = ev ? (ev.venue || "Venue") : "Venue";
        var guest = ev ? ev.guest : "";
        if (a.status === "Planning" || a.status === "Loaded") return { status: a.status, at: src, dest: dest + (guest ? " (" + guest + ")" : ""), driver: a.driver, time: a.status === "Loaded" ? "Loaded" : "", color: a.status === "Loaded" ? C.amber : C.muted };
        if (a.status === "Dispatched") return { status: "En Route", at: src, dest: dest + (guest ? " (" + guest + ")" : ""), driver: a.driver, time: a.dispatchedAt || "", color: "#1B5EAB" };
        if (a.status === "At Venue") return { status: "At Venue", at: dest + (guest ? " (" + guest + ")" : ""), dest: null, driver: a.driver, time: a.arrivedAt || "", color: "#2B8A50" };
        if (a.status === "Unloaded") return { status: "Completed", at: dest, dest: null, driver: a.driver, time: a.unloadedAt || "", color: C.green };
      }
    }
    var veh = fleetList.find(v => v.id === vehicleId);
    return { status: "At Base", at: veh?.base_location || "AP Kitchen", dest: null, driver: "", time: "", color: "#888" };
  }

  // ── Fleet CRUD ──
  var isAdmin = currentUser?.role === "admin";
  function saveVehicle() {
    if (!vehForm.name.trim()) return;
    var vid = editVehId || vehForm.name.replace(/\s+/g, "").toUpperCase();
    var rec = { id: vid, name: vehForm.name.trim(), icon: vehForm.icon || "🚛", type: vehForm.type || "dry", note: vehForm.note || "", base_location: vehForm.base_location || "AP Kitchen", is_active: true };
    var prevVeh = fleetList.find(v => v.id === vid);
    setFleetList(p => { var exists = p.find(v => v.id === vid); if (exists) return p.map(v => v.id === vid ? { ...v, ...rec } : v); return [...p, rec]; });
    dbUpsert("vehicles", rec, "id").then(() => {
      setShowAddVeh(false); setEditVehId(null); setVehForm({ id: "", name: "", icon: "🚛", type: "dry", note: "", base_location: "AP Kitchen" });
    }).catch(e => {
      console.error("vehicle save:", e);
      // fleetList is now realtime-synced from the `vehicles` table (see its
      // own load effect above) — a failed write here used to leave a
      // phantom/stale vehicle in local state with nothing to ever correct
      // it, since no DB row exists to emit a future realtime event fixing
      // it. Revert to whatever was there before, same as deleteVehicle.
      setFleetList(p => {
        if (prevVeh) return p.map(v => v.id === vid ? prevVeh : v);
        return p.filter(v => v.id !== vid);
      });
      tellUser(T2('Could not save vehicle'), String(e.message||e) + '. ' + T2('Please try again.'));
    });
  }
  function deleteVehicle(vid) {
    const prevVeh = fleetList.find(v => v.id === vid);
    setFleetList(p => p.filter(v => v.id !== vid));
    dbDelete("vehicles", "id", vid).catch(e => {
      console.error("vehicle delete:", e);
      if (prevVeh) setFleetList(p => p.some(v=>v.id===vid)?p:[...p, prevVeh]);
      tellUser(T2('Could not delete vehicle'), String(e.message||e) + '. ' + T2('Restoring.'));
    });
    setDelVehId(null);
  }

  const PROP = {
    "Ambria Pushpanjali":{code:"AP",c:"#D4A843",bg:C.goldBg},
    "Ambria Exotica":    {code:"AE",c:"#854F0B",bg:C.goldBg},
    "Manaktala Farm":    {code:"AM",c:"#B05A10",bg:C.amberBg},
    "Ambria Restro":     {code:"AR",c:"#0F6E56",bg:C.tealBg},
  };
  const gp = v => PROP[v]||{code:"EV",c:C.wine,bg:C.wineBg};


  // ── Shared look (matches the Kitchen Hub warm-card theme) ──
  const cardS = {background:K.cardWarm,border:`1px solid ${K.cardWarmLine}`,borderRadius:20,boxShadow:K.shadowCard};
  const eyebrow = {fontSize:12,fontWeight:700,color:K.hdrTitle,textTransform:"uppercase",letterSpacing:1.2};
  const tileIcon = (name,bg,fg,size=46) => (
    <span style={{width:size,height:size,borderRadius:Math.round(size*.3),flexShrink:0,background:bg,color:fg,display:"flex",alignItems:"center",justifyContent:"center"}}>
      <Icon name={name} size={Math.round(size*.46)} strokeWidth={1.8}/>
    </span>
  );
  const todayEvsAll = safeEvs.filter(e=>e.date===TODAY);
  const todayDishTotal = todayEvsAll.reduce((n,ev)=>n+menuArr(ev).filter(d=>!isExcludedFromKitchenTracking(d, ev)).length,0);
  // If the filtered status no longer has any vehicle (e.g. a realtime update
  // moved the last Planning truck to Loaded), fall back to showing all so
  // the grid never goes blank with no visible way out.
  const fleetFilterOn = !!fleetFilter && fleetList.some(v=>getVehicleLocation(v.id).status===fleetFilter);
  const todayVehTotal = todayEvsAll.reduce((n,ev)=>n+((dispatches.find(d=>d.evId===ev.id)||{assignments:[]}).assignments.length),0);

  return (
    <div style={{fontFamily:K.fontBody}}>
      <style>{TD_PHONE_CSS+TD_HOVER_CSS}</style>
      <KModal open={!!dlg} toneName={dlg&&dlg.tone} icon={dlg&&dlg.icon} title={dlg&&dlg.title} body={dlg&&dlg.body}
        confirmLabel={dlg&&dlg.confirmLabel} confirmIcon={dlg&&dlg.confirmIcon}
        cancelLabel={(dlg&&dlg.cancelLabel)||T2("Cancel")}
        onConfirm={dlg&&dlg.onConfirm} onClose={(dlg&&dlg.onClose)||(()=>setDlg(null))} width={440}/>
      {/* ── ODC MENU NOT CONFIRMED WARNING ── */}
      {(()=>{
        const odcUnconfirmed = safeEvs.filter(ev=>ev.venue==="Outdoor Catering (ODC)"&&!ev.odc_menu_confirmed&&(ev.date===TODAY||ev.date===TOMORROW));
        if(odcUnconfirmed.length===0) return null;
        return(
          <div style={{marginBottom:12}}>
            {odcUnconfirmed.map(ev=>(
              <div key={"odc-t-"+ev.id} style={{marginBottom:6,padding:"10px 14px",borderRadius:14,background:K.warnBg,border:`1px solid ${K.warnBorder}`,display:"flex",alignItems:"center",gap:10}}>
                <span style={{color:K.warn,display:"flex"}}><Icon name="alert" size={16}/></span>
                <div>
                  <div style={{fontSize:12.5,fontWeight:700,color:K.warn}}>ODC menu not confirmed — {ev.guest}</div>
                  <div style={{fontSize:11.5,color:K.hdrMeta}}>{ev.odc_location||"Location TBD"} · {ev.date} · {ev.pax} pax — Dispatch manifest may be inaccurate</div>
                </div>
              </div>
            ))}
          </div>
        );
      })()}

      {/* ── Tabs ── */}
      <div className="td-tabs" style={{display:"flex",gap:10,marginBottom:16,paddingBottom:14,borderBottom:`1px solid ${K.cardWarmLine}`}}>
        {[{v:"todayplan",l:T2("Today's Plan"),i:"calendarDays"},{v:"fleet",l:T2("Fleet"),i:"truck"}].filter(t=>transportTabVisible(t.v)).map(t=>{const on=activeTab===t.v;return(
          <button key={t.v} onClick={()=>setActiveTab(t.v)} className={on?"is-on":"kh-calnav"} aria-pressed={on}
            style={{display:"inline-flex",alignItems:"center",gap:10,padding:"11px 30px",borderRadius:12,fontSize:14,fontWeight:on?700:600,cursor:"pointer",fontFamily:K.fontBody,
              background:on?K.brand:K.cardWarm,color:on?"#FFFFFF":K.hdrTitle,border:`1px solid ${on?K.brand:K.cardWarmLine}`,boxShadow:K.shadowCard}}>
            <Icon name={t.i} size={17} strokeWidth={1.9}/>{t.l}
          </button>);})}
      </div>

      {activeTab==="todayplan"&&(()=>{
        const todayEvs = safeEvs.filter(e=>e.date===TODAY).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
        const tomorrowEvs = safeEvs.filter(e=>e.date===TOMORROW).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
        // Tap a dish chip to cycle its own status: Ready → Loaded → Delivered
        // → back to Ready. This IS the loading/unloading tracking now — chips
        // read/write the real transportQueue rows Kitchen Hub's "Send to
        // transport" grid already creates, so there's no separate vehicle-level
        // checklist duplicating the same dishes to keep in sync.
        const ROW_STATUS_FLOW = ["Ready","Loaded","Delivered"];
        function cycleRowStatus(rowId){
          if(!setTransportQueue) return;
          const now=new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"});
          setTransportQueue(prev=>prev.map(r=>{
            if(r.id!==rowId) return r;
            const ci=ROW_STATUS_FLOW.indexOf(r.status);
            const next=ROW_STATUS_FLOW[(ci<0?0:ci+1)%ROW_STATUS_FLOW.length];
            return {...r, status:next, pickedUpAt:next!=="Ready"?now:undefined};
          }));
        }
        // Rows sharing the same dish + day but a DIFFERENT event — a batch
        // cooked once and split across functions shows up as one queue row
        // per function; this finds the others so a chip can show "×N" and
        // where the rest of the batch is going.
        function sharedRowsFor(row){
          return (transportQueue||[]).filter(r2=>r2.id!==row.id && r2.dish===row.dish && r2.eventDate===row.eventDate && (r2.evId||r2.event)!==(row.evId||row.event));
        }

        function renderCard(ev, dayLabel){
          const dispatch = dispatches.find(d=>d.evId===ev.id)||{assignments:[]};
          const menu = menuArr(ev);
          const allVehicles = dispatch.assignments.map(a=>fleetList.find(v=>v.id===a.vehicleId)||{name:a.vehicleId,icon:"🚛"});

          // Every station this event's menu actually touches (excluding
          // beverages/fruit-counter dishes, which never get a transport row).
          const menuBySec = {};
          menu.forEach(n=>{
            if(isExcludedFromKitchenTracking(n, ev)) return;
            const s=getCatIdForDish(n);
            if(!menuBySec[s]) menuBySec[s]=[];
            menuBySec[s].push(n);
          });
          // This event's own transport-queue rows, grouped by station.
          const evRows = (transportQueue||[]).filter(r=>r.evId?r.evId===ev.id:(r.event===ev.guest&&r.eventDate===ev.date));
          const bySec = {};
          evRows.forEach(r=>{
            const sec = r.sec || getCatIdForDish(r.dish) || "other";
            if(!bySec[sec]) bySec[sec]=[];
            bySec[sec].push(r);
          });
          // Union of every station the CURRENT menu touches and every station
          // the kitchen has actually SENT rows for — not just the current
          // menu's own keys. The kitchen sends a station's dishes as a
          // snapshot (EventDayTab.jsx) using whatever category each dish
          // belonged to AT THAT MOMENT; if the menu/categorization changes
          // afterward (recategorized, marked outsourced, dropped), that
          // station's key can disappear from menuBySec entirely even though
          // its rows — and the food already loaded under them — still exist.
          // Iterating only menuBySec's keys silently hid that whole station,
          // Ready/Loaded/Delivered chips and all, even though the challan
          // (loadedRowsFor) still counted it.
          const allSecKeys = [...new Set([...Object.keys(menuBySec), ...Object.keys(bySec)])];
          const stationsMeta = allSecKeys.sort().map(sec=>{
            const catObj=RECIPE_DB.cats.find(c=>c.id===sec);
            const rows=bySec[sec]||[];
            const menuDishes = menuBySec[sec]||[];
            const total=menuDishes.length;
            const sentDishNames=[...new Set(rows.map(r=>r.dish))];
            // Count only dishes that are STILL this station's own menu
            // dishes, not every distinct dish name in its queue rows — a
            // row for an injected base-gravy intermediate, or a dish that's
            // since moved to a different station, used to inflate `sent`
            // past `total` even though a real menu dish for this station
            // had never actually been sent, making the whole station show
            // "done" early.
            const sent = total>0 ? menuDishes.filter(n=>sentDishNames.includes(n)).length : sentDishNames.length;
            const deliveredAll = rows.length>0 && rows.every(r=>r.status==="Delivered");
            const allDone = sent>0 && sent>=total && deliveredAll;
            const vehIds=[...new Set(rows.map(r=>r.vehicleId).filter(Boolean))];
            const assignedVehicleId = vehIds.length===1?vehIds[0]:"";
            return {sec, color:catObj?.color||C.muted, icon:catObj?.icon||"🍽", name:T2(catObj?.name||sec), rows, total, sent, allDone, started: rows.length>0, assignedVehicleId, onCurrentMenu: total>0};
          });
          const startedStations = stationsMeta.filter(s=>s.started);
          const notStartedStations = stationsMeta.filter(s=>!s.started);
          // Excludes orphan stations (onCurrentMenu:false — on the menu-
          // derived side these have total:0 but sent falls back to their
          // raw sent-dish count, which can be >0) from this EVENT-WIDE
          // ready tally — otherwise readyDishes could exceed totalDishes
          // (an "X/Y ready" reading over 100%) the moment a station's
          // dishes leave the current menu after being sent. The station
          // itself still renders its own chip/panel (with the "not on
          // current menu" tag) via stationsMeta directly; it's only left
          // out of this aggregate, which is meant to read against the
          // CURRENT menu's own requirement.
          const onMenuStations = stationsMeta.filter(s=>s.onCurrentMenu);
          const totalDishes = onMenuStations.reduce((n,s)=>n+s.total,0);
          const readyDishes = onMenuStations.reduce((n,s)=>n+s.sent,0);
          const readyPct = safePct(readyDishes,totalDishes);
          function toggleSecOpen(secKey, currentOpen){ setTdSecOpen(p=>({...p,[secKey]:!currentOpen})); }
          // People load a station's dishes onto one truck together, so the
          // truck assignment lives at the station level, not per dish —
          // tags every transportQueue row for this event+station with the
          // chosen vehicleId.
          function setStationVehicle(sec, vehicleId){
            if(!setTransportQueue) return;
            setTransportQueue(prev=>prev.map(r=>{
              const belongsToEv = r.evId ? r.evId===ev.id : (r.event===ev.guest && r.eventDate===ev.date);
              if(!belongsToEv) return r;
              const rowSec = r.sec || getCatIdForDish(r.dish) || "other";
              if(rowSec!==sec) return r;
              return {...r, vehicleId};
            }));
          }
          // Local calendar parts (no UTC conversion — IST would shift the day).
          const [ey,em,ed] = String(ev.date||"").split("-").map(Number);
          const dObj = ey ? new Date(ey,(em||1)-1,ed||1) : null;
          const monShort = dObj ? dObj.toLocaleDateString("en-IN",{month:"short"}).toUpperCase() : "";
          const dayCap = dayLabel || (dObj ? dObj.toLocaleDateString("en-IN",{weekday:"short"}).toUpperCase() : "");
          const isLms = !!(ev.lms_source||ev.lms_contract);
          const divider = <span style={{width:1,alignSelf:"stretch",background:K.cardWarmLine}}/>;

          return (
            <div key={ev.id} style={{marginBottom:22}}>
              {/* ── Event summary ── */}
              <div className="td-evsum" style={{...cardS,display:"flex",alignItems:"center",gap:24,flexWrap:"wrap",padding:"16px 22px",marginBottom:14,borderLeft:`4px solid ${K.gold}`}}>
                <div style={{width:84,flexShrink:0,borderRadius:12,overflow:"hidden",textAlign:"center",background:"#FBF6EC",border:`1px solid ${K.goldSoft}`,boxShadow:K.shadowCard}}>
                  <div style={{background:"#B98A3E",color:"#FFFFFF",fontSize:12,fontWeight:700,letterSpacing:1,padding:"5px 0"}}>{monShort}</div>
                  <div style={{...type.pageTitle,fontSize:30,fontWeight:700,color:K.hdrTitle,lineHeight:1.2,paddingTop:4}}>{ed||""}</div>
                  <div style={{fontSize:11,fontWeight:700,color:K.hdrMeta,letterSpacing:.6,paddingBottom:8}}>{dayCap}</div>
                </div>
                <div className="td-evinfo" style={{flex:"1 1 340px",minWidth:0}}>
                  <div className="td-evname" style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                    <span style={{...type.pageTitle,fontSize:28,fontWeight:700,color:K.hdrTitle,lineHeight:1.15}}>{ev.guest}</span>
                    {isLms&&<span style={{padding:"3px 10px",borderRadius:7,background:"#E6EEFB",color:"#1B5EAB",fontSize:12,fontWeight:700}}>LMS</span>}
                  </div>
                  <div className="td-evvenue" style={{display:"flex",alignItems:"center",gap:8,marginTop:6,fontSize:14,color:K.textBody}}>
                    <Icon name="building" size={16} strokeWidth={1.8}/>
                    {ev.venue==="Outdoor Catering (ODC)"&&ev.odc_location?<span><b style={{color:C.purple}}>{ev.odc_location}</b>{ev.odc_address?" · "+ev.odc_address:""}</span>:ev.venue}
                  </div>
                  <div className="td-evmeta" style={{display:"flex",alignItems:"center",gap:18,marginTop:10,flexWrap:"wrap",fontSize:14,color:K.hdrTitle}}>
                    <span style={{display:"inline-flex",alignItems:"center",gap:8}}><Icon name="clock" size={17} strokeWidth={1.8}/><b>{ev.time||"TBD"}</b></span>
                    {divider}
                    <span style={{display:"inline-flex",alignItems:"center",gap:8}}>
                      <Icon name="users" size={17} strokeWidth={1.8}/>
                      <span><b>{ev.pax} {T2("pax")}</b><br/><span style={{fontSize:11,color:K.hdrMeta}}>V-{ev.veg||ev.pax} NV:{ev.nonveg||0}</span></span>
                    </span>
                    {divider}
                    <span style={{display:"inline-flex",alignItems:"center",gap:8}}><Icon name="plate" size={17} strokeWidth={1.8}/><b>{describeEventMenu(ev)}</b></span>
                  </div>
                </div>
                <div className="td-evstats" style={{flex:"1 1 260px",display:"flex",alignItems:"center",flexWrap:"wrap",gap:26,paddingLeft:24,borderLeft:`1px solid ${K.cardWarmLine}`,minHeight:64}}>
                  <div style={{flex:1,minWidth:150}}>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <span style={{color:"#B98A3E",display:"flex"}}><Icon name="utensils" size={22} strokeWidth={1.8}/></span>
                      <div>
                        <div style={{fontSize:11,fontWeight:700,color:K.hdrMeta,textTransform:"uppercase",letterSpacing:.6}}>{T2("Dishes")}</div>
                        <div style={{fontSize:15,fontWeight:700,color:K.hdrTitle}}>{readyDishes}/{totalDishes} {T2("ready")}</div>
                      </div>
                    </div>
                    <div style={{height:7,borderRadius:99,background:"#E9E6DE",marginTop:8,overflow:"hidden"}}>
                      <div style={{height:"100%",width:Math.min(100,readyPct)+"%",borderRadius:99,background:readyPct===100?K.ok:K.brand,transition:"width .4s"}}/>
                    </div>
                  </div>
                  <div className="td-evveh" style={{display:"flex",alignItems:"center",gap:10,paddingLeft:24,borderLeft:`1px solid ${K.cardWarmLine}`}}>
                    <span style={{color:"#B98A3E",display:"flex"}}><Icon name="truck" size={22} strokeWidth={1.8}/></span>
                    <div>
                      <div style={{fontSize:11,fontWeight:700,color:K.hdrMeta,textTransform:"uppercase",letterSpacing:.6}}>{T2("Vehicles")}</div>
                      <div style={{fontSize:15,fontWeight:700,color:K.hdrTitle}}>{allVehicles.length} {T2("assigned")}</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* ── Dispatch plan — editable by Pushpander / Raj Kumar. Loading
                  itself is tracked on the dish chips below; a tile is the
                  truck's own status (Planning → Loaded → Dispatched → At Venue
                  → Unloaded). ── */}
              <div className="td-card" style={{...cardS,padding:"16px 18px",marginBottom:14}}>
                {(()=>{
                  // From dispatchRows, not dispatch.assignments — see addVehicle's
                  // own comment: assignments excludes a tombstoned ('Removed')
                  // auto vehicle, which would make this button look enabled
                  // right after a removal even though addVehicle would still
                  // correctly refuse to pick that same vehicle back up.
                  const usedVehIds = new Set(dispatchRows.filter(r=>r.event_id===ev.id).map(r=>r.vehicle_id));
                  const hasSpareVeh = fleetList.some(v=>!usedVehIds.has(v.id));
                  return (
                <div className="td-cardhd" style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:12,...eyebrow}}><Icon name="truck" size={20} strokeWidth={1.8}/>{T2("Dispatch Plan")}</span>
                  <button className={"td-addveh"+(hasSpareVeh?" kh-hovercard":"")} onClick={()=>addVehicle(ev.id)} disabled={!hasSpareVeh}
                    title={hasSpareVeh?undefined:T2('Every fleet vehicle is already assigned to this event — remove one, or add a vehicle in Fleet')}
                    style={{display:"inline-flex",alignItems:"center",gap:8,padding:"10px 20px",borderRadius:12,border:"none",fontSize:14,fontWeight:700,fontFamily:K.fontBody,
                      cursor:hasSpareVeh?"pointer":"not-allowed",background:hasSpareVeh?K.brand:"#E9E6DE",color:hasSpareVeh?"#FFFFFF":K.textFaint,boxShadow:hasSpareVeh?K.shadowCard:"none"}}>
                    <Icon name="plus" size={16} strokeWidth={2.2}/>{T2("Add Vehicle")}
                  </button>
                </div>
                  );
                })()}
                {/* 380px was wider than a phone's own content area, so a
                    single assignment card never had room to lay out at all
                    there — just overflowed sideways instead of wrapping to
                    its own row. min(100%, 320px): 320 gives the side-by-side next-step + Challan buttons room on laptop; 100% caps it to the phone width. Still fits every field at a readable
                    width and is narrow enough that one card alone fits on
                    phone. */}
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill, minmax(min(100%, 320px), 1fr))",gap:16,maxWidth:dispatch.assignments.length<3?900:"none"}}>
                  {dispatch.assignments.map((asgn,ai)=>{
                    const loc=getVehicleLocation(asgn.vehicleId);
                    const loadedCount=loadedRowsFor(ev.id,asgn.vehicleId).length;
                    const locked=asgnLocked(ev.id,asgn.vehicleId);
                    const done = asgn.status==="Dispatched"||asgn.status==="At Venue"||asgn.status==="Unloaded";
                    const label = nextLabel(asgn.status);
                    const can = canAdvance(asgn);
                    const lbl = {display:"block",fontSize:12,fontWeight:600,color:K.textBody,marginBottom:5};
                    const inp = {width:"100%",boxSizing:"border-box",padding:"10px 12px",borderRadius:10,border:`1px solid ${K.cardWarmLine}`,fontSize:13.5,color:K.hdrTitle,background:"#FFFFFF",fontFamily:K.fontBody,outline:"none"};
                    // A vehicle already filling a DIFFERENT slot for this same
                    // event must not be offered here — picking it used to
                    // silently overwrite that other slot's real status
                    // (Dispatched/At Venue/driver) with this slot's Planning
                    // reset. Still shown (so the select always has an entry
                    // for the current value) but disabled, with which slot
                    // it's already in.
                    const takenElsewhere = {};
                    dispatch.assignments.forEach((a,i)=>{ if(i!==ai) takenElsewhere[a.vehicleId]=i+1; });
                    // Same fleet-wide double-booking check as addVehicle, for
                    // the manual swap below — a vehicle already busy on a
                    // DIFFERENT event today is still selectable (unlike a
                    // same-event slot clash) but warns and confirms first.
                    const busyOtherEvent = {};
                    fleetList.forEach(fv=>{ if(!takenElsewhere[fv.id]){ const other=vehicleBusyElsewhereToday(fv.id, ev.id, ev.date); if(other) busyOtherEvent[fv.id]=other; } });
                    return (
                      <div key={asgn.vehicleId} className="td-asgn" style={{borderRadius:16,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,boxShadow:"0 1px 2px rgba(17,28,51,.04), 0 4px 14px rgba(17,28,51,.05)",padding:"14px",display:"flex",flexDirection:"column",gap:12}}>
                        <div className="td-asgnhd" style={{display:"flex",alignItems:"center",flexWrap:"wrap",gap:10,rowGap:10}}>
                          <span className="td-asgnno" style={{width:30,height:30,borderRadius:"50%",flexShrink:0,background:K.brand,color:"#FFFFFF",fontSize:13,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",fontVariantNumeric:"tabular-nums"}}>{ai+1}</span>
                          <span className="td-asgntruck" style={{color:K.hdrMeta,display:"flex"}}><Icon name="truck" size={18} strokeWidth={1.8}/></span>
                          <span className="td-asgnlbl" style={{flex:1,minWidth:0,fontSize:11,fontWeight:700,letterSpacing:1,textTransform:"uppercase",color:K.hdrMeta}}>{T2("Vehicle")}</span>
                          {/* Custom picker (was a native <select>). onPick is the old
                              onChange body unchanged, minus the e.target.value snap-backs a
                              custom list doesn't need (it never shows an unconfirmed pick). */}
                          <VehiclePicker value={asgn.vehicleId} locked={locked} T2={T2}
                            lockedTitle={T2('Locked — driver is filled and the truck is loaded')}
                            options={(fleetList.some(fv=>fv.id===asgn.vehicleId)?[]:[{id:asgn.vehicleId,name:asgn.vehicleId}])
                              .concat(fleetList.map(fv=>({id:fv.id,name:fv.name,icon:fv.icon,type:fv.type,slot:takenElsewhere[fv.id]||0,alsoOn:busyOtherEvent[fv.id]||null})))}
                            onPick={newVid=>{
                            if(newVid===asgn.vehicleId) return;
                            if(takenElsewhere[newVid]) return; // stale option list (e.g. a realtime update just assigned it) — ignore
                            // Swapping which truck fills this slot is a new assignment
                            // identity (vehicleId is the DB key) — carry over the plan
                            // (driver/time) but reset physical status, since the new
                            // truck hasn't actually been loaded yet.
                            const doSwap = ()=>{
                              removeAsgn(ev.id, asgn.vehicleId);
                              patchAsgn(ev.id, newVid, { driver:asgn.driver, dispatch_time:asgn.dispatchTime, status:"Planning" });
                            };
                            if(busyOtherEvent[newVid]){
                              const nv = fleetList.find(v=>v.id===newVid);
                              setDlg({
                                tone:'warn', icon:'truck',
                                title: (nv?nv.name:newVid)+' '+T2('is busy today'),
                                body: T2('This vehicle is also assigned to')+' "'+busyOtherEvent[newVid]+'" '+T2('today — assign it here as well?'),
                                confirmLabel: T2('Assign here'),
                                onConfirm: ()=>{ setDlg(null); doSwap(); },
                              });
                              return;
                            }
                            doSwap();
                          }}/>
                          <span className="td-asgnst" style={{display:"inline-flex",alignItems:"center",gap:6,padding:"5px 11px",borderRadius:999,fontSize:12,fontWeight:700,whiteSpace:"nowrap",
                            background:done?K.okBg:asgn.status==="Loaded"?K.warnBg:"#E7EEE5",color:done?K.ok:asgn.status==="Loaded"?K.warn:K.brandText,
                            border:`1px solid ${done?K.okBorder:asgn.status==="Loaded"?K.warnBorder:K.brandBorder}`}}>
                            <span aria-hidden="true" style={{width:6,height:6,borderRadius:99,background:"currentColor"}}/>{T2(asgn.status)}</span>
                          <button onClick={()=>{ if(!locked) removeAsgn(ev.id, asgn.vehicleId); }} disabled={locked} className={locked?undefined:"td-del"}
                            title={locked?T2("Locked — driver is filled and the truck is loaded, so it cannot be deleted"):T2("Remove")}
                            style={{width:32,height:32,borderRadius:9,flexShrink:0,background:locked?"#EFEDE6":"#FBEDEA",border:"none",color:locked?K.textFaint:K.danger,cursor:locked?"not-allowed":"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>
                            <Icon name={locked?"lock":"close"} size={14} strokeWidth={2.2}/>
                          </button>
                        </div>
                        {/* Journey: Planning → Loaded → Dispatched → At Venue → Unloaded.
                            Display only — reads asgn.status, the buttons below still move it. */}
                        {(()=>{
                          const STEPS=["Loaded","Dispatched","At Venue","Unloaded"];
                          const reached={"Planning":0,"Loaded":1,"Dispatched":2,"At Venue":3,"Unloaded":4}[asgn.status]||0;
                          return (
                            <div className="td-asgnsteps" role="img" aria-label={T2("Status")+': '+T2(asgn.status)} style={{display:"grid",gridTemplateColumns:"repeat(4,minmax(0,1fr))",gap:4}}>
                              {STEPS.map((stp,si)=>{
                                const on=si<reached, nowNext=si===reached;
                                return (
                                  <div key={stp} style={{minWidth:0}}>
                                    <div style={{height:4,borderRadius:99,background:on?(reached===4?K.ok:K.brand):nowNext?K.brandBorder:"#ECE9E1"}}/>
                                    <div style={{marginTop:5,fontSize:10.5,fontWeight:on||nowNext?700:500,color:on?K.hdrTitle:nowNext?K.brandText:K.textFaint,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{T2(stp)}</div>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                        <div className="td-asgnflds" style={{display:"grid",gridTemplateColumns:"1.4fr 1fr",gap:10}}>
                          <label style={{minWidth:0}}><span style={{...lbl,display:"flex",alignItems:"center",gap:5,whiteSpace:"nowrap",overflow:"hidden"}}><Icon name="contact" size={13} strokeWidth={1.9}/>{T2("Driver")}</span>
                            <DraftInput value={asgn.driver} placeholder={T2("Driver")} onCommit={v=>{
                              updAsgn(ev.id, asgn.vehicleId, "driver", v);
                            }} style={inp}/></label>
                          <label style={{minWidth:0}}><span style={{...lbl,display:"flex",alignItems:"center",gap:5,whiteSpace:"nowrap",overflow:"hidden"}}><Icon name="clock" size={13} strokeWidth={1.9}/>{T2("Departure time")}</span>
                            <input type="time" value={asgn.dispatchTime} onChange={e=>{updAsgn(ev.id,asgn.vehicleId,"dispatchTime",e.target.value);}} style={inp}/></label>
                        </div>
                        <div className="td-asgnroute" title={loc.at+(loc.dest?" → "+loc.dest:"")}
                          style={{display:"flex",alignItems:"center",gap:8,padding:"8px 10px",borderRadius:10,background:"#F6F4EE",border:`1px solid ${K.cardWarmLine}`,fontSize:12.5,color:K.textBody,overflow:"hidden",whiteSpace:"nowrap"}}>
                          <span style={{fontSize:10.5,fontWeight:700,letterSpacing:.8,textTransform:"uppercase",color:K.hdrMeta,flexShrink:0}}>{T2("Route")}</span>
                          <span style={{color:"#B98A3E",display:"flex",flexShrink:0}}><Icon name="building" size={14} strokeWidth={1.9}/></span>
                          <span style={{flexShrink:0,fontWeight:600}}>{loc.at}</span>
                          {loc.dest&&<><span style={{color:K.hdrMeta,display:"flex",flexShrink:0}}><Icon name="chevronR" size={13} strokeWidth={2.2}/></span><span style={{overflow:"hidden",textOverflow:"ellipsis",fontWeight:700,color:K.hdrTitle}}>{loc.dest}</span></>}
                        </div>
                        {!can&&asgn.status==="Loaded"&&!asgn.driver&&<div style={{display:"flex",alignItems:"center",gap:6,fontSize:12,color:K.warn,fontWeight:600,padding:"7px 10px",borderRadius:9,background:K.warnBg,border:`1px solid ${K.warnBorder}`}}><Icon name="alert" size={13} strokeWidth={2.2}/>{T2("Assign a driver first")}</div>}
                        {/* Next-step button and Challan share one row: two separate buttons. */}
                        <div className="td-asgnact" style={{display:"grid",gridTemplateColumns:"minmax(0,1.45fr) minmax(0,1fr)",gap:8}}>
                          {label ? (
                            <button disabled={!can} onClick={()=>advanceStatus(ev.id,asgn)} className={can?"kh-hovercard td-press":undefined}
                              style={{minWidth:0,minHeight:44,display:"flex",alignItems:"center",justifyContent:"center",gap:8,padding:"10px 10px",borderRadius:11,fontSize:13.5,fontWeight:700,border:"none",
                                cursor:can?"pointer":"not-allowed",background:can?K.brand:"#E9E6DE",color:can?"#FFFFFF":K.textFaint,fontFamily:K.fontBody,boxShadow:can?"0 2px 8px rgba(17,28,51,.14)":"none"}}>
                              <Icon name={asgn.status==="Planning"?"box":asgn.status==="Loaded"?"truck":asgn.status==="Dispatched"?"building":"check"} size={16} strokeWidth={1.9}/>
                              <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{label.replace(/^\S+\s/,"")}</span>
                            </button>
                          ) : asgn.status==="Unloaded" ? (
                            <div style={{minWidth:0,minHeight:44,display:"flex",alignItems:"center",justifyContent:"center",gap:7,borderRadius:11,fontSize:13.5,fontWeight:700,color:K.ok,background:K.okBg,border:`1px solid ${K.okBorder}`}}>
                              <Icon name="check" size={16} strokeWidth={2.2}/>{T2("Complete")}
                            </div>
                          ) : <span/>}
                          <button onClick={()=>setChallanFor({evId:ev.id,vehicleId:asgn.vehicleId})} className="kh-calnav td-press"
                            style={{minWidth:0,minHeight:44,display:"flex",alignItems:"center",justifyContent:"center",gap:7,padding:"10px 8px",borderRadius:11,fontSize:13.5,fontWeight:700,cursor:"pointer",
                              background:"#FFFFFF",color:K.hdrTitle,border:`1px solid ${K.brandBorder}`,fontFamily:K.fontBody}}>
                            <Icon name="fileText" size={16} strokeWidth={1.8}/>
                            <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{T2("Challan")}</span>
                            <span style={{flexShrink:0,minWidth:20,height:20,padding:"0 6px",boxSizing:"border-box",borderRadius:99,background:K.brandBg,color:K.brandText,fontSize:11,fontWeight:700,display:"inline-flex",alignItems:"center",justifyContent:"center",fontVariantNumeric:"tabular-nums"}}>{loadedCount}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {dispatch.assignments.length===0&&<div style={{fontSize:13,color:K.hdrMeta,padding:"8px 0"}}>{T2("No vehicles assigned yet")} — {T2("Add vehicle to start dispatch plan")}</div>}
                <div style={{display:"flex",alignItems:"center",gap:8,fontSize:12,color:K.hdrMeta,marginTop:12}}>
                  <Icon name="note" size={14} strokeWidth={1.8}/>{T2("Editable by")} Pushpander / Raj Kumar
                </div>
              </div>

              {/* ── Ready for Transport — station chips, sourced from the real
                  transportQueue rows Kitchen Hub's "Send to transport" grid
                  writes. Stations auto-collapse once fully delivered. ── */}
              <div className="td-card td-ready" style={{...cardS,padding:"16px 18px"}}>
                <div className="td-cardhd" style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,marginBottom:10}}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:10,minWidth:0,...eyebrow}}>
                    <span aria-hidden="true" style={{width:32,height:32,borderRadius:10,flexShrink:0,background:K.brandBg,border:`1px solid ${K.brandBorder}`,color:K.brand,display:"flex",alignItems:"center",justifyContent:"center"}}><Icon name="utensils" size={16} strokeWidth={1.9}/></span>
                    {T2("Ready for Transport")}
                  </span>
                  <span style={{flexShrink:0,fontSize:12.5,fontWeight:600,color:K.hdrMeta,whiteSpace:"nowrap"}}>
                    <b style={{fontSize:16,fontWeight:700,fontVariantNumeric:"tabular-nums",color:totalDishes>0&&readyDishes===totalDishes?K.ok:K.hdrTitle}}>{readyDishes}</b>/{totalDishes} {T2("ready")}
                  </span>
                </div>
                {/* Event-wide progress (same readyDishes/totalDishes as the count above). */}
                <div aria-hidden="true" style={{height:6,borderRadius:99,background:"#ECE8DF",overflow:"hidden",marginBottom:14}}>
                  <div style={{height:"100%",width:Math.min(100,readyPct)+"%",borderRadius:99,background:totalDishes>0&&readyDishes===totalDishes?K.ok:K.brand,transition:"width .3s ease"}}/>
                </div>

                {stationsMeta.length>0&&(
                  <div className="td-stchips" style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(190px,1fr))",gap:8,marginBottom:12}}>
                    {stationsMeta.map(st=>{
                      const secKey=ev.id+"_"+st.sec;
                      const open = tdSecOpen[secKey]!==undefined?tdSecOpen[secKey]:!st.allDone;
                      const pct = st.total>0 ? Math.min(100, Math.round(st.sent*100/st.total)) : (st.sent>0?100:0);
                      const barC = st.allDone ? K.ok : st.color;
                      return (
                        <button key={st.sec} onClick={()=>toggleSecOpen(secKey,open)} className="kh-calnav td-sttile"
                          title={st.name+" — "+st.sent+"/"+st.total}
                          style={{display:"grid",gridTemplateColumns:"32px minmax(0,1fr)",alignItems:"center",columnGap:10,rowGap:5,padding:"9px 11px",borderRadius:12,cursor:"pointer",fontFamily:K.fontBody,textAlign:"left",minWidth:0,
                            background:st.allDone?K.okBg:"#FFFFFF",border:`1px solid ${st.allDone?K.okBorder:st.sent>0?st.color:K.cardWarmLine}`,color:K.textBody}}>
                          <span aria-hidden="true" style={{gridRow:"span 2",width:32,height:32,borderRadius:9,background:st.allDone?"#FFFFFF":"#F4F2EC",display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,lineHeight:1}}>{st.icon}</span>
                          <span style={{display:"flex",alignItems:"center",gap:6,minWidth:0}}>
                            <span style={{flex:1,minWidth:0,fontSize:12.5,fontWeight:700,color:st.allDone?K.ok:K.hdrTitle,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{st.name}</span>
                            {st.allDone&&<span style={{display:"flex",color:K.ok,flexShrink:0}}><Icon name="check" size={13} strokeWidth={2.4}/></span>}
                          </span>
                          <span style={{display:"flex",alignItems:"center",gap:8,minWidth:0}}>
                            <span style={{fontSize:11.5,fontWeight:600,color:st.allDone?K.ok:K.hdrMeta,fontVariantNumeric:"tabular-nums",flexShrink:0}}>{st.sent}/{st.total}</span>
                            <span aria-hidden="true" style={{flex:1,height:4,borderRadius:99,background:"#ECE8DF",overflow:"hidden"}}>
                              <span style={{display:"block",height:"100%",width:pct+"%",borderRadius:99,background:barC}}/>
                            </span>
                          </span>
                          {!st.onCurrentMenu && <span style={{gridColumn:"1 / -1",fontSize:10.5,fontWeight:700,color:K.warn}} title={T2("This station's dishes are no longer on the current menu, but rows already sent for it still exist")}>⚠ {T2("not on current menu")}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}

                {startedStations.map(st=>{
                  const secKey=ev.id+"_"+st.sec;
                  const open = tdSecOpen[secKey]!==undefined?tdSecOpen[secKey]:!st.allDone;
                  const assignedVeh = st.assignedVehicleId ? (fleetList.find(v=>v.id===st.assignedVehicleId)||{name:st.assignedVehicleId,icon:"🚛"}) : null;
                  const truckPicker = dispatch.assignments.length>0 && (
                    <select value={st.assignedVehicleId} onClick={e=>e.stopPropagation()} onChange={e=>setStationVehicle(st.sec,e.target.value)}
                      style={{marginLeft:"auto",fontSize:12,fontWeight:600,padding:"5px 10px",borderRadius:999,border:`1px solid ${K.cardWarmLine}`,background:"#FFFFFF",color:st.assignedVehicleId?K.hdrTitle:K.hdrMeta,maxWidth:180,fontFamily:K.fontBody}}>
                      <option value="">🚛 {T2("Assign truck")}</option>
                      {dispatch.assignments.map(a=>{
                        const v=fleetList.find(x=>x.id===a.vehicleId)||{name:a.vehicleId,icon:"🚛"};
                        return <option key={a.vehicleId} value={a.vehicleId}>{v.icon} {v.name}</option>;
                      })}
                    </select>
                  );
                  if(!open){
                    return (
                      <div key={st.sec} onClick={()=>toggleSecOpen(secKey,open)} className="td-stcol"
                        style={{display:"flex",alignItems:"center",gap:8,padding:"9px 14px",background:K.okBg,border:`1px solid ${K.okBorder}`,borderRadius:12,marginBottom:8,cursor:"pointer"}}>
                        <span style={{fontSize:13,fontWeight:700,color:K.ok}}>{st.icon} {st.name}</span>
                        <span style={{fontSize:12,color:K.ok}}>{st.sent}/{st.total} {T2("delivered")}</span>
                        {assignedVeh&&<span style={{fontSize:12,color:K.ok,fontWeight:600}}>{assignedVeh.icon} {assignedVeh.name}</span>}
                        <span style={{marginLeft:"auto",fontSize:11.5,color:K.ok}}>▸ {T2("collapsed")}</span>
                      </div>
                    );
                  }
                  return (
                    <div key={st.sec} style={{marginBottom:12,padding:"12px 14px",borderRadius:14,background:"#FBFAF6",border:`1px solid ${K.cardWarmLine}`}}>
                      <div className="td-sthead" style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
                        <div onClick={()=>toggleSecOpen(secKey,open)} style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer"}}>
                          <span style={{width:8,height:8,borderRadius:"50%",background:st.color,flexShrink:0}}/>
                          <span style={{fontSize:13.5,fontWeight:700,color:K.hdrTitle}}>{st.icon} {st.name}</span>
                          <span style={{fontSize:12,color:K.hdrMeta}}>{st.sent}/{st.total} {T2("ready")}</span>
                        </div>
                        {truckPicker}
                      </div>
                      <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
                        {st.rows.map(row=>{
                          const shared = sharedRowsFor(row);
                          const isLoaded = row.status==="Loaded";
                          const isDelivered = row.status==="Delivered";
                          const fg = isDelivered?K.ok:isLoaded?"#1B5EAB":K.hdrTitle;
                          const bd = isDelivered?K.okBorder:isLoaded?"#B9CEEC":K.cardWarmLine;
                          const bg = isDelivered?K.okBg:isLoaded?"#EAF1FB":"#FFFFFF";
                          return (
                            <div key={row.id} style={{display:"flex",flexDirection:"column",gap:5}}>
                              <div onClick={()=>cycleRowStatus(row.id)} className="td-dish"
                                title={isDelivered?T2("Delivered — tap to reset"):isLoaded?T2("Loaded — tap to mark delivered"):T2("Ready — tap to mark loaded")}
                                style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",background:bg,border:`1px solid ${bd}`,borderRadius:999,padding:"7px 14px",opacity:isDelivered?.75:1}}>
                                {(isLoaded||isDelivered)&&<span style={{display:"flex",color:fg}}><Icon name={isDelivered?"check":"box"} size={13} strokeWidth={2.2}/></span>}
                                <span style={{fontSize:12.5,fontWeight:700,color:fg,textDecoration:isDelivered?"line-through":"none"}}>{row.dish}</span>
                                {row.qty!=null&&<span style={{fontSize:12,color:isDelivered||isLoaded?fg:K.hdrMeta}}>· {row.qty}{row.unit?" "+row.unit:""}</span>}
                                {shared.length>0&&<span style={{padding:"0 6px",borderRadius:999,background:st.color,color:"#fff",fontSize:10,fontWeight:700}}>×{shared.length+1}</span>}
                              </div>
                              {shared.length>0&&(
                                <div style={{marginLeft:10,paddingLeft:12,borderLeft:`2px dashed ${st.color}`}}>
                                  {shared.map(s2=>(
                                    <div key={s2.id} style={{fontSize:11,color:K.hdrMeta,padding:"2px 0"}}>
                                      ↳ {s2.qty!=null?`${s2.qty}${s2.unit||""} `:""}→ <b style={{color:K.hdrTitle}}>{s2.event}</b> · {s2.venue}{s2.status&&s2.status!=="Ready"?` · ${s2.status==="Delivered"?"✓":"📦"}`:""}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {(startedStations.length===0||notStartedStations.length>0)&&(
                  <div className="td-readynote" style={{display:"flex",flexDirection:"column",gap:10,padding:"12px 14px",borderRadius:12,background:"#F6F4EE",border:`1px dashed ${K.cardWarmLine}`,fontSize:12.5,color:K.textBody,lineHeight:1.45}}>
                    {startedStations.length===0&&(
                      <div style={{display:"flex",alignItems:"flex-start",gap:10}}>
                        <span aria-hidden="true" style={{width:28,height:28,borderRadius:9,flexShrink:0,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.hdrMeta,display:"flex",alignItems:"center",justifyContent:"center"}}><Icon name="clock" size={14} strokeWidth={2}/></span>
                        <span style={{paddingTop:4}}>{T2("Nothing sent from Kitchen Hub yet — dishes appear here once a station is sent to transport.")}</span>
                      </div>
                    )}
                    {notStartedStations.length>0&&(
                      <div style={{display:"flex",alignItems:"flex-start",gap:10,paddingTop:startedStations.length===0?10:0,borderTop:startedStations.length===0?`1px solid ${K.cardWarmLine}`:"none"}}>
                        <span aria-hidden="true" style={{width:28,height:28,borderRadius:9,flexShrink:0,background:K.warnBg,border:`1px solid ${K.warnBorder}`,color:K.warn,display:"flex",alignItems:"center",justifyContent:"center"}}><Icon name="flame" size={14} strokeWidth={2}/></span>
                        <div style={{minWidth:0,paddingTop:4}}>
                          <div><b style={{color:K.hdrTitle}}>{T2("Still cooking")}:</b> {notStartedStations.slice(0,3).map(s=>s.name).join(", ")}{notStartedStations.length>3?` +${notStartedStations.length-3} ${T2("more")}`:""}</div>
                          <div aria-hidden="true" style={{marginTop:4,fontSize:15,letterSpacing:3,lineHeight:1.4,wordBreak:"break-all"}}>{notStartedStations.map(s=>s.icon).join("")}</div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {ev.special&&(
                  <div style={{marginTop:10,padding:"9px 14px",borderRadius:12,background:K.warnBg,border:`1px solid ${K.warnBorder}`,fontSize:12.5,fontWeight:600,color:K.warn}}>⚠ {ev.special}</div>
                )}
              </div>
            </div>
          );
        }

        return (
          <div>
            {/* ── KPI tiles ── */}
            <div className="td-kpis" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))",gap:14,marginBottom:18}}>
              {[{i:"truck",n:fleetList.length,l:T2("Vehicles in fleet"),bg:"#E7EEE9",fg:K.brand},
                {i:"calendar",n:safeEvs.length,l:T2("Total events"),bg:"#F6EADB",fg:"#B98A3E"},
                {i:"calendarDays",n:todayEvs.length,l:T2("Today's events"),bg:"#E7EEE9",fg:K.brand},
                {i:"utensils",n:todayDishTotal,l:todayEvs.length===1?T2("Total dishes (this event)"):T2("Total dishes (today)"),bg:"#F6EADB",fg:"#B98A3E"},
                {i:"truck",n:todayVehTotal,l:T2("Vehicles assigned"),bg:"#E7EEE9",fg:K.brand}].map(t=>(
                <div key={t.l} className="td-kpi" style={{...cardS,borderRadius:16,display:"flex",alignItems:"center",gap:14,padding:"14px 16px"}}>
                  {tileIcon(t.i,t.bg,t.fg,52)}
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:22,fontWeight:700,color:K.hdrTitle,lineHeight:1.1,fontVariantNumeric:"tabular-nums"}}>{t.n}</div>
                    <div style={{fontSize:13.5,color:K.textBody,marginTop:2}}>{t.l}</div>
                  </div>
                </div>
              ))}
            </div>

            {safeEvs.length===0&&<div style={{...cardS,textAlign:"center",padding:40,color:K.hdrMeta,fontSize:13}}>{T2("No events loaded")}</div>}
            {todayEvs.map(ev=>renderCard(ev,T2("Today").toUpperCase()))}
            {tomorrowEvs.length>0&&(
              <div style={{display:"flex",alignItems:"center",gap:10,margin:"8px 0 12px"}}>
                <span style={{...eyebrow,color:K.warn}}>{T2("Tomorrow")}</span>
                <span style={{flex:1,height:1,background:K.cardWarmLine}}/>
              </div>
            )}
            {tomorrowEvs.map(ev=>renderCard(ev,T2("Tomorrow").toUpperCase()))}
          </div>
        );
      })()}

      {/* ── DELIVERY CHALLAN — builds itself from whatever's been tapped past
          "Ready" on this truck, so there's no separate manifest to keep in
          sync by hand. ── */}
      {challanFor&&(()=>{
        const ev=safeEvs.find(e=>e.id===challanFor.evId);
        if(!ev) return null;
        const veh=fleetList.find(v=>v.id===challanFor.vehicleId)||{name:challanFor.vehicleId,icon:"🚛"};
        const asgn=(dispatches.find(d=>d.evId===ev.id)?.assignments||[]).find(a=>a.vehicleId===challanFor.vehicleId)||{};
        const rows=loadedRowsFor(ev.id,challanFor.vehicleId);
        const now=new Date();
        const nowStr=now.toLocaleString("en-IN",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"});
        return (
          <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",zIndex:9999,display:"flex",alignItems:"center",justifyContent:"center",padding:16}} onClick={()=>setChallanFor(null)}>
            <style>{"@media print { body * { visibility: hidden; } .td-challan, .td-challan * { visibility: visible; } .td-challan { position: fixed !important; inset: 0 !important; margin: 0 !important; max-height: none !important; box-shadow: none !important; } .td-challan-hide { display: none !important; } }"}</style>
            <div className="td-challan" onClick={e=>e.stopPropagation()} style={{background:"#fff",borderRadius:14,width:460,maxWidth:"100%",maxHeight:"90vh",overflow:"auto",padding:"22px 24px",color:"#1a1a1a"}}>
              <div className="td-challan-hide" style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div style={{fontSize:15,fontWeight:700}}>📄 {T2("Delivery Challan")}</div>
                <button onClick={()=>setChallanFor(null)} style={{background:"none",border:"none",fontSize:18,color:"#888",cursor:"pointer"}}>✕</button>
              </div>

              <div style={{textAlign:"center",marginBottom:14,borderBottom:"2px solid #1a1a1a",paddingBottom:10}}>
                <div style={{fontSize:16,fontWeight:700}}>Ambria Cuisines</div>
                <div style={{fontSize:11,color:"#666"}}>Get Your Venue Events Pvt Ltd</div>
                <div style={{fontSize:13,fontWeight:700,marginTop:6,letterSpacing:1}}>DELIVERY CHALLAN</div>
              </div>

              <div style={{display:"flex",justifyContent:"space-between",fontSize:12,marginBottom:12}}>
                <div>
                  <div><b>{T2("Event")}:</b> {ev.guest}</div>
                  <div><b>{T2("Venue")}:</b> {ev.venue}</div>
                  <div><b>{T2("Date")}:</b> {ev.date} · {ev.time}</div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div><b>{T2("Vehicle")}:</b> {veh.icon} {veh.name}</div>
                  <div><b>{T2("Driver")}:</b> {asgn.driver||"—"}</div>
                  <div><b>{T2("Printed")}:</b> {nowStr}</div>
                </div>
              </div>

              {rows.length===0?(
                <div style={{textAlign:"center",padding:"20px 0",color:"#888",fontSize:12}}>{T2("Nothing loaded onto this vehicle yet")}</div>
              ):(
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:12,marginBottom:10}}>
                  <thead>
                    <tr style={{borderBottom:"1.5px solid #1a1a1a"}}>
                      <th style={{textAlign:"left",padding:"5px 4px",width:26}}>#</th>
                      <th style={{textAlign:"left",padding:"5px 4px"}}>{T2("Dish")}</th>
                      <th style={{textAlign:"right",padding:"5px 4px"}}>{T2("Qty")}</th>
                      <th style={{textAlign:"right",padding:"5px 4px"}}>{T2("Status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r,i)=>(
                      <tr key={r.id} style={{borderBottom:"1px solid #ddd"}}>
                        <td style={{padding:"5px 4px",color:"#888"}}>{i+1}</td>
                        <td style={{padding:"5px 4px",fontWeight:600}}>{r.dish}</td>
                        <td style={{padding:"5px 4px",textAlign:"right"}}>{r.qty!=null?`${r.qty}${r.unit?" "+r.unit:""}`:"—"}</td>
                        <td style={{padding:"5px 4px",textAlign:"right",color:r.status==="Delivered"?"#2B8A50":"#185FA5"}}>{r.status==="Delivered"?"✓ "+T2("Delivered"):"📦 "+T2("Loaded")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div style={{fontSize:11,color:"#444",marginBottom:18}}>{T2("Total items")}: {rows.length}</div>

              <div style={{display:"flex",justifyContent:"space-between",gap:20,marginTop:30,fontSize:11}}>
                <div style={{flex:1,textAlign:"center"}}>
                  <div style={{borderTop:"1px solid #888",paddingTop:4}}>{T2("Handed over by")}</div>
                </div>
                <div style={{flex:1,textAlign:"center"}}>
                  <div style={{borderTop:"1px solid #888",paddingTop:4}}>{T2("Received by")}</div>
                </div>
              </div>

              <div className="td-challan-hide" style={{display:"flex",gap:8,marginTop:20}}>
                <button onClick={()=>window.print()} className="td-press" style={{flex:1,padding:"10px",borderRadius:8,background:C.wine,color:"#fff",border:"none",fontWeight:700,cursor:"pointer"}}>🖨 {T2("Print")}</button>
                <button onClick={()=>setChallanFor(null)} className="td-press" style={{flex:1,padding:"10px",borderRadius:8,background:"#eee",border:"none",fontWeight:700,cursor:"pointer",color:"#333"}}>{T2("Close")}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── FLEET MANAGEMENT TAB ── */}
      {activeTab==="fleet"&&(
        <div>
          {(()=>{
            // Status counts for the header — read from the same
            // getVehicleLocation every card below uses.
            const counts = {};
            fleetList.forEach(v=>{ const st=getVehicleLocation(v.id).status; counts[st]=(counts[st]||0)+1; });
            const order = ["En Route","At Venue","Loaded","Planning","Completed","At Base"];
            return (
              <div className="td-fleethd" style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap",marginBottom:16}}>
                {/* Title + "N vehicles, M active today" removed on request (27 Dec);
                    the status pills now lead the row, Add Vehicle sits at the right. */}
                <div className="td-fleetsum" role="group" aria-label={T2("Filter vehicles by status")} style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
                  {order.filter(st=>counts[st]).map(st=>{
                    const t=vehStatusTone(st);
                    const on=fleetFilterOn&&fleetFilter===st;
                    return (
                      <button key={st} type="button" className="td-fpill" aria-pressed={on}
                        onClick={()=>setFleetFilter(on?null:st)}
                        title={on?T2("Show all vehicles"):T2("Show only")+" "+T2(st)}
                        style={{display:"inline-flex",alignItems:"center",gap:6,padding:"5px 11px",minHeight:30,borderRadius:999,cursor:"pointer",fontFamily:K.fontBody,
                          background:on?t.fg:t.bg,border:`1px solid ${on?t.fg:t.bd}`,fontSize:12,fontWeight:600,color:on?"#FFFFFF":t.fg,
                          boxShadow:on?"0 3px 10px rgba(17,28,51,.16)":"none"}}>
                        <span style={{width:7,height:7,borderRadius:99,background:on?"#FFFFFF":t.dot}}/>
                        <b style={{fontVariantNumeric:"tabular-nums"}}>{counts[st]}</b>{T2(st)}
                        {on&&<Icon name="close" size={12} strokeWidth={2.4}/>}
                      </button>
                    );
                  })}
                </div>
                {isAdmin&&<button className="td-fleetadd kh-hovercard" onClick={()=>{setVehForm({id:"",name:"",icon:"🚛",type:"dry",note:"",base_location:"AP Kitchen"});setEditVehId(null);setShowAddVeh(true);}}
                  style={{display:"inline-flex",alignItems:"center",gap:8,padding:"10px 18px",marginLeft:"auto",borderRadius:12,border:"none",background:K.brand,color:"#FFFFFF",fontSize:13.5,fontWeight:700,cursor:"pointer",fontFamily:K.fontBody,boxShadow:K.shadowCard}}>
                  <Icon name="plus" size={16} strokeWidth={2.2}/>{T2("Add Vehicle")}
                </button>}
              </div>
            );
          })()}

          {fleetList.length===0&&(
            <div style={{...cardS,textAlign:"center",padding:"36px 20px",color:K.hdrMeta,fontSize:13}}>{T2("No vehicles in the fleet yet")}{isAdmin?" — "+T2("add one with Add Vehicle"):""}</div>
          )}

          {fleetFilterOn&&(
            <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",margin:"-4px 0 12px",fontSize:12.5,color:K.hdrMeta}}>
              <span>{T2("Showing")} <b style={{color:K.hdrTitle}}>{fleetList.filter(v=>getVehicleLocation(v.id).status===fleetFilter).length}</b> {T2("of")} {fleetList.length} {T2("vehicles")} · {T2(fleetFilter)}</span>
              <button type="button" className="kh-calnav" onClick={()=>setFleetFilter(null)}
                style={{display:"inline-flex",alignItems:"center",gap:5,padding:"4px 10px",minHeight:28,borderRadius:999,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.hdrTitle,fontSize:12,fontWeight:600,cursor:"pointer",fontFamily:K.fontBody}}>
                <Icon name="close" size={12} strokeWidth={2.2}/>{T2("Show all")}
              </button>
            </div>
          )}

          <div className="td-fleetgrid" style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(300px,1fr))",gap:14}}>
            {fleetList.filter(veh=>!fleetFilterOn||getVehicleLocation(veh.id).status===fleetFilter).map(veh=>{
              var loc=getVehicleLocation(veh.id);
              var st=vehStatusTone(loc.status);
              var ty=VEH_TYPE[veh.type]||VEH_TYPE.dry;
              return(
                <div key={veh.id} className="td-vcard" style={{...cardS,borderRadius:18,padding:"14px 14px 12px",display:"flex",flexDirection:"column",gap:12}}>
                  <div className="td-vtop" style={{display:"flex",alignItems:"flex-start",gap:12}}>
                    <span aria-hidden="true" className="td-vtile" style={{width:44,height:44,borderRadius:12,flexShrink:0,background:ty.bg,border:`1px solid ${ty.bd}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,lineHeight:1}}>{veh.icon||"🚛"}</span>
                    <div style={{flex:1,minWidth:0}}>
                      <div className="td-vnamerow" style={{display:"flex",alignItems:"center",gap:8}}>
                        <span className="td-vname" style={{flex:1,minWidth:0,fontSize:15.5,fontWeight:700,color:K.hdrTitle,letterSpacing:.3,fontVariantNumeric:"tabular-nums",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{veh.name}</span>
                        <span className="td-vstat" style={{display:"inline-flex",alignItems:"center",gap:5,flexShrink:0,padding:"3px 9px",borderRadius:999,background:st.bg,border:`1px solid ${st.bd}`,fontSize:11.5,fontWeight:600,color:st.fg}}>
                          <span style={{width:6,height:6,borderRadius:99,background:st.dot}}/>{T2(loc.status)}
                        </span>
                      </div>
                      <div className="td-vtype" style={{display:"flex",alignItems:"center",gap:6,marginTop:5,flexWrap:"wrap"}}>
                        <span style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:11,fontWeight:700,color:ty.fg,letterSpacing:.2}}>
                          <Icon name={ty.icon} size={12} strokeWidth={2}/>{T2(ty.label)}
                        </span>
                      </div>
                      {veh.note&&<div className="td-vnote" title={veh.note} style={{fontSize:12.5,color:K.hdrMeta,marginTop:3,lineHeight:1.4}}>{veh.note}</div>}
                    </div>
                  </div>

                  <div className="td-vroute" style={{borderRadius:12,background:"#F4F2EC",padding:"9px 11px",display:"flex",flexDirection:"column",gap:6,fontSize:12.5,color:K.textBody}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,minWidth:0}}>
                      <span style={{color:"#B98A3E",display:"flex",flexShrink:0}}><Icon name="building" size={14} strokeWidth={1.9}/></span>
                      <span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{loc.at}</span>
                    </div>
                    {loc.dest&&(
                      <div style={{display:"flex",alignItems:"flex-start",gap:8,minWidth:0}}>
                        <span style={{color:K.brand,display:"flex",flexShrink:0,marginTop:1}}><Icon name="chevronR" size={14} strokeWidth={2.2}/></span>
                        <span className="td-vdest" title={loc.dest} style={{minWidth:0,fontWeight:600,color:K.hdrTitle,lineHeight:1.35}}>{loc.dest}</span>
                      </div>
                    )}
                    {(loc.driver||loc.time)&&(
                      <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap",paddingTop:6,borderTop:`1px solid ${K.cardWarmLine}`,fontSize:12,color:K.hdrMeta}}>
                        {loc.driver&&<span style={{display:"inline-flex",alignItems:"center",gap:6}}><Icon name="contact" size={13} strokeWidth={1.9}/>{loc.driver}</span>}
                        {loc.time&&<span style={{display:"inline-flex",alignItems:"center",gap:6}}><Icon name="clock" size={13} strokeWidth={1.9}/>{loc.time}</span>}
                      </div>
                    )}
                  </div>

                  {/* marginTop:auto pins Edit/Delete to the card's bottom, so every
                      card in a grid row (all stretched to the tallest) has them on one line. */}
                  {isAdmin&&<div className="td-vact" style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:"auto"}}>
                    <button onClick={()=>{setVehForm({id:veh.id,name:veh.name,icon:veh.icon||"🚛",type:veh.type||"dry",note:veh.note||"",base_location:veh.base_location||"AP Kitchen"});setEditVehId(veh.id);setShowAddVeh(true);}}
                      className="kh-tapmin kh-calnav td-vedit" aria-label={T2("Edit")+' '+veh.name} title={T2("Edit")}
                      style={{display:"inline-flex",alignItems:"center",gap:7,padding:"7px 14px",borderRadius:10,background:"#FFFFFF",border:`1px solid ${K.brandBorder}`,color:K.brand,fontSize:12.5,fontWeight:700,cursor:"pointer",fontFamily:K.fontBody,transition:"background-color .15s ease,border-color .15s ease,transform .15s ease"}}>
                      <Icon name="pencil" size={14} strokeWidth={2}/><span className="td-vedit-lbl">{T2("Edit")}</span></button>
                    <button onClick={()=>setDlg({
                        tone:'danger', icon:'trash',
                        title: T2("Delete")+' '+veh.name+'?',
                        body: T2("This vehicle will be removed from the fleet."),
                        confirmLabel: T2("Delete"), confirmIcon:'trash',
                        onConfirm: ()=>{ setDlg(null); deleteVehicle(veh.id); },
                      })}
                      className="kh-tapmin td-del" aria-label={T2("Delete")+' '+veh.name} title={T2("Delete")}
                      style={{display:"inline-flex",alignItems:"center",justifyContent:"center",gap:6,padding:"7px 11px",borderRadius:10,background:"#FFFFFF",border:`1px solid ${K.cardWarmLine}`,color:K.danger,fontSize:12.5,fontWeight:600,cursor:"pointer",fontFamily:K.fontBody}}>
                      <Icon name="trash" size={15} strokeWidth={1.9}/></button>
                  </div>}
                </div>
              );
            })}
          </div>

          {/* ── Add/Edit Vehicle Modal ── */}
          {showAddVeh&&(()=>{
            const lab={display:"block",fontSize:12,fontWeight:600,color:K.textBody,marginBottom:6};
            const fld={width:"100%",boxSizing:"border-box",padding:"10px 12px",borderRadius:10,border:`1px solid ${K.cardWarmLine}`,fontSize:13.5,color:K.hdrTitle,background:"#FFFFFF",fontFamily:K.fontBody,outline:"none"};
            return (
            <div style={{position:"fixed",top:0,left:0,right:0,bottom:0,background:"rgba(17,28,51,0.45)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:9999,padding:16}} onClick={()=>setShowAddVeh(false)}>
              <div className="td-vehform" role="dialog" aria-modal="true" aria-label={editVehId?T2("Edit Vehicle"):T2("Add Vehicle")}
                style={{background:K.cardWarm,borderRadius:18,padding:"18px 20px 20px",width:380,maxWidth:"100%",border:`1px solid ${K.cardWarmLine}`,boxShadow:K.shadowLift,boxSizing:"border-box"}} onClick={e=>e.stopPropagation()}>
                <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:18}}>
                  <span aria-hidden="true" style={{width:38,height:38,borderRadius:11,flexShrink:0,background:K.brand,color:K.hdrBadgeIcon,display:"flex",alignItems:"center",justifyContent:"center"}}><Icon name="truck" size={18} strokeWidth={1.7}/></span>
                  <div style={{flex:1,...type.pageTitle,fontSize:21,color:K.hdrTitle}}>{editVehId?T2("Edit Vehicle"):T2("Add Vehicle")}</div>
                  <button onClick={()=>setShowAddVeh(false)} aria-label={T2("Close")} className="kh-calnav" style={{width:34,height:34,borderRadius:9,background:"transparent",border:"none",color:K.hdrMeta,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}><Icon name="close" size={18} strokeWidth={2}/></button>
                </div>
                <label style={{display:"block",marginBottom:12}}>
                  <span style={lab}>{T2("Registration / Name")}</span>
                  <input value={vehForm.name} onChange={e=>setVehForm(p=>({...p,name:e.target.value}))} placeholder="DL1LAB 1234" style={fld}/>
                </label>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:12}}>
                  <label>
                    <span style={lab}>{T2("Type")}</span>
                    <select value={vehForm.type} onChange={e=>setVehForm(p=>({...p,type:e.target.value}))} style={fld}>
                      <option value="dry">📦 Dry goods</option>
                      <option value="cold">❄ Refrigerated</option>
                      <option value="quick">⚡ Quick delivery</option>
                    </select>
                  </label>
                  <label>
                    <span style={lab}>{T2("Base Location")}</span>
                    <select value={vehForm.base_location} onChange={e=>setVehForm(p=>({...p,base_location:e.target.value}))} style={fld}>
                      <option value="AP Kitchen">AP Kitchen</option>
                      <option value="AE Kitchen">AE Kitchen</option>
                      <option value="Manaktala">Manaktala</option>
                      <option value="Restro">Restro</option>
                    </select>
                  </label>
                </div>
                <label style={{display:"block",marginBottom:18}}>
                  <span style={lab}>{T2("Notes")}</span>
                  <input value={vehForm.note} onChange={e=>setVehForm(p=>({...p,note:e.target.value}))} placeholder="e.g. 500kg capacity, AC not working" style={fld}/>
                </label>
                <button onClick={saveVehicle} disabled={!vehForm.name.trim()} className={vehForm.name.trim()?"td-press":undefined}
                  style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:8,padding:"12px",borderRadius:12,border:"none",fontSize:14,fontWeight:700,minHeight:44,fontFamily:K.fontBody,
                    background:vehForm.name.trim()?K.brand:"#E9E6DE",color:vehForm.name.trim()?"#FFFFFF":K.textFaint,cursor:vehForm.name.trim()?"pointer":"not-allowed"}}>
                  <Icon name={editVehId?"pencil":"tick"} size={16} strokeWidth={2.1}/>{editVehId?T2("Update Vehicle"):T2("Save Vehicle")}
                </button>
              </div>
            </div>
            );
          })()}
        </div>
      )}


    </div>
  );
}


export { TransportDispatch };
