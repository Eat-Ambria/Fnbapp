// Ambria FnB — Team Hub
import React, { useState, useRef, useEffect } from "react";
import { supabase } from '../lib/supabase.js';
import { fetchAllRows } from '../lib/db.js';
import { C, ALL_DEPARTMENTS, SECTION_META, OUTSIDE_VENDORS, TEAM_DEPTS } from '../data/constants.js';
import { T } from '../data/translations.js';
import { TODAY, CUR_YEAR, safeArr, safePct, uploadStaffPhoto, transliterateName } from '../utils/helpers.js';
import { yrsOfService, EVENT_VENUES } from '../data/staffData.js';
import { Avatar, Card, Btn, Chip, STag, DonutChart } from './SharedUI.jsx';
import { K } from '../utils/theme.js';
import { KTabs } from './KitchenUI.jsx';
import { dbUpsert } from '../lib/db.js';
import { hasPermission, getScreenAccess } from '../data/permissions.js';
import { RECIPE_DB } from '../data/recipeData.js';

function TeamHub({empDb,setEmpDb,events,lang="en",activeDept,currentUser=null,syncToServer=null}) {
  const [tab,setTab]             = useState("chefs");
  const T2 = s => T(s, lang);

  // Access Manager's granular sub-tab override for the "team" screen — see
  // KitchenHub.jsx's kitchenTabOverride for the identical pattern. Only
  // hides a tab when an admin has explicitly set an override that excludes
  // it; a plain full-access role (today's default for everyone) leaves both
  // tabs visible exactly as before. Edit-vs-view enforcement inside each tab
  // isn't wired up yet — visibility only, for now.
  const teamScreenAccess = getScreenAccess(currentUser, 'team');
  const teamTabVisible = (tabKey) => teamScreenAccess.level !== 'partial' || (teamScreenAccess.tabs[tabKey] || 'none') !== 'none';
  // Depend on the precise "is the current tab still visible" boolean, not
  // just teamScreenAccess.level — a live edit that stays 'partial' before
  // and after (e.g. swapping which specific tab is excluded) still needs to
  // re-fire this, which a level-only dependency would miss.
  const isCurrentTeamTabVisible = teamTabVisible(tab);
  useEffect(function() {
    if (!isCurrentTeamTabVisible) setTab(teamTabVisible('chefs') ? 'chefs' : 'directory');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCurrentTeamTabVisible]);

  // Department-to-section mapping for filtering
  const DEPT_SECTIONS_MAP = React.useMemo(function(){
    var map={};
    (TEAM_DEPTS||[]).forEach(function(d){ map[d.id] = d.sections || []; });
    return map;
  }, [TEAM_DEPTS.length]);
  // Reverse lookup: section name → team_department id (for auto-deriving dept on add)
  const SECTION_TO_DEPT = React.useMemo(function(){
    var m={};
    (TEAM_DEPTS||[]).forEach(function(d){
      (d.sections||[]).forEach(function(sec){ m[sec] = d.id; });
    });
    return m;
  }, [TEAM_DEPTS.length]);
  const KITCHEN_SECTIONS = DEPT_SECTIONS_MAP.kitchen || [];
  // Admins are cross-dept — never scope their view by activeDept.
  // Section heads / dept managers stay scoped to their sidebar dept.
  const deptSections = (currentUser?.role === 'admin') ? null : (activeDept && DEPT_SECTIONS_MAP[activeDept] ? DEPT_SECTIONS_MAP[activeDept] : null);

  const [secFilter,setSecFilter] = useState("All");
  const [vendorOrders,setVendorOrders] = useState([]);
  const [vendorSubTab,setVendorSubTab] = useState("book");
  const [bookingForm,setBookingForm]   = useState({vendorId:"",vendorName:"",eventId:"",eventName:"",venue:"",date:"",time:"",endTime:"",pax:"",staffReqs:{},notes:""});
  const [editingOrderId,setEditingOrderId] = useState(null); // which order is vendor editing
  const [showAddStaff,setShowAddStaff] = useState(false);
  const [newStaffForm,setNewStaffForm] = useState({name:"",section:"Beverages",role:"staff"});
  const [dirSearch,setDirSearch] = useState("");
  const [dirFilter,setDirFilter] = useState("All");
  const [showAddEmp,setShowAddEmp] = useState(false);
  // A staff member's PIN is now the password on their linked Supabase Auth
  // account -- never readable back through any API, to anyone, regardless
  // of privilege. "Show PINs" is gone; resetPinTarget drives a blind
  // "set a new PIN" prompt instead (see resetStaffPin below), same pattern
  // as Access Manager's equivalent feature.
  const [resetPinTarget,setResetPinTarget] = useState(null); // {staff_id,name} | null
  const [resetPinValue,setResetPinValue] = useState("");
  const [resetPinError,setResetPinError] = useState("");
  const [resetPinBusy,setResetPinBusy] = useState(false);
  async function resetStaffPin(){
    if(!resetPinTarget) return;
    var next = resetPinValue.trim();
    // Exactly 4 -- the login input itself caps entry at 4 digits, so a
    // longer PIN set here could never actually be typed back in at login.
    if(!/^\d{4}$/.test(next)){ setResetPinError("PIN must be 4 digits."); return; }
    setResetPinBusy(true); setResetPinError("");
    var resp = await supabase.functions.invoke('admin-staff-auth', { body:{ action:'reset_pin', staff_id: resetPinTarget.staff_id, new_pin: next } }).catch(function(e){ return {error:e}; });
    setResetPinBusy(false);
    if(resp.error || !resp.data || !resp.data.ok){
      setResetPinError("Could not reset PIN: " + ((resp.data&&resp.data.reason)||(resp.error&&resp.error.message)||'unknown error'));
      return;
    }
    setResetPinTarget(null);
    setResetPinValue("");
  }
  const [selEmp,setSelEmp]       = useState(null);
  const [editEmpForm,setEditEmpForm] = useState(null);
  const [deleteConfirm,setDeleteConfirm] = useState(null);
  const [newEmpForm,setNewEmpForm] = useState({name:"",name_hi:"",section:"",section_hi:"",role:"staff",pin:"0000",joining:TODAY,active:true});
  const [editPhotoFile,setEditPhotoFile] = useState(null);
  const [editPhotoPreview,setEditPhotoPreview] = useState(null);
  const [addPhotoFile,setAddPhotoFile] = useState(null);
  const [addPhotoPreview,setAddPhotoPreview] = useState(null);
  const [photoUploading,setPhotoUploading] = useState(false);
  const [sectionHiMap,setSectionHiMap] = useState({});
  useEffect(function(){
    var mounted = true;
    (async function(){
      if (!supabase) return;
      var res = await supabase.from('team_sections').select('name, label_hi');
      if (res.error || !res.data || !mounted) return;
      var map = {};
      res.data.forEach(function(r){ if (r.name && r.label_hi) map[r.name] = r.label_hi; });
      setSectionHiMap(map);
    })();
    return function(){ mounted = false; };
  }, []);

  // Computed — filtered by active department. Supabase is the sole source of truth.
  const allEmpDb = safeArr(empDb).filter(function(s){
    return s.is_active !== false && s.role !== 'kiosk_gate' && !(s.role||'').startsWith('section_');
  });
  const deptStaffList = deptSections ? allEmpDb.filter(e=>deptSections.includes(e.section)) : allEmpDb;
  const deptEmpDb = deptStaffList;
  const deptStaffIds = new Set(deptStaffList.map(s=>String(s.staff_id||s.id||'')));
  const allSecs    = deptSections ? ["All",...deptSections] : ["All",...ALL_DEPARTMENTS];
  const totalActive = safeArr(empDb).filter(function(s){return s.is_active!==false && s.role!=='kiosk_gate' && !s.role?.startsWith('section_');}).length;
  const dirFiltered = deptEmpDb.filter(e=>{
    const ms = dirFilter==="All"||e.section===dirFilter||e.role===dirFilter;
    const mt = !dirSearch.trim()||(e.name||'').toLowerCase().includes(dirSearch.toLowerCase())||(e.id||e.staff_id||e.staffListId||'').toLowerCase().includes(dirSearch.toLowerCase());
    return ms&&mt;
  });

  // Employee helpers
  function openAddForm(){
    var defSec = (deptSections && deptSections.length>0 && deptSections.length===1) ? deptSections[0] : "";
    setNewEmpForm({name:"",name_hi:"",section:defSec,section_hi:(sectionHiMap[defSec]||""),role:"staff",pin:"0000",joining:TODAY,active:true});
    setAddPhotoFile(null);
    setAddPhotoPreview(null);
    setShowAddEmp(true);
  }
  async function addEmployee(){
    if(!newEmpForm.name.trim()) { alert("Please enter a name"); return; }
    if(!newEmpForm.section) { alert("Please pick a section"); return; }
    // Validate before creating anything -- catching this only after the
    // staff row already exists (the edge function's own validation) would
    // leave a half-created staff member with no login until someone
    // notices, deletes, and re-adds them.
    if(!/^\d{4}$/.test(newEmpForm.pin||"")) { alert("PIN must be 4 digits."); return; }
    var dept = SECTION_TO_DEPT[newEmpForm.section] || null;
    if(!dept) { alert("Section '"+newEmpForm.section+"' is not mapped to any department. Check team_sections table."); return; }
    const newId="STF-"+Date.now();
    var photo_url = null;
    if (addPhotoFile) {
      setPhotoUploading(true);
      photo_url = await uploadStaffPhoto(supabase, newId, addPhotoFile);
      setPhotoUploading(false);
    }
    const record = {...newEmpForm, dept:dept, id:newId, staff_id:newId, staffListId:newId, is_active:true, active:true};
    if (photo_url) record.photo_url = photo_url;
    const pinForNewAccount = newEmpForm.pin;
    setEmpDb(p=>[...p,record]);
    try{
      if(syncToServer) await syncToServer('upsert',record);
    }catch(e){
      console.error('[addEmployee]',e);
      alert('Failed to save new staff: '+(e.message||e));
      setEmpDb(p=>p.filter(r=>(r.id||r.staff_id||r.staffListId)!==newId));
      return;
    }
    // The staff row exists now; this provisions the matching login (a
    // Supabase Auth account) -- needs the service role, so it's the one
    // thing here that goes through an edge function instead of a plain
    // dbUpsert. If THIS fails, the staff row still exists (visible in the
    // directory, so the gap is discoverable) but nobody can log in as them yet.
    const authResp = await supabase.functions.invoke('admin-staff-auth', { body:{ action:'create', staff_id: newId, pin: pinForNewAccount } }).catch(e=>({error:e}));
    if(authResp.error || !authResp.data?.ok){
      alert('Staff record created, but login setup failed: '+(authResp.data?.reason||authResp.error?.message||'unknown error')+'. Delete this employee and add them again to retry.');
    } else {
      setEmpDb(p=>p.map(r=>(r.id||r.staff_id||r.staffListId)===newId?{...r,auth_user_id:authResp.data.auth_user_id}:r));
    }
    setNewEmpForm({name:"",name_hi:"",section:"",section_hi:"",role:"staff",pin:"0000",joining:TODAY,active:true});
    setAddPhotoFile(null);
    setAddPhotoPreview(null);
    setShowAddEmp(false);
  }
  const [hiBackfillState, setHiBackfillState] = useState('idle');
  async function backfillHindiNames(){
    var toUpdate = safeArr(empDb).filter(function(e){
      return e.is_active !== false && e.name && (!e.name_hi || e.name_hi === '');
    });
    if (toUpdate.length === 0) { alert('All active staff already have Hindi names.'); return; }
    // Preflight: verify Sanscript is loaded (async import may not be ready)
    var probe = transliterateName('Ram');
    if (!probe) {
      await new Promise(function(r){ setTimeout(r, 800); });
      probe = transliterateName('Ram');
    }
    if (!probe) {
      alert('Hindi transliteration library not loaded yet. Please reload the page and try again in a few seconds.');
      return;
    }
    if (!window.confirm('Backfill Hindi names for ' + toUpdate.length + ' staff? This transliterates from English using Sanscript. You can edit any incorrect ones individually after.')) return;
    setHiBackfillState('running');
    var ok = 0, fail = 0;
    for (var i = 0; i < toUpdate.length; i++) {
      var s = toUpdate[i];
      var sid = s.staff_id || s.staffListId || s.id;
      var patch = {name_hi: transliterateName(s.name)};
      if (!s.section_hi && s.section && sectionHiMap[s.section]) patch.section_hi = sectionHiMap[s.section];
      try {
        setEmpDb(function(prev){ return prev.map(function(e){
          var eid = e.staff_id || e.staffListId || e.id;
          return eid === sid ? {...e, ...patch} : e;
        }); });
        if (syncToServer) await syncToServer('upsert', {...s, ...patch});
        ok++;
      } catch(e) { console.error('[backfillHindiNames]', sid, e); fail++; }
    }
    setHiBackfillState('idle');
    alert('✅ Backfilled Hindi names for ' + ok + ' staff.' + (fail>0 ? ' Failed: '+fail : ''));
  }

  async function saveEmpEdit(){
    if(!editEmpForm||!selEmp) return;
    var sid = selEmp.staff_id||selEmp.staffListId||selEmp.id;
    var patch = {...editEmpForm};
    // No pin field in this form at all anymore -- PIN resets go through the
    // separate "🔑 PIN" button (resetStaffPin), which calls admin-staff-auth
    // since that's the only thing allowed to touch a Supabase Auth password.
    if (editPhotoFile) {
      setPhotoUploading(true);
      var url = await uploadStaffPhoto(supabase, sid, editPhotoFile);
      setPhotoUploading(false);
      if (url) patch.photo_url = url;
    }
    // Merge the edited fields onto the LIVE row, not the snapshot the modal
    // opened with -- selEmp goes stale the moment another device changes
    // this staff member's PIN/role/permissions while the modal sits open,
    // and syncStaff sends a full-row upsert, so merging onto a stale
    // snapshot would silently overwrite that concurrent change.
    var liveEmp = empDb.find(e=>(e.id||e.staff_id||e.staffListId)===sid) || selEmp;
    const updated = {...liveEmp,...patch};
    setEmpDb(p=>p.map(e=>{
      var eid = e.id||e.staff_id||e.staffListId;
      return eid===sid?{...e,...patch}:e;
    }));
    if(syncToServer) syncToServer('upsert',updated).catch(e=>{console.error('[saveEmpEdit]',e);alert('Failed to save staff change: '+(e.message||e));});
    setSelEmp(null);setEditEmpForm(null);setEditPhotoFile(null);setEditPhotoPreview(null);
  }
  function deleteEmployee(){
    if(!deleteConfirm) return;
    var did = deleteConfirm.id||deleteConfirm.staff_id||deleteConfirm.staffListId;
    setEmpDb(p=>p.filter(e=>(e.id||e.staff_id||e.staffListId)!==did));
    if(syncToServer) syncToServer('delete',deleteConfirm).catch(e=>{console.error('[deleteEmployee]',e);alert('Failed to delete staff: '+(e.message||e));});
    // Clean up the linked Supabase Auth account too -- a leftover one would
    // block ever re-adding a staff member under this same staff_id later
    // (the synthetic email would already be taken).
    if(deleteConfirm.auth_user_id) supabase.functions.invoke('admin-staff-auth', { body:{ action:'delete', auth_user_id: deleteConfirm.auth_user_id } }).catch(e=>console.error('[deleteEmployee] auth cleanup failed:',e));
    setDeleteConfirm(null);
  }

  // Icons, not emoji — same set the rest of the app uses.
  const TABS = [
    {id:"chefs",      l:"Outside Staff & Vendors",  icon:"contact"},
    {id:"directory",  l:"Team",                     icon:"users"},
  ];

  return (
    <div>

      {/* The shell's own header plate above already shows "Team" + today's date
          (App.jsx), so this screen no longer repeats that — just the one fact
          the shell doesn't carry. */}
      <div style={{fontSize:12.5,color:K.hdrMeta,marginBottom:10,fontVariantNumeric:"tabular-nums"}}>
        <b style={{color:K.hdrMetaStrong,fontWeight:700}}>{totalActive}</b> {T2("active staff")}
      </div>

      {/* Tab bar — the shared ivory tray with a solid deep-green active pill,
          same as Kitchen Hub. */}
      <div className="kh-scope">
        <KTabs items={TABS.filter(t=>teamTabVisible(t.id)).map(t=>({v:t.id,l:T2(t.l),icon:t.icon}))} value={tab} onChange={setTab}/>
      </div>


      {/* ── OUTSIDE STAFF & VENDORS ── */}
      {tab==="chefs" && (
        <div>
          {/* Manager / Vendor toggle */}
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,paddingBottom:12,borderBottom:`1px solid ${C.border}`}}>
            <div style={{display:"flex",gap:6}}>
              {[{v:"book",l:"📋 Book Staff"},{v:"orders",l:"📦 Orders & Attendance"}].map(t=>(
                <button key={t.v} onClick={()=>setVendorSubTab(t.v)} disabled={vendorSubTab==="portal"}
                  style={{padding:"7px 16px",borderRadius:20,fontSize:12,fontWeight:500,cursor:vendorSubTab==="portal"?"not-allowed":"pointer",
                    background:vendorSubTab===t.v?C.wine:"transparent",color:vendorSubTab===t.v?"#fff":vendorSubTab==="portal"?C.faint:C.muted,
                    border:`1.5px solid ${vendorSubTab===t.v?C.wine:C.border}`,opacity:vendorSubTab==="portal"?.5:1}}>{lang==="hi"&&t.hi?t.hi:t.l}</button>
              ))}
            </div>
            {/* Vendor Portal toggle */}
            <button onClick={()=>setVendorSubTab(vendorSubTab==="portal"?"book":"portal")}
              style={{display:"flex",alignItems:"center",gap:8,padding:"8px 16px",borderRadius:10,cursor:"pointer",transition:"all .2s",
                background:vendorSubTab==="portal"?C.wine:C.wineBg,
                border:`1.5px solid ${C.gold}`,color:vendorSubTab==="portal"?"#fff":C.wine,fontWeight:600,fontSize:12}}>
              <span style={{fontSize:14}}>🏢</span>
              {vendorSubTab==="portal" ? "← Exit Vendor Portal" : "Open Vendor Portal"}
              {vendorSubTab!=="portal" && vendorOrders.filter(o=>o.status==="Pending").length > 0 &&
                <span style={{background:C.gold,color:"#fff",fontSize:12,fontWeight:700,padding:"1px 6px",borderRadius:10,marginLeft:2}}>
                  {vendorOrders.filter(o=>o.status==="Pending").length}
                </span>
              }
            </button>
          </div>
          {/* Vendor Portal banner */}
          {vendorSubTab==="portal" && (
            <div style={{background:C.goldBg,border:`1px solid ${C.goldBorder}`,borderRadius:12,padding:"12px 18px",marginBottom:16,display:"flex",alignItems:"center",gap:12}}>
              <span style={{fontSize:24}}>🏢</span>
              <div>
                <div style={{fontSize:13,fontWeight:700,color:C.gold,fontFamily:"var(--font-display)"}}>{T2("Vendor Portal View")}</div>
                <div style={{fontSize:11,color:C.muted}}>You are viewing as a vendor. Accept, edit or reject bookings sent from kitchen management.</div>
              </div>
            </div>
          )}

          {/* BOOK STAFF */}
          {vendorSubTab==="book" && (
            <div>
              {!bookingForm.vendorId ? (
                <div>
                  <div style={{fontSize:13,color:C.muted,marginBottom:14}}>Select a vendor to place a booking request.</div>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:10}}>
                    {OUTSIDE_VENDORS.map(v=>(
                      <div key={v.id} onClick={()=>setBookingForm(p=>({...p,vendorId:v.id,vendorName:v.name}))} style={{background:C.surface,border:`1.5px solid ${C.border}`,borderRadius:12,padding:"16px",cursor:"pointer"}}>
                        <div style={{width:40,height:40,borderRadius:10,background:C.wineBg,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,marginBottom:10}}>🏢</div>
                        <div style={{fontSize:13,fontWeight:700,color:C.text,marginBottom:4}}>{v.name}</div>
                        <STag name={v.specialty}/>
                        <div style={{fontSize:11,color:C.muted,marginTop:6}}>{v.phone}</div>
                        <div style={{display:"flex",gap:1,marginTop:5}}>
                          {[1,2,3,4,5].map(s=><span key={s} style={{fontSize:11,color:s<=+(v.rating||0)?"#F59E0B":"#D1D5DB"}}>★</span>)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  {/* Vendor selected */}
                  <div style={{background:C.wineBg,border:`1.5px solid ${C.wineBorder}`,borderRadius:12,padding:"12px 16px",marginBottom:16,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div style={{display:"flex",gap:10,alignItems:"center"}}>
                      <div style={{width:36,height:36,borderRadius:9,background:C.gold,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,color:"#fff"}}>🏢</div>
                      <div>
                        <div style={{fontSize:14,fontWeight:700,color:C.gold}}>{bookingForm.vendorName}</div>
                        <div style={{fontSize:11,color:C.gold,opacity:.7}}>Booking will be sent to this vendor</div>
                      </div>
                    </div>
                    <button onClick={()=>setBookingForm(p=>({...p,vendorId:"",vendorName:""}))} style={{fontSize:11,color:C.gold,background:"none",border:`1px solid ${C.wineBorder}`,borderRadius:8,padding:"6px 12px",cursor:"pointer"}}>Change ×</button>
                  </div>

                  {/* Event + logistics */}
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:12,marginBottom:14}}>
                    <div>
                      <div style={{fontSize:10,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>Event</div>
                      <select value={bookingForm.eventId} onChange={e=>{const ev=(events||[]).find(x=>x.id===e.target.value);setBookingForm(p=>({...p,eventId:e.target.value,eventName:ev?.guest||""}));}} style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface}}>
                        <option value="">Select event…</option>
                        {(events||[]).map(ev=><option key={ev.id} value={ev.id}>{ev.guest} · {ev.date}</option>)}
                        <option value="none">No specific event</option>
                      </select>
                    </div>
                    <div>
                      <div style={{fontSize:10,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>Venue</div>
                      <select value={bookingForm.venue} onChange={e=>setBookingForm(p=>({...p,venue:e.target.value}))} style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface}}>
                        <option value="">Select…</option>
                        {EVENT_VENUES.map(o=><option key={o}>{o}</option>)}
                      </select>
                    </div>
                    <div>
                      <div style={{fontSize:10,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>Date</div>
                      <input type="date" value={bookingForm.date} onChange={e=>setBookingForm(p=>({...p,date:e.target.value}))} style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                    </div>
                    <div>
                      <div style={{fontSize:10,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>Reporting Time</div>
                      <input value={bookingForm.time} onChange={e=>setBookingForm(p=>({...p,time:e.target.value}))} placeholder="e.g. 3:00 PM" style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                    </div>
                    <div>
                      <div style={{fontSize:10,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>End Time</div>
                      <input value={bookingForm.endTime} onChange={e=>setBookingForm(p=>({...p,endTime:e.target.value}))} placeholder="e.g. 11:00 PM" style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                    </div>
                    <div>
                      <div style={{fontSize:10,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>Expected Pax</div>
                      <input type="number" value={bookingForm.pax} onChange={e=>setBookingForm(p=>({...p,pax:e.target.value}))} placeholder="e.g. 500" style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                    </div>
                  </div>

                  {/* Section qty table */}
                  <div style={{fontSize:13,fontWeight:600,color:C.text,marginBottom:10}}>Staff Required by Section</div>
                  <div style={{border:`1px solid ${C.border}`,borderRadius:12,overflow:"hidden",marginBottom:14}}>
                    <div style={{display:"grid",gridTemplateColumns:"1fr 110px 1fr",background:C.bg,padding:"8px 14px",borderBottom:`1px solid ${C.border}`}}>
                      {["Section","Qty",T2("Notes")].map(h=><div key={h} style={{fontSize:10,fontWeight:700,color:C.muted,textTransform:"uppercase"}}>{h}</div>)}
                    </div>
                    {KITCHEN_SECTIONS.map(sec=>{
                      const m   = SECTION_META[sec]||{color:C.muted,icon:"🍽"};
                      const qty = bookingForm.staffReqs?.[sec]?.qty||0;
                      const note= bookingForm.staffReqs?.[sec]?.note||"";
                      function setQty(n){setBookingForm(p=>({...p,staffReqs:{...(p.staffReqs||{}),[sec]:{...(p.staffReqs?.[sec]||{}),qty:Math.max(0,n)}}}));}
                      function setNote(n){setBookingForm(p=>({...p,staffReqs:{...(p.staffReqs||{}),[sec]:{...(p.staffReqs?.[sec]||{}),note:n}}}));}
                      return (
                        <div key={sec} style={{display:"grid",gridTemplateColumns:"1fr 110px 1fr",padding:"12px 16px",borderBottom:`1px solid ${C.borderLight}`,alignItems:"center"}}>
                          <div style={{display:"flex",alignItems:"center",gap:8}}>
                            <span style={{fontSize:14}}>{m.icon}</span>
                            <span style={{fontSize:12,fontWeight:500,color:C.text}}>{sec}</span>
                          </div>
                          <div style={{display:"flex",alignItems:"center",gap:5,justifyContent:"center"}}>
                            <button onClick={()=>setQty(qty-1)} style={{width:26,height:26,borderRadius:8,background:C.bg,border:`1px solid ${C.border}`,color:C.text,fontSize:14,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>−</button>
                            <span style={{fontSize:14,fontWeight:600,color:qty>0?C.wine:C.muted,minWidth:18,textAlign:"center"}}>{qty}</span>
                            <button onClick={()=>setQty(qty+1)} style={{width:26,height:26,borderRadius:8,background:qty>0?C.wineBg:C.bg,border:`1px solid ${qty>0?C.wineBorder:C.border}`,color:qty>0?C.wine:C.text,fontSize:14,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>+</button>
                          </div>
                          <input value={note} onChange={e=>setNote(e.target.value)} placeholder="Special requirements…" style={{padding:"5px 8px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.bg,width:"100%",boxSizing:"border-box"}}/>
                        </div>
                      );
                    })}
                    <div style={{padding:"8px 14px",background:C.bg,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                      <span style={{fontSize:12,color:C.muted}}>Total staff requested</span>
                      <span style={{fontSize:14,fontWeight:700,color:C.gold}}>{Object.values(bookingForm.staffReqs||{}).reduce((a,r)=>a+(r.qty||0),0)} people</span>
                    </div>
                  </div>

                  {/* Notes + send */}
                  <div style={{marginBottom:14}}>
                    <div style={{fontSize:10,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase"}}>Additional Notes for Vendor</div>
                    <textarea value={bookingForm.notes||""} onChange={e=>setBookingForm(p=>({...p,notes:e.target.value}))} placeholder="Dress code, reporting point, special instructions…" style={{width:"100%",padding:"9px 11px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface,resize:"none",height:60,fontFamily:"inherit",boxSizing:"border-box"}}/>
                  </div>
                  <div style={{display:"flex",gap:10,justifyContent:"flex-end"}}>
                    <Btn onClick={()=>setBookingForm({vendorId:"",vendorName:"",eventId:"",eventName:"",venue:"",date:"",time:"",endTime:"",pax:"",staffReqs:{},notes:""})} color="transparent" textColor={C.muted} border={`1px solid ${C.border}`} style={{fontSize:12}}>{T2("Clear")}</Btn>
                    <Btn onClick={()=>{
                      const total=Object.values(bookingForm.staffReqs||{}).reduce((a,r)=>a+(r.qty||0),0);
                      if(!bookingForm.vendorId||!bookingForm.date||total===0) return;
                      setVendorOrders(p=>[...p,{id:"ORD-"+Date.now(),vendorId:bookingForm.vendorId,vendorName:bookingForm.vendorName,eventId:bookingForm.eventId,eventName:bookingForm.eventName,venue:bookingForm.venue,date:bookingForm.date,time:bookingForm.time,endTime:bookingForm.endTime,pax:bookingForm.pax,staffReqs:bookingForm.staffReqs,notes:bookingForm.notes,status:"Pending",vendorNote:"",confirmedStaff:[]}]);
                      setBookingForm({vendorId:"",vendorName:"",eventId:"",eventName:"",venue:"",date:"",time:"",endTime:"",pax:"",staffReqs:{},notes:""});
                      setVendorSubTab("orders");
                    }} style={{fontSize:12,padding:"9px 22px"}}>📤 Send to Vendor →</Btn>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ORDERS & ATTENDANCE */}
          {vendorSubTab==="orders" && (
            <div>
              {vendorOrders.length===0 ? (
                <div style={{textAlign:"center",padding:40,background:C.bg,borderRadius:12,fontSize:13,color:C.muted}}>No orders placed yet. Use "Book Staff" to send your first request.</div>
              ) : (
                <div style={{display:"flex",flexDirection:"column",gap:10}}>
                  {[...vendorOrders].reverse().map(order=>{
                    const totalReq=Object.values(order.staffReqs||{}).reduce((a,r)=>a+(r.qty||0),0);
                    const scol=order.status==="Confirmed"?C.green:order.status==="Rejected"?C.red:order.status==="Edited"?C.amber:C.muted;
                    const sbg =order.status==="Confirmed"?C.greenBg:order.status==="Rejected"?C.redBg:order.status==="Edited"?C.amberBg:C.bg;
                    return (
                      <Card key={order.id} style={{padding:"14px 18px"}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10}}>
                          <div>
                            <div style={{fontSize:14,fontWeight:700,color:C.text}}>{order.vendorName}</div>
                            <div style={{fontSize:11,color:C.muted,marginTop:2}}>{order.date} · {order.time}{order.endTime?" – "+order.endTime:""} · {order.venue||"Venue TBD"}{order.pax?" · "+order.pax+" pax":""}</div>
                            {order.eventName&&<div style={{fontSize:11,color:C.gold,marginTop:1}}>📋 {order.eventName}</div>}
                          </div>
                          <span style={{fontSize:12,fontWeight:700,padding:"4px 11px",borderRadius:20,background:sbg,color:scol}}>{order.status}</span>
                        </div>
                        <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:order.vendorNote?8:0}}>
                          {Object.entries(order.staffReqs||{}).filter(([,r])=>r.qty>0).map(([sec,r])=>{
                            const m=SECTION_META[sec]||{color:C.muted,icon:"🍽"};
                            return <div key={sec} style={{display:"flex",alignItems:"center",gap:6,padding:"6px 12px",borderRadius:20,background:m.color+"15",border:"1px solid "+m.color+"30"}}><span style={{fontSize:11}}>{m.icon}</span><span style={{fontSize:12,fontWeight:600,color:m.color}}>{r.qty}× {sec}</span></div>;
                          })}
                          <div style={{padding:"6px 12px",borderRadius:20,background:C.bg,border:`1px solid ${C.border}`}}><span style={{fontSize:11,color:C.muted}}>{totalReq} total</span></div>
                        </div>
                        {order.vendorNote&&<div style={{background:C.amberBg,borderRadius:8,padding:"10px 14px",fontSize:11,color:C.amber,marginBottom:8}}>💬 {order.vendorNote}</div>}
                        {order.status==="Edited"&&order.editedReqs&&Object.keys(order.editedReqs).length>0&&(
                          <div style={{background:C.amberBg,border:`1px solid ${C.amberBorder}`,borderRadius:8,padding:"8px 12px",marginBottom:8}}>
                            <div style={{fontSize:10,fontWeight:600,color:C.amber,marginBottom:6}}>✏ VENDOR'S REVISED PROPOSAL — Awaiting your acceptance</div>
                            <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
                              {Object.entries(order.editedReqs).filter(([,r])=>(r.qty||0)>0).map(([sec,r])=>{
                                const m=SECTION_META[sec]||{color:C.muted,icon:"🍽"};
                                const orig=order.staffReqs?.[sec]?.qty||0;
                                return <div key={sec} style={{display:"flex",alignItems:"center",gap:3,padding:"3px 9px",borderRadius:20,background:m.color+"15",border:"1px solid "+m.color+"30"}}>
                                  <span style={{fontSize:10}}>{m.icon}</span>
                                  <span style={{fontSize:10,fontWeight:600,color:m.color}}>{r.qty}× {sec}</span>
                                  {r.qty!==orig&&<span style={{fontSize:11,color:C.amber}}>(was {orig})</span>}
                                </div>;
                              })}
                            </div>
                            <div style={{display:"flex",gap:6,marginTop:8}}>
                              <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,status:"Confirmed",staffReqs:{...(o.staffReqs||{}),...Object.fromEntries(Object.entries(o.editedReqs||{}).map(([k,v])=>[k,{...(o.staffReqs?.[k]||{}),qty:v.qty}]))},confirmedStaff:o.confirmedStaff||[]}))}
                                style={{padding:"5px 14px",borderRadius:7,background:C.green,color:"#fff",border:"none",fontSize:12,fontWeight:600,cursor:"pointer"}}>✓ Accept Revised</button>
                              <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,status:"Rejected"}))}
                                style={{padding:"5px 12px",borderRadius:7,background:C.redBg,color:C.red,border:`1px solid ${C.redBorder}`,fontSize:11,cursor:"pointer"}}>✕ Reject</button>
                            </div>
                          </div>
                        )}
                        {order.status==="Confirmed"&&(order.confirmedStaff||[]).length>0&&(
                          <div style={{marginTop:10,borderTop:`1px solid ${C.borderLight}`,paddingTop:10}}>
                            <div style={{fontSize:12,fontWeight:600,color:C.text,marginBottom:8}}>Staff sent by vendor</div>
                            {order.confirmedStaff.map((staff,si)=>(
                              <div key={si} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 0",borderBottom:`1px solid ${C.borderLight}`}}>
                                <div style={{display:"flex",gap:8,alignItems:"center"}}>
                                  <Avatar name={staff.name} size={26} index={si+5}/>
                                  <div>
                                    <div style={{fontSize:12,fontWeight:500,color:C.text}}>{staff.name}</div>
                                    <STag name={staff.section||"—"}/>
                                  </div>
                                </div>
                                {staff.checkIn
                                  ? <Chip label={"✓ "+staff.checkIn} color={C.green} bg={C.greenBg} size={10}/>
                                  : <input type="time" onChange={e=>{if(e.target.value){setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,confirmedStaff:o.confirmedStaff.map((st,i)=>i!==si?st:{...st,checkIn:e.target.value})}));}}} style={{padding:"4px 7px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface}}/>
                                }
                              </div>
                            ))}
                          </div>
                        )}
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* VENDOR PORTAL */}
          {vendorSubTab==="portal" && (
            <div>
              <div style={{background:C.amberBg,border:`1px solid ${C.amberBorder}`,borderRadius:10,padding:"12px 16px",marginBottom:16,fontSize:11,color:C.amber,lineHeight:1.6}}>
                ℹ <strong>{T2("Vendor Portal")}</strong> — this is the view vendors use to accept/reject/edit booking orders placed by kitchen management.
              </div>
              {vendorOrders.length===0 ? (
                <div style={{textAlign:"center",padding:40,background:C.bg,borderRadius:12,fontSize:13,color:C.muted}}>No orders from kitchen yet.</div>
              ) : (
                <div>
                  {Object.entries(vendorOrders.reduce((acc,o)=>{
                    if(!acc[o.vendorId]) acc[o.vendorId]={name:o.vendorName,orders:[]};
                    acc[o.vendorId].orders.push(o);
                    return acc;
                  },{})).map(([vid,grp])=>(
                    <div key={vid} style={{marginBottom:20}}>
                      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10,padding:"12px 16px",background:C.wineBg,borderRadius:10,border:`1px solid ${C.wineBorder}`}}>
                        <div style={{width:36,height:36,borderRadius:9,background:C.gold,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,color:"#fff"}}>🏢</div>
                        <div>
                          <div style={{fontSize:14,fontWeight:700,color:C.gold}}>{grp.name}</div>
                          <div style={{fontSize:11,color:C.gold,opacity:.7}}>{grp.orders.length} order{grp.orders.length!==1?"s":""} · {grp.orders.filter(o=>o.status==="Pending").length} pending</div>
                        </div>
                      </div>
                      {grp.orders.map(order=>{
                        const totalReq=Object.values(order.staffReqs||{}).reduce((a,r)=>a+(r.qty||0),0);
                        const scol=order.status==="Confirmed"?C.green:order.status==="Rejected"?C.red:order.status==="Edited"?C.amber:C.muted;
                        const sbg =order.status==="Confirmed"?C.greenBg:order.status==="Rejected"?C.redBg:order.status==="Edited"?C.amberBg:C.bg;
                        return (
                          <Card key={order.id} style={{marginBottom:10,marginLeft:12}}>
                            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10}}>
                              <div>
                                <div style={{fontSize:13,fontWeight:700,color:C.text}}>{order.date} · {order.time}{order.endTime?" – "+order.endTime:""}</div>
                                <div style={{fontSize:11,color:C.muted,marginTop:2}}>{order.venue||"Venue TBD"}{order.pax?" · "+order.pax+" pax":""}{order.eventName?" · "+order.eventName:""}</div>
                                <div style={{display:"flex",gap:5,marginTop:6,flexWrap:"wrap"}}>
                                  {Object.entries(order.staffReqs||{}).filter(([,r])=>r.qty>0).map(([sec,r])=>{
                                    const m=SECTION_META[sec]||{color:C.muted,icon:"🍽"};
                                    return <div key={sec} style={{display:"flex",alignItems:"center",gap:3,padding:"3px 9px",borderRadius:20,background:m.color+"15",border:"1px solid "+m.color+"30"}}><span style={{fontSize:10}}>{m.icon}</span><span style={{fontSize:10,fontWeight:600,color:m.color}}>{r.qty}× {sec}</span></div>;
                                  })}
                                  <span style={{fontSize:11,color:C.muted,padding:"6px 12px",background:C.bg,borderRadius:20,border:`1px solid ${C.border}`}}>{totalReq} total</span>
                                </div>
                                {order.notes&&<div style={{fontSize:11,color:C.muted,marginTop:5}}>📝 {order.notes}</div>}
                              </div>
                              <span style={{fontSize:12,fontWeight:700,padding:"4px 11px",borderRadius:20,background:sbg,color:scol}}>{order.status}</span>
                            </div>
                            <textarea value={order.vendorNote||""} onChange={e=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,vendorNote:e.target.value}))} placeholder="Add note for kitchen (e.g. sending 2 instead of 3 for Tandoor, different timing)…" style={{width:"100%",padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface,resize:"none",height:50,fontFamily:"inherit",boxSizing:"border-box",marginBottom:10}}/>
                            {order.status==="Confirmed" && (
                              <div style={{marginBottom:10}}>
                                <div style={{fontSize:12,fontWeight:600,color:C.text,marginBottom:6}}>Staff being sent</div>
                                {(order.confirmedStaff||[]).map((st,si)=>(
                                  <div key={si} style={{display:"flex",gap:8,alignItems:"center",marginBottom:5}}>
                                    <input value={st.name||""} onChange={e=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,confirmedStaff:o.confirmedStaff.map((s2,i)=>i!==si?s2:{...s2,name:e.target.value})}))} placeholder="Chef name" style={{flex:1,padding:"5px 8px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.bg}}/>
                                    <select value={st.section||""} onChange={e=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,confirmedStaff:o.confirmedStaff.map((s2,i)=>i!==si?s2:{...s2,section:e.target.value})}))} style={{padding:"5px 8px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.bg}}>
                                      <option value="">Section</option>
                                      {KITCHEN_SECTIONS.map(s=><option key={s}>{s}</option>)}
                                    </select>
                                    <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,confirmedStaff:o.confirmedStaff.filter((_,i)=>i!==si)}))} style={{background:C.redBg,border:`1px solid ${C.redBorder}`,borderRadius:8,color:C.red,fontSize:11,padding:"4px 7px",cursor:"pointer"}}>×</button>
                                  </div>
                                ))}
                                <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,confirmedStaff:[...(o.confirmedStaff||[]),{name:"",section:""}]}))} style={{padding:"5px 12px",borderRadius:8,background:"none",border:`1px dashed ${C.border}`,fontSize:11,color:C.muted,cursor:"pointer"}}>+ Add staff member</button>
                              </div>
                            )}
                            {/* Vendor edits section - qty editing + reason */}
                            {editingOrderId===order.id && (
                              <div style={{background:C.amberBg,border:`1px solid ${C.amberBorder}`,borderRadius:10,padding:"12px 14px",marginBottom:10}}>
                                <div style={{fontSize:12,fontWeight:600,color:C.amber,marginBottom:10}}>✏ Edit Staff Requirements — send revised proposal to kitchen</div>
                                <div style={{border:`1px solid ${C.amberBorder}`,borderRadius:8,overflow:"hidden",marginBottom:8}}>
                                  <div style={{display:"grid",gridTemplateColumns:"1fr 110px",background:"rgba(192,112,16,.1)",padding:"6px 12px",borderBottom:`1px solid ${C.amberBorder}`}}>
                                    <span style={{fontSize:10,fontWeight:700,color:C.amber,textTransform:"uppercase"}}>Section</span>
                                    <span style={{fontSize:10,fontWeight:700,color:C.amber,textTransform:"uppercase",textAlign:"center"}}>Vendor Can Send</span>
                                  </div>
                                  {KITCHEN_SECTIONS.map(sec=>{
                                    const orig = order.staffReqs?.[sec]?.qty||0;
                                    const edited = (order.editedReqs?.[sec]?.qty !== undefined) ? order.editedReqs[sec].qty : orig;
                                    const m = SECTION_META[sec]||{color:C.muted,icon:"🍽"};
                                    if(orig===0 && edited===0) return null;
                                    return (
                                      <div key={sec} style={{display:"grid",gridTemplateColumns:"1fr 110px",padding:"8px 12px",borderBottom:`1px solid ${C.amberBorder}`,alignItems:"center"}}>
                                        <div style={{display:"flex",alignItems:"center",gap:7}}>
                                          <span style={{fontSize:13}}>{m.icon}</span>
                                          <div>
                                            <div style={{fontSize:12,color:C.text}}>{sec}</div>
                                            <div style={{fontSize:12,color:C.muted}}>Kitchen asked: {orig}</div>
                                          </div>
                                        </div>
                                        <div style={{display:"flex",alignItems:"center",gap:5,justifyContent:"center"}}>
                                          <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,editedReqs:{...(o.editedReqs||{}),[sec]:{qty:Math.max(0,(o.editedReqs?.[sec]?.qty!==undefined?o.editedReqs[sec].qty:orig)-1)}}}))}                                            style={{width:26,height:26,borderRadius:8,background:C.amberBg,border:`1px solid ${C.amberBorder}`,color:C.amber,fontSize:14,cursor:"pointer",fontWeight:700}}>−</button>
                                          <span style={{fontSize:14,fontWeight:700,color:edited!==orig?C.amber:C.text,minWidth:20,textAlign:"center"}}>{edited}</span>
                                          <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,editedReqs:{...(o.editedReqs||{}),[sec]:{qty:(o.editedReqs?.[sec]?.qty!==undefined?o.editedReqs[sec].qty:orig)+1}}}))}
                                            style={{width:26,height:26,borderRadius:8,background:C.amberBg,border:`1px solid ${C.amberBorder}`,color:C.amber,fontSize:14,cursor:"pointer",fontWeight:700}}>+</button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                                <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
                                  <button onClick={()=>setEditingOrderId(null)} style={{padding:"7px 14px",borderRadius:8,fontSize:11,cursor:"pointer",background:"transparent",border:`1px solid ${C.border}`,color:C.muted}}>Cancel</button>
                                  <button onClick={()=>{
                                    setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,status:"Edited",editedReqs:o.editedReqs||{}}));
                                    setEditingOrderId(null);
                                  }} style={{padding:"7px 16px",borderRadius:8,fontSize:12,fontWeight:600,cursor:"pointer",background:C.amber,color:"#fff",border:"none"}}>
                                    📤 Send Revised Proposal
                                  </button>
                                </div>
                              </div>
                            )}
                            <div style={{display:"flex",gap:8}}>
                              <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,status:"Confirmed",confirmedStaff:o.confirmedStaff&&o.confirmedStaff.length?o.confirmedStaff:[]}))} style={{flex:1,padding:"8px",borderRadius:8,fontSize:12,fontWeight:600,cursor:"pointer",border:"none",background:order.status==="Confirmed"?C.green:C.greenBg,color:order.status==="Confirmed"?"#fff":C.green}}>✓ {order.status==="Confirmed"?"Confirmed":"Accept"}</button>
                              <button onClick={()=>setEditingOrderId(editingOrderId===order.id?null:order.id)} style={{flex:1,padding:"8px",borderRadius:8,fontSize:12,fontWeight:600,cursor:"pointer",border:"none",background:editingOrderId===order.id||order.status==="Edited"?C.amber:C.amberBg,color:editingOrderId===order.id||order.status==="Edited"?"#fff":C.amber}}>✏ {editingOrderId===order.id?"Close Edit":order.status==="Edited"?"Edited ✓":"Propose Edit"}</button>
                              <button onClick={()=>setVendorOrders(p=>p.map(o=>o.id!==order.id?o:{...o,status:"Rejected"}))} style={{flex:1,padding:"8px",borderRadius:8,fontSize:12,fontWeight:600,cursor:"pointer",border:"none",background:order.status==="Rejected"?C.red:C.redBg,color:order.status==="Rejected"?"#fff":C.red}}>✕ {order.status==="Rejected"?"Rejected":"Reject"}</button>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── TEAM DIRECTORY ── */}
      {tab==="directory" && (
        <div style={{position:"relative"}}>
          {deleteConfirm && (
            <div style={{position:"fixed",inset:0,background:"rgba(12,20,16,.55)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center"}}>
              <div style={{background:C.surface,borderRadius:16,padding:"28px 32px",maxWidth:380,width:"90%",textAlign:"center"}}>
                <div style={{fontSize:32,marginBottom:12}}>🗑</div>
                <div style={{fontSize:16,fontWeight:700,color:C.text,marginBottom:6}}>Remove {deleteConfirm.name}?</div>
                <div style={{fontSize:12,color:C.muted,marginBottom:20}}>This will permanently remove the employee record.</div>
                <div style={{display:"flex",gap:10,justifyContent:"center"}}>
                  <Btn onClick={deleteEmployee} color={C.red} style={{fontSize:12,padding:"8px 20px"}}>Yes, Remove</Btn>
                  <Btn onClick={()=>setDeleteConfirm(null)} color="transparent" textColor={C.muted} border={`1px solid ${C.border}`} style={{fontSize:12,padding:"8px 16px"}}>Cancel</Btn>
                </div>
              </div>
            </div>
          )}

          {/* Reset PIN — blind reset only, it can never be shown again once
              it's a Supabase Auth password */}
          {resetPinTarget && (
            <div style={{position:"fixed",inset:0,background:"rgba(12,20,16,.55)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center"}} onClick={()=>{setResetPinTarget(null);setResetPinValue("");setResetPinError("");}}>
              <div style={{background:C.surface,borderRadius:16,padding:"28px 32px",maxWidth:380,width:"90%",textAlign:"center"}} onClick={e=>e.stopPropagation()}>
                <div style={{fontSize:32,marginBottom:12}}>🔑</div>
                <div style={{fontSize:16,fontWeight:700,color:C.text,marginBottom:6}}>Set a new PIN for {resetPinTarget.name}</div>
                <div style={{fontSize:12,color:C.muted,marginBottom:20}}>Their current PIN can't be shown — only replaced. This signs them out everywhere else immediately.</div>
                <input value={resetPinValue} onChange={e=>setResetPinValue(e.target.value.replace(/\D/g,"").slice(0,4))} placeholder="0000" maxLength={4} autoFocus
                  style={{width:"100%",padding:"13px 16px",borderRadius:12,border:`1.5px solid ${resetPinError?C.red:C.border}`,fontSize:20,textAlign:"center",letterSpacing:8,fontFamily:"monospace",color:C.text,background:C.bg,outline:"none",boxSizing:"border-box",marginBottom:resetPinError?8:18}}
                  type="text" inputMode="numeric" onKeyDown={e=>e.key==="Enter"&&resetStaffPin()}/>
                {resetPinError && <div style={{fontSize:11,color:C.red,marginBottom:10}}>{resetPinError}</div>}
                <div style={{display:"flex",gap:10,justifyContent:"center"}}>
                  <Btn onClick={resetStaffPin} color={C.wine} style={{fontSize:12,padding:"8px 20px",opacity:(resetPinBusy||resetPinValue.length<4)?0.5:1,pointerEvents:(resetPinBusy||resetPinValue.length<4)?"none":"auto"}}>{resetPinBusy?"Saving…":"Set New PIN"}</Btn>
                  <Btn onClick={()=>{setResetPinTarget(null);setResetPinValue("");setResetPinError("");}} color="transparent" textColor={C.muted} border={`1px solid ${C.border}`} style={{fontSize:12,padding:"8px 16px"}}>Cancel</Btn>
                </div>
              </div>
            </div>
          )}

          {/* Search + filter + add */}
          <div style={{display:"flex",gap:8,marginBottom:14,alignItems:"center",flexWrap:"wrap"}}>
            <input value={dirSearch} onChange={e=>setDirSearch(e.target.value)} placeholder={T2("Search name or ID…")} style={{flex:1,minWidth:160,padding:"10px 14px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface}}/>
            <select value={dirFilter} onChange={e=>setDirFilter(e.target.value)} style={{padding:"10px 14px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.surface}}>
              <option value="All">{T2("All Sections")}</option>
              {ALL_DEPARTMENTS.map(s=><option key={s}>{s}</option>)}
              <option value="admin">Admin</option>
              <option value="head_chef">{T2("Head Chefs")}</option>
            </select>
            {(currentUser?.role==='admin')&&<Btn onClick={()=>{ if(showAddEmp){setShowAddEmp(false);} else {openAddForm();} }} color={showAddEmp?"transparent":C.wine} textColor={showAddEmp?C.muted:"#fff"} border={showAddEmp?`1px solid ${C.border}`:"none"} style={{fontSize:12,padding:"7px 14px"}}>{showAddEmp?"× Cancel":"+ Add Employee"}</Btn>}
                {(()=>{
                  var needBackfill = safeArr(empDb).filter(function(e){ return e.is_active!==false && e.name && (!e.name_hi || e.name_hi===''); }).length;
                  if (needBackfill === 0) return null;
                  return <Btn onClick={backfillHindiNames} color="transparent" textColor={C.gold} border={`1px solid ${C.gold}`} style={{fontSize:11,padding:"7px 12px",marginLeft:8,opacity:hiBackfillState==='running'?0.5:1,pointerEvents:hiBackfillState==='running'?"none":"auto"}}>{hiBackfillState==='running'?"Working…":`🌐 Backfill Hindi (${needBackfill})`}</Btn>;
                })()}
          </div>

          {showAddEmp && (
            <div style={{background:C.wineBg,border:`1px solid ${C.wineBorder}`,borderRadius:12,padding:"14px 16px",marginBottom:14}}>
              <div style={{fontSize:12,fontWeight:600,color:C.gold,marginBottom:10}}>{T2("New Employee")}</div>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:8,marginBottom:10}}>
                {[
                  {l:"Full Name",k:"name",ph:"Full name"},
                  {l:"Name (Hindi)",k:"name_hi",ph:"नाम",hint:"auto"},
                  {l:"Section",k:"section",type:"sel",opts:(deptSections&&deptSections.length>0)?deptSections:ALL_DEPARTMENTS,placeholder:"— Pick section —"},
                  {l:"Section (Hindi)",k:"section_hi",ph:"विभाग",hint:"auto"},
                  {l:"Role",k:"role",type:"sel",opts:["staff","head_chef","admin"]},
                  {l:"PIN (4 digits)",k:"pin",max:4,ph:"0000"},
                  {l:"Joining Date",k:"joining",dt:"date"}
                ].map(f=>(
                  <div key={f.k}>
                    <div style={{fontSize:11,color:C.muted,marginBottom:2}}>{f.l}{f.hint && <span style={{color:C.gold,marginLeft:4,fontSize:9}}>· {f.hint}</span>}</div>
                    {f.type==="sel"
                      ? <select value={newEmpForm[f.k]||""} onChange={e=>setNewEmpForm(p=>{var v=e.target.value;var next={...p,[f.k]:v};if(f.k==="section")next.section_hi=sectionHiMap[v]||v||"";return next;})} style={{width:"100%",padding:"6px 8px",borderRadius:7,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface}}>
                          {f.placeholder && <option value="">{f.placeholder}</option>}
                          {f.opts.map(o=><option key={o} value={o}>{o}</option>)}
                        </select>
                      : <input type={f.dt||"text"} value={newEmpForm[f.k]||""} onChange={e=>setNewEmpForm(p=>{var v=e.target.value;var next={...p,[f.k]:v};if(f.k==="name")next.name_hi=transliterateName(v);return next;})} placeholder={f.ph} maxLength={f.max} style={{width:"100%",padding:"6px 8px",borderRadius:7,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                    }
                  </div>
                ))}
              </div>
              {newEmpForm.section && (
                <div style={{fontSize:10,color:C.faint,marginBottom:8}}>→ Will be assigned to Dept: <b style={{color:C.muted}}>{((TEAM_DEPTS||[]).find(d=>d.id===SECTION_TO_DEPT[newEmpForm.section])||{}).label||SECTION_TO_DEPT[newEmpForm.section]||"—"}</b></div>
              )}
              <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10,padding:"10px 12px",background:C.surface,borderRadius:8,border:`1px solid ${C.border}`}}>
                {addPhotoPreview
                  ? <img src={addPhotoPreview} style={{width:56,height:56,borderRadius:"50%",objectFit:"cover",border:`1px solid ${C.border}`}}/>
                  : <div style={{width:56,height:56,borderRadius:"50%",background:C.bg,border:`1px dashed ${C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,color:C.muted}}>📷</div>}
                <div style={{flex:1}}>
                  <div style={{fontSize:11,color:C.muted,marginBottom:3}}>Profile Photo <span style={{color:C.gold}}>· for Gate Kiosk face match</span></div>
                  <label style={{display:"inline-block",padding:"6px 12px",borderRadius:8,background:C.bg,border:`1px solid ${C.border}`,fontSize:11,cursor:"pointer",color:C.text}}>
                    {addPhotoPreview?"Change photo":"Add photo"}
                    <input type="file" accept="image/*" style={{display:"none"}} onChange={function(e){
                      var f = e.target.files && e.target.files[0];
                      if(!f) return;
                      setAddPhotoFile(f);
                      var r = new FileReader();
                      r.onload = function(ev){ setAddPhotoPreview(ev.target.result); };
                      r.readAsDataURL(f);
                    }}/>
                  </label>
                  {addPhotoPreview && <button onClick={()=>{setAddPhotoFile(null);setAddPhotoPreview(null);}} style={{marginLeft:6,padding:"6px 10px",borderRadius:8,background:"transparent",border:`1px solid ${C.border}`,fontSize:11,cursor:"pointer",color:C.muted}}>Remove</button>}
                </div>
              </div>
              <div style={{display:"flex",gap:8}}>
                <Btn onClick={addEmployee} color={C.wine} style={{fontSize:11,padding:"6px 16px",opacity:photoUploading?0.6:1,pointerEvents:photoUploading?"none":"auto"}}>{photoUploading?"Uploading…":T2("Add Employee")}</Btn>
                <Btn onClick={()=>{setShowAddEmp(false);setAddPhotoFile(null);setAddPhotoPreview(null);}} color="transparent" textColor={C.muted} border={`1px solid ${C.border}`} style={{fontSize:11,padding:"6px 14px"}}>Cancel</Btn>
              </div>
            </div>
          )}

          {/* Employee cards. auto-fit/minmax instead of a fixed 1fr 1fr —
              two columns at 240px+ each works down to a comfortable tablet
              width, and collapses to one column itself once the container
              can't fit even one 240px card beside another, rather than
              squeezing both into half-width on a phone. */}
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))",gap:8}}>
            {dirFiltered.map((emp,i)=>{
              const eid = emp.staff_id||emp.staffListId||emp.id;
              const sid = selEmp && (selEmp.staff_id||selEmp.staffListId||selEmp.id);
              const isEdit = !!sid && sid===eid;
              // Supabase-loaded staff only carry is_active, not active (the
              // header's own "active staff" count above already reads
              // is_active) — read the same field here so a synced staff
              // member doesn't show as greyed-out/inactive by default.
              const isActive = emp.is_active !== false;
              return (
                <div key={eid||i} style={{background:C.surface,border:`1px solid ${isEdit?C.wine:C.border}`,borderRadius:10,padding:"11px 13px",opacity:isActive?1:.65}}>
                  {isEdit&&editEmpForm ? (
                    <div>
                      <div style={{fontSize:12,fontWeight:600,color:C.text,marginBottom:8}}>Edit — {emp.name}</div>
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7,marginBottom:8}}>
                        <div>
                          <div style={{fontSize:11,color:C.muted,marginBottom:2}}>Name</div>
                          <input type="text" value={editEmpForm.name||""} onChange={e=>setEditEmpForm(p=>({...p,name:e.target.value,name_hi:transliterateName(e.target.value)}))} style={{width:"100%",padding:"5px 7px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                        </div>
                        <div>
                          <div style={{fontSize:11,color:C.muted,marginBottom:2}}>Name (Hindi) <span style={{color:C.gold,fontSize:9}}>· auto</span></div>
                          <input type="text" value={editEmpForm.name_hi||""} onChange={e=>setEditEmpForm(p=>({...p,name_hi:e.target.value}))} placeholder="नाम" style={{width:"100%",padding:"5px 7px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                        </div>
                        <div>
                          <div style={{fontSize:11,color:C.muted,marginBottom:2}}>Joining</div>
                          <input type="date" value={editEmpForm.joining||""} onChange={e=>setEditEmpForm(p=>({...p,joining:e.target.value}))} style={{width:"100%",padding:"5px 7px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                        </div>
                        <div>
                          <div style={{fontSize:11,color:C.muted,marginBottom:2}}>Section</div>
                          <select value={editEmpForm.section||""} onChange={e=>setEditEmpForm(p=>{var v=e.target.value;return{...p,section:v,section_hi:sectionHiMap[v]||v||""};})} style={{width:"100%",padding:"5px 7px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface}}>
                            {ALL_DEPARTMENTS.map(s=><option key={s}>{s}</option>)}
                          </select>
                        </div>
                        <div>
                          <div style={{fontSize:11,color:C.muted,marginBottom:2}}>Section (Hindi) <span style={{color:C.gold,fontSize:9}}>· auto</span></div>
                          <input type="text" value={editEmpForm.section_hi||""} onChange={e=>setEditEmpForm(p=>({...p,section_hi:e.target.value}))} placeholder="विभाग" style={{width:"100%",padding:"5px 7px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface,boxSizing:"border-box"}}/>
                        </div>
                        <div>
                          <div style={{fontSize:11,color:C.muted,marginBottom:2}}>Role</div>
                          <select value={editEmpForm.role} onChange={e=>setEditEmpForm(p=>({...p,role:e.target.value}))} style={{width:"100%",padding:"5px 7px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:11,color:C.text,background:C.surface}}>
                            {[{v:"staff",l:"Staff"},{v:"head_chef",l:"HC"},{v:"admin",l:"Admin"}].map(o=><option key={o.v} value={o.v}>{o.l}</option>)}
                          </select>
                        </div>
                      </div>
                      <div style={{marginTop:8,marginBottom:8,display:"flex",alignItems:"center",gap:10}}>
                        {editPhotoPreview
                          ? <img src={editPhotoPreview} style={{width:48,height:48,borderRadius:"50%",objectFit:"cover",border:`1px solid ${C.border}`}}/>
                          : <div style={{width:48,height:48,borderRadius:"50%",background:C.bg,border:`1px dashed ${C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,color:C.muted}}>📷</div>}
                        <label style={{padding:"6px 12px",borderRadius:8,background:C.bg,border:`1px solid ${C.border}`,fontSize:11,cursor:"pointer",color:C.text}}>
                          {editPhotoPreview?"Change photo":"Add photo"}
                          <input type="file" accept="image/*" style={{display:"none"}} onChange={function(e){
                            var f = e.target.files && e.target.files[0];
                            if(!f) return;
                            setEditPhotoFile(f);
                            var r = new FileReader();
                            r.onload = function(ev){ setEditPhotoPreview(ev.target.result); };
                            r.readAsDataURL(f);
                          }}/>
                        </label>
                      </div>
                      <div style={{display:"flex",gap:6}}>
                        <Btn onClick={saveEmpEdit} color={C.wine} style={{fontSize:11,padding:"5px 12px",opacity:photoUploading?0.6:1,pointerEvents:photoUploading?"none":"auto"}}>{photoUploading?"Uploading…":"Save"}</Btn>
                        <Btn onClick={()=>{setSelEmp(null);setEditEmpForm(null);setEditPhotoFile(null);setEditPhotoPreview(null);}} color="transparent" textColor={C.muted} border={`1px solid ${C.border}`} style={{fontSize:11,padding:"5px 10px"}}>Cancel</Btn>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                        <div style={{display:"flex",gap:9,alignItems:"center"}}>
                          {emp.photo_url
                            ? <img src={emp.photo_url} style={{width:34,height:34,borderRadius:"50%",objectFit:"cover",border:`1px solid ${C.border}`}}/>
                            : <Avatar name={emp.name} size={34} index={i}/>}
                          <div>
                            <div style={{fontSize:12,fontWeight:600,color:C.text}}>{emp.name}</div>
                            <div style={{fontSize:10,color:C.gold,fontWeight:600}}>{emp.id}</div>
                            <div style={{display:"flex",gap:6,marginTop:3,flexWrap:"wrap"}}>
                              <STag name={emp.section}/>
                              <Chip label={emp.role==="admin"?"Admin":emp.role==="head_chef"?"HC":"Staff"} color={emp.role!=="staff"?C.wine:C.muted} bg={emp.role!=="staff"?C.wineBg:"#F2F1EE"} size={9}/>
                            </div>
                          </div>
                        </div>
                        <div style={{display:"flex",gap:6,flexShrink:0}}>
                          <button onClick={()=>{setSelEmp(emp);setEditEmpForm({name:emp.name,name_hi:emp.name_hi||transliterateName(emp.name||""),joining:emp.joining,role:emp.role,section:emp.section,section_hi:emp.section_hi||sectionHiMap[emp.section]||""});setEditPhotoFile(null);setEditPhotoPreview(emp.photo_url||null);}} className="kh-tapmin" style={{padding:"6px 12px",borderRadius:8,background:C.bg,border:`1px solid ${C.border}`,fontSize:10,cursor:"pointer",color:C.text}}>Edit</button>
                          {(currentUser?.role==='admin')&&<button onClick={()=>{setResetPinTarget({staff_id:emp.id||emp.staff_id||emp.staffListId,name:emp.name});setResetPinValue("");setResetPinError("");}} className="kh-tapmin" style={{padding:"6px 12px",borderRadius:8,background:C.bg,border:`1px solid ${C.border}`,fontSize:10,cursor:"pointer",color:C.text}}>🔑 PIN</button>}
                          <button onClick={()=>{var eid=emp.id||emp.staff_id||emp.staffListId;var toggled=!isActive;setEmpDb(p=>p.map(e=>(e.id||e.staff_id||e.staffListId)!==eid?e:{...e,active:toggled,is_active:toggled}));if(syncToServer)syncToServer('upsert',{...emp,active:toggled,is_active:toggled});}} className="kh-tapmin" style={{padding:"6px 12px",borderRadius:8,fontSize:10,cursor:"pointer",border:"none",background:isActive?C.greenBg:C.redBg,color:isActive?C.green:C.red}}>{isActive?T2("Active"):T2("Off")}</button>
                          <button onClick={()=>setDeleteConfirm(emp)} className="kh-tapmin" style={{padding:"6px 10px",borderRadius:8,fontSize:10,cursor:"pointer",border:`1px solid ${C.redBorder}`,background:C.redBg,color:C.red}}>🗑</button>
                        </div>
                      </div>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(2,1fr)",gap:10,marginTop:8}}>
                        <div style={{background:C.bg,borderRadius:8,padding:"4px 7px"}}><div style={{fontSize:12,color:C.muted}}>JOINED</div><div style={{fontSize:10,fontWeight:500,color:C.text}}>{emp.joining}</div></div>
                        <div style={{background:C.bg,borderRadius:8,padding:"4px 7px"}}><div style={{fontSize:12,color:C.muted}}>SERVICE</div><div style={{fontSize:10,fontWeight:500,color:C.text}}>{yrsOfService(emp.joining)}</div></div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}



// ─── CALENDAR MODULE ──────────────────────────────────────────────


export { TeamHub };
