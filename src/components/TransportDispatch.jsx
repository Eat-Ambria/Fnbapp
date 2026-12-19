// Ambria FnB — Transport & Dispatch
import React, { useState, useRef, useEffect } from "react";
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
      alert('Could not save dispatch update: '+(e.message||e)+'. Reverting.');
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
      alert(T2('This truck has a driver and is already loaded, so it cannot be deleted.'));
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
      alert('Could not remove vehicle assignment: '+(e.message||e)+'. Restoring.');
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
    if(!freeFleet.length){ alert(T2('Every fleet vehicle is already assigned to this event — remove one, or add a vehicle in Fleet.')); return; }
    // Prefer a vehicle that isn't already out on a different event today;
    // only offer to double-book one — with an explicit confirm naming the
    // other event — when every remaining vehicle is already committed
    // elsewhere today. On a fully-committed day, declining the first busy
    // candidate used to just give up — tapping Add Vehicle again offered
    // that identical vehicle with no way to reach any other one. Try each
    // remaining free vehicle in turn instead of stopping at the first.
    const free = freeFleet.find(v=>!vehicleBusyElsewhereToday(v.id, evId, ev?.date));
    const spare = free || freeFleet.find(v=>confirm(v.name+' '+T2('is also assigned to')+' "'+vehicleBusyElsewhereToday(v.id, evId, ev?.date)+'" '+T2('today — assign it here as well?')));
    if(!spare) return;
    patchAsgn(evId, spare.id, { driver:"", dispatch_time:calcDispatch(ev?.time||""), status:"Planning" });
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
      alert('Could not save vehicle: ' + (e.message||e) + '. Please try again.');
    });
  }
  function deleteVehicle(vid) {
    const prevVeh = fleetList.find(v => v.id === vid);
    setFleetList(p => p.filter(v => v.id !== vid));
    dbDelete("vehicles", "id", vid).catch(e => {
      console.error("vehicle delete:", e);
      if (prevVeh) setFleetList(p => p.some(v=>v.id===vid)?p:[...p, prevVeh]);
      alert('Could not delete vehicle: ' + (e.message||e) + '. Restoring.');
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
  const todayVehTotal = todayEvsAll.reduce((n,ev)=>n+((dispatches.find(d=>d.evId===ev.id)||{assignments:[]}).assignments.length),0);

  return (
    <div style={{fontFamily:K.fontBody}}>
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
      <div style={{display:"flex",gap:10,marginBottom:16,paddingBottom:14,borderBottom:`1px solid ${K.cardWarmLine}`}}>
        {[{v:"todayplan",l:T2("Today's Plan"),i:"calendarDays"},{v:"fleet",l:T2("Fleet"),i:"truck"}].filter(t=>transportTabVisible(t.v)).map(t=>{const on=activeTab===t.v;return(
          <button key={t.v} onClick={()=>setActiveTab(t.v)} className={on?undefined:"kh-calnav"}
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
              <div style={{...cardS,display:"flex",alignItems:"center",gap:24,flexWrap:"wrap",padding:"16px 22px",marginBottom:14,borderLeft:`4px solid ${K.gold}`}}>
                <div style={{width:84,flexShrink:0,borderRadius:12,overflow:"hidden",textAlign:"center",background:"#FBF6EC",border:`1px solid ${K.goldSoft}`,boxShadow:K.shadowCard}}>
                  <div style={{background:"#B98A3E",color:"#FFFFFF",fontSize:12,fontWeight:700,letterSpacing:1,padding:"5px 0"}}>{monShort}</div>
                  <div style={{...type.pageTitle,fontSize:30,fontWeight:700,color:K.hdrTitle,lineHeight:1.2,paddingTop:4}}>{ed||""}</div>
                  <div style={{fontSize:11,fontWeight:700,color:K.hdrMeta,letterSpacing:.6,paddingBottom:8}}>{dayCap}</div>
                </div>
                <div style={{flex:"1 1 340px",minWidth:0}}>
                  <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                    <span style={{...type.pageTitle,fontSize:28,fontWeight:700,color:K.hdrTitle,lineHeight:1.15}}>{ev.guest}</span>
                    {isLms&&<span style={{padding:"3px 10px",borderRadius:7,background:"#E6EEFB",color:"#1B5EAB",fontSize:12,fontWeight:700}}>LMS</span>}
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:8,marginTop:6,fontSize:14,color:K.textBody}}>
                    <Icon name="building" size={16} strokeWidth={1.8}/>
                    {ev.venue==="Outdoor Catering (ODC)"&&ev.odc_location?<span><b style={{color:C.purple}}>{ev.odc_location}</b>{ev.odc_address?" · "+ev.odc_address:""}</span>:ev.venue}
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:18,marginTop:10,flexWrap:"wrap",fontSize:14,color:K.hdrTitle}}>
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
                <div style={{flex:"1 1 260px",display:"flex",alignItems:"center",flexWrap:"wrap",gap:26,paddingLeft:24,borderLeft:`1px solid ${K.cardWarmLine}`,minHeight:64}}>
                  <div style={{flex:1,minWidth:150}}>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <span style={{color:"#B98A3E",display:"flex"}}><Icon name="utensils" size={22} strokeWidth={1.8}/></span>
                      <div>
                        <div style={{fontSize:11,fontWeight:700,color:K.hdrMeta,textTransform:"uppercase",letterSpacing:.6}}>{T2("Dishes")}</div>
                        <div style={{fontSize:15,fontWeight:700,color:K.hdrTitle}}>{readyDishes}/{totalDishes} {T2("ready")}</div>
                      </div>
                    </div>
                    <div style={{height:7,borderRadius:99,background:"#E9E6DE",marginTop:8,overflow:"hidden"}}>
                      <div style={{height:"100%",width:readyPct+"%",borderRadius:99,background:readyPct===100?K.ok:K.brand,transition:"width .4s"}}/>
                    </div>
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:10,paddingLeft:24,borderLeft:`1px solid ${K.cardWarmLine}`}}>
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
              <div style={{...cardS,padding:"16px 18px",marginBottom:14}}>
                {(()=>{
                  // From dispatchRows, not dispatch.assignments — see addVehicle's
                  // own comment: assignments excludes a tombstoned ('Removed')
                  // auto vehicle, which would make this button look enabled
                  // right after a removal even though addVehicle would still
                  // correctly refuse to pick that same vehicle back up.
                  const usedVehIds = new Set(dispatchRows.filter(r=>r.event_id===ev.id).map(r=>r.vehicle_id));
                  const hasSpareVeh = fleetList.some(v=>!usedVehIds.has(v.id));
                  return (
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:12,...eyebrow}}><Icon name="truck" size={20} strokeWidth={1.8}/>{T2("Dispatch Plan")}</span>
                  <button onClick={()=>addVehicle(ev.id)} disabled={!hasSpareVeh} className={hasSpareVeh?"kh-hovercard":undefined}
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
                    its own row. 280px still fits every field at a readable
                    width and is narrow enough that one card alone fits on
                    phone. */}
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill, minmax(280px, 1fr))",gap:16,maxWidth:dispatch.assignments.length<3?900:"none"}}>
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
                      <div key={asgn.vehicleId} style={{borderRadius:14,background:"#FBFAF6",border:`1px solid ${K.cardWarmLine}`,padding:"14px 14px 12px"}}>
                        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:12}}>
                          <span style={{width:32,height:32,borderRadius:"50%",flexShrink:0,background:"#EEF0EA",color:K.hdrTitle,fontSize:13.5,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center"}}>{ai+1}</span>
                          <span style={{color:K.hdrTitle,display:"flex"}}><Icon name="truck" size={20} strokeWidth={1.8}/></span>
                          <select value={asgn.vehicleId} onChange={e=>{
                            const newVid = e.target.value;
                            if(newVid===asgn.vehicleId) return;
                            // This is a controlled <select> — the browser already shows
                            // newVid in the DOM the instant the user picks it, before
                            // this handler runs. Bailing out below with no state change
                            // left the dropdown visually showing the unconfirmed/rejected
                            // vehicle until some unrelated re-render happened to correct
                            // it. Snap it back to the real value on every early return.
                            if(takenElsewhere[newVid]){ e.target.value=asgn.vehicleId; return; } // stale option list (e.g. a realtime update just assigned it) — ignore
                            if(busyOtherEvent[newVid] && !confirm(T2('This vehicle is also assigned to')+' "'+busyOtherEvent[newVid]+'" '+T2('today — assign it here as well?'))){ e.target.value=asgn.vehicleId; return; }
                            // Swapping which truck fills this slot is a new assignment
                            // identity (vehicleId is the DB key) — carry over the plan
                            // (driver/time) but reset physical status, since the new
                            // truck hasn't actually been loaded yet.
                            removeAsgn(ev.id, asgn.vehicleId);
                            patchAsgn(ev.id, newVid, { driver:asgn.driver, dispatch_time:asgn.dispatchTime, status:"Planning" });
                          }} disabled={locked} title={locked?T2('Locked — driver is filled and the truck is loaded'):undefined}
                            style={{...inp,flex:1,minWidth:0,width:"auto",fontWeight:600,padding:"8px 10px",...(locked?{opacity:0.7,cursor:"not-allowed"}:null)}}>
                            {fleetList.some(fv=>fv.id===asgn.vehicleId) ? null : <option value={asgn.vehicleId}>{asgn.vehicleId}</option>}
                            {fleetList.map(fv=><option key={fv.id} value={fv.id} disabled={!!takenElsewhere[fv.id]}>{fv.name}{takenElsewhere[fv.id]?(' — '+T2('in slot')+' '+takenElsewhere[fv.id]):(busyOtherEvent[fv.id]?(' — '+T2('also on')+' '+busyOtherEvent[fv.id]+' '+T2('today')):'')}</option>)}
                          </select>
                          <span style={{padding:"7px 16px",borderRadius:8,fontSize:12.5,fontWeight:600,whiteSpace:"nowrap",
                            background:done?K.okBg:asgn.status==="Loaded"?K.warnBg:"#E7EEE5",color:done?K.ok:asgn.status==="Loaded"?K.warn:K.brandText}}>{T2(asgn.status)}</span>
                          <button onClick={()=>{ if(!locked) removeAsgn(ev.id, asgn.vehicleId); }} disabled={locked}
                            title={locked?T2("Locked — driver is filled and the truck is loaded, so it cannot be deleted"):T2("Remove")}
                            style={{width:30,height:30,borderRadius:8,flexShrink:0,background:locked?"#EFEDE6":"#FBEDEA",border:"none",color:locked?K.textFaint:K.danger,cursor:locked?"not-allowed":"pointer",display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>
                            <Icon name={locked?"lock":"close"} size={14} strokeWidth={2.2}/>
                          </button>
                        </div>
                        <div style={{display:"grid",gridTemplateColumns:"1.4fr 1fr",gap:10,marginBottom:10}}>
                          <label><span style={lbl}>{T2("Driver")}</span>
                            <DraftInput value={asgn.driver} placeholder={T2("Driver")} onCommit={v=>{
                              updAsgn(ev.id, asgn.vehicleId, "driver", v);
                            }} style={inp}/></label>
                          <label><span style={lbl}>{T2("Departure time")}</span>
                            <input type="time" value={asgn.dispatchTime} onChange={e=>{updAsgn(ev.id,asgn.vehicleId,"dispatchTime",e.target.value);}} style={inp}/></label>
                        </div>
                        <div title={loc.at+(loc.dest?" → "+loc.dest:"")}
                          style={{display:"flex",alignItems:"center",gap:10,padding:"7px 10px",borderRadius:9,background:"#F1EFE9",fontSize:12.5,color:K.textBody,marginBottom:10,overflow:"hidden",whiteSpace:"nowrap"}}>
                          <span style={{color:K.hdrMeta}}>{T2("Route")}</span>
                          <span style={{color:"#B98A3E",display:"flex"}}><Icon name="building" size={14} strokeWidth={1.9}/></span>
                          <span>{loc.at}</span>
                          {loc.dest&&<><span style={{color:K.hdrTitle,fontWeight:700}}>→</span><span style={{overflow:"hidden",textOverflow:"ellipsis"}}>{loc.dest}</span></>}
                        </div>
                        {label&&(
                          <button disabled={!can} onClick={()=>advanceStatus(ev.id,asgn)} className={can?"kh-hovercard":undefined}
                            style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:10,padding:"11px",borderRadius:10,fontSize:14,fontWeight:700,border:"none",marginBottom:8,
                              cursor:can?"pointer":"not-allowed",background:can?K.brand:"#E9E6DE",color:can?"#FFFFFF":K.textFaint,fontFamily:K.fontBody}}>
                            <Icon name={asgn.status==="Planning"?"box":asgn.status==="Loaded"?"truck":asgn.status==="Dispatched"?"building":"check"} size={17} strokeWidth={1.9}/>
                            {label.replace(/^\S+\s/,"")}
                          </button>
                        )}
                        {asgn.status==="Unloaded"&&<div style={{textAlign:"center",fontSize:13,fontWeight:700,color:K.ok,padding:"8px 0"}}>✓ {T2("Complete")}</div>}
                        {!can&&asgn.status==="Loaded"&&!asgn.driver&&<div style={{fontSize:11.5,color:K.warn,marginBottom:8,fontWeight:600}}>⚠ {T2("Assign a driver first")}</div>}
                        <button onClick={()=>setChallanFor({evId:ev.id,vehicleId:asgn.vehicleId})} className="kh-calnav"
                          style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:10,padding:"10px",borderRadius:10,fontSize:14,fontWeight:700,cursor:"pointer",
                            background:"#FFFFFF",color:K.hdrTitle,border:`1px solid ${K.cardWarmLine}`,fontFamily:K.fontBody}}>
                          <Icon name="fileText" size={17} strokeWidth={1.8}/>{T2("Challan")} ({loadedCount})
                        </button>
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
              <div style={{...cardS,padding:"16px 18px"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:12,...eyebrow}}><Icon name="utensils" size={20} strokeWidth={1.8}/>{T2("Ready for Transport")}</span>
                  <span style={{fontSize:14,fontWeight:700,color:totalDishes>0&&readyDishes===totalDishes?K.ok:K.hdrTitle}}>{readyDishes}/{totalDishes} {T2("ready")}</span>
                </div>

                {stationsMeta.length>0&&(
                  <div style={{display:"flex",flexWrap:"wrap",gap:10,marginBottom:12}}>
                    {stationsMeta.map(st=>{
                      const secKey=ev.id+"_"+st.sec;
                      const open = tdSecOpen[secKey]!==undefined?tdSecOpen[secKey]:!st.allDone;
                      return (
                        <button key={st.sec} onClick={()=>toggleSecOpen(secKey,open)} className="kh-calnav"
                          style={{display:"inline-flex",alignItems:"center",gap:9,padding:"7px 16px",borderRadius:999,cursor:"pointer",fontFamily:K.fontBody,
                            background:st.allDone?K.okBg:"#FFFFFF",border:`1px solid ${st.allDone?K.okBorder:st.sent>0?st.color:K.cardWarmLine}`,
                            fontSize:13,fontWeight:600,color:st.allDone?K.ok:K.textBody}}>
                          <span style={{fontSize:14}}>{st.icon}</span>{st.name} {st.allDone?"✓ ":""}{st.sent}/{st.total}
                          {!st.onCurrentMenu && <span style={{fontSize:10,fontWeight:700,color:K.warn,marginLeft:2}} title={T2("This station's dishes are no longer on the current menu, but rows already sent for it still exist")}>⚠ {T2("not on current menu")}</span>}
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
                      <div key={st.sec} onClick={()=>toggleSecOpen(secKey,open)}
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
                      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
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
                              <div onClick={()=>cycleRowStatus(row.id)}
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
                  <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",padding:"10px 14px",borderRadius:12,background:"#F1EFE9",fontSize:12.5,color:K.textBody}}>
                    {startedStations.length===0&&(
                      <span style={{display:"inline-flex",alignItems:"center",gap:8}}>
                        <span style={{width:18,height:18,borderRadius:"50%",border:`1.5px solid ${K.hdrMeta}`,color:K.hdrMeta,fontSize:11,fontWeight:700,display:"inline-flex",alignItems:"center",justifyContent:"center"}}>i</span>
                        {T2("Nothing sent from Kitchen Hub yet — dishes appear here once a station is sent to transport.")}
                      </span>
                    )}
                    {notStartedStations.length>0&&(
                      <span style={{marginLeft:"auto",display:"inline-flex",alignItems:"center",gap:8}}>
                        <span style={{letterSpacing:2}}>{notStartedStations.map(s=>s.icon).join("")}</span>
                        {T2("Still cooking")}: {notStartedStations.slice(0,3).map(s=>s.name).join(", ")}{notStartedStations.length>3?` +${notStartedStations.length-3} ${T2("more")}`:""}
                      </span>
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
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))",gap:14,marginBottom:18}}>
              {[{i:"truck",n:fleetList.length,l:T2("Vehicles in fleet"),bg:"#E7EEE9",fg:K.brand},
                {i:"calendar",n:safeEvs.length,l:T2("Total events"),bg:"#F6EADB",fg:"#B98A3E"},
                {i:"calendarDays",n:todayEvs.length,l:T2("Today's events"),bg:"#E7EEE9",fg:K.brand},
                {i:"utensils",n:todayDishTotal,l:todayEvs.length===1?T2("Total dishes (this event)"):T2("Total dishes (today)"),bg:"#F6EADB",fg:"#B98A3E"},
                {i:"truck",n:todayVehTotal,l:T2("Vehicles assigned"),bg:"#E7EEE9",fg:K.brand}].map(t=>(
                <div key={t.l} style={{...cardS,borderRadius:16,display:"flex",alignItems:"center",gap:14,padding:"14px 16px"}}>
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
                <button onClick={()=>window.print()} style={{flex:1,padding:"10px",borderRadius:8,background:C.wine,color:"#fff",border:"none",fontWeight:700,cursor:"pointer"}}>🖨 {T2("Print")}</button>
                <button onClick={()=>setChallanFor(null)} style={{flex:1,padding:"10px",borderRadius:8,background:"#eee",border:"none",fontWeight:700,cursor:"pointer",color:"#333"}}>{T2("Close")}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── FLEET MANAGEMENT TAB ── */}
      {activeTab==="fleet"&&(
        <div>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
            <div>
              <div style={{fontSize:16,fontWeight:700,color:C.text,fontFamily:"var(--font-display)"}}>🚛 {T2("Fleet Management")}</div>
              <div style={{fontSize:12,color:C.muted,marginTop:2}}>{fleetList.length} {T2("vehicles")}, {fleetList.filter(v=>{var loc=getVehicleLocation(v.id);return loc.status!=="At Base";}).length} {T2("active today")}</div>
            </div>
            {isAdmin&&<button onClick={()=>{setVehForm({id:"",name:"",icon:"🚛",type:"dry",note:"",base_location:"AP Kitchen"});setEditVehId(null);setShowAddVeh(true);}} style={{padding:"8px 16px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:700,cursor:"pointer",minHeight:36}}>+ {T2("Add Vehicle")}</button>}
          </div>

          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))",gap:10}}>
            {fleetList.map(veh=>{
              var loc=getVehicleLocation(veh.id);
              var borderColor=loc.color||"#888";
              return(
                <div key={veh.id} style={{background:C.surface,borderRadius:10,padding:"12px 14px",borderLeft:`3px solid ${borderColor}`,border:`1px solid ${C.border}`,borderLeftWidth:3,borderLeftColor:borderColor}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div style={{fontSize:14,fontWeight:700,color:C.text}}>{veh.icon} {veh.name}</div>
                    <span style={{fontSize:11,padding:"2px 8px",borderRadius:12,background:loc.status==="At Venue"?C.greenBg:loc.status==="En Route"?"#E6F1FB":loc.status==="Loaded"||loc.status==="Planning"?C.amberBg:C.bg,
                      color:loc.status==="At Venue"?C.green:loc.status==="En Route"?"#185FA5":loc.status==="Loaded"||loc.status==="Planning"?C.amber:C.muted,fontWeight:600}}>{loc.status}</span>
                  </div>
                  <div style={{fontSize:12,color:C.muted,marginTop:2}}>{veh.type==="cold"?"❄ Refrigerated":veh.type==="quick"?"⚡ Quick delivery":"📦 Dry goods"}{veh.note?" · "+veh.note:""}</div>
                  <div style={{display:"flex",gap:8,marginTop:8,flexWrap:"wrap"}}>
                    {loc.driver&&<span style={{fontSize:11,color:C.muted}}>👤 {loc.driver}</span>}
                    <span style={{fontSize:11,color:C.muted}}>📍 {loc.at}</span>
                    {loc.dest&&<><span style={{fontSize:11,color:C.faint}}>→</span><span style={{fontSize:11,color:C.muted}}>🎯 {loc.dest}</span></>}
                    {loc.time&&<span style={{fontSize:11,color:C.muted}}>🕐 {loc.time}</span>}
                  </div>
                  {isAdmin&&<div style={{display:"flex",gap:6,marginTop:8}}>
                    <button onClick={()=>{setVehForm({id:veh.id,name:veh.name,icon:veh.icon||"🚛",type:veh.type||"dry",note:veh.note||"",base_location:veh.base_location||"AP Kitchen"});setEditVehId(veh.id);setShowAddVeh(true);}}
                      className="kh-tapmin"
                      style={{padding:"4px 10px",borderRadius:8,background:C.bg,border:`1px solid ${C.border}`,color:C.muted,fontSize:11,cursor:"pointer"}}>✏ {T2("Edit")}</button>
                    <button onClick={()=>{if(confirm(T2("Delete")+' '+veh.name+'?'))deleteVehicle(veh.id);}}
                      className="kh-tapmin"
                      style={{padding:"4px 10px",borderRadius:8,background:C.redBg,border:`1px solid ${C.redBorder}`,color:C.red,fontSize:11,cursor:"pointer"}}>🗑</button>
                  </div>}
                </div>
              );
            })}
          </div>

          {/* ── Add/Edit Vehicle Modal ── */}
          {showAddVeh&&(
            <div style={{position:"fixed",top:0,left:0,right:0,bottom:0,background:"rgba(0,0,0,0.4)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:9999}} onClick={()=>setShowAddVeh(false)}>
              <div style={{background:C.surface,borderRadius:14,padding:"20px 24px",width:340,maxWidth:"90vw",border:`1px solid ${C.border}`}} onClick={e=>e.stopPropagation()}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
                  <div style={{fontSize:16,fontWeight:700,color:C.text}}>{editVehId?T2("Edit Vehicle"):T2("Add Vehicle")}</div>
                  <button onClick={()=>setShowAddVeh(false)} style={{background:"none",border:"none",fontSize:18,color:C.muted,cursor:"pointer"}}>✕</button>
                </div>
                <div style={{marginBottom:12}}>
                  <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>{T2("Registration / Name")}</div>
                  <input value={vehForm.name} onChange={e=>setVehForm(p=>({...p,name:e.target.value}))} placeholder="DL1LAB 1234"
                    style={{width:"100%",padding:"10px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg,boxSizing:"border-box"}}/>
                </div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:12}}>
                  <div>
                    <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>{T2("Type")}</div>
                    <select value={vehForm.type} onChange={e=>setVehForm(p=>({...p,type:e.target.value}))}
                      style={{width:"100%",padding:"10px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg}}>
                      <option value="dry">📦 Dry goods</option>
                      <option value="cold">❄ Refrigerated</option>
                      <option value="quick">⚡ Quick delivery</option>
                    </select>
                  </div>
                  <div>
                    <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>{T2("Base Location")}</div>
                    <select value={vehForm.base_location} onChange={e=>setVehForm(p=>({...p,base_location:e.target.value}))}
                      style={{width:"100%",padding:"10px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg}}>
                      <option value="AP Kitchen">AP Kitchen</option>
                      <option value="AE Kitchen">AE Kitchen</option>
                      <option value="Manaktala">Manaktala</option>
                      <option value="Restro">Restro</option>
                    </select>
                  </div>
                </div>
                <div style={{marginBottom:16}}>
                  <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>{T2("Notes")}</div>
                  <input value={vehForm.note} onChange={e=>setVehForm(p=>({...p,note:e.target.value}))} placeholder="e.g. 500kg capacity, AC not working"
                    style={{width:"100%",padding:"10px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg,boxSizing:"border-box"}}/>
                </div>
                <button onClick={saveVehicle} style={{width:"100%",padding:"12px",borderRadius:10,background:C.green,color:"#fff",border:"none",fontSize:13,fontWeight:700,cursor:"pointer",minHeight:44}}>
                  {editVehId?"✏ "+T2("Update Vehicle"):"✅ "+T2("Save Vehicle")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}


    </div>
  );
}


export { TransportDispatch };
