// Ambria FnB — Access Manager (RBAC) — Redesigned with modal forms
import React, { useState } from "react";
import { useIsMobile } from "../utils/useIsMobile.js";
import { C, ALL_DEPARTMENTS, TEAM_DEPTS } from '../data/constants.js';
import { T } from '../data/translations.js';
import { TODAY, safeArr } from '../utils/helpers.js';
import { SCREEN_PERMISSIONS, SCREEN_PERMISSIONS_DEFAULT, setScreenDefinitions, PRESET_ROLES, PRESET_ROLES_DEFAULT, setRoleDefinition, deleteRoleDefinition, getEffectivePerms, hasPermission, canAccessScreen, getScreensForRole, permsFromScreens, normalizeSubAccess, isSuperAdmin, getScreenAccess } from '../data/permissions.js';
import { VENUE_OPTIONS, EVENT_VENUES, HOME_VENUES } from '../data/staffData.js';
import { RECIPE_DB } from '../data/recipeData.js';
import { Avatar, Card, Btn, Chip } from './SharedUI.jsx';
import { logActivity } from './ActivityLog.jsx';
import { supabase } from '../lib/supabase.js';
import { APP_SETTINGS, setAppSetting } from '../data/appSettings.js';
import { ManpowerRulesConfig } from './ManpowerRulesConfig.jsx';
import { SectionTimingConfig } from './SectionTimingConfig.jsx';
import { ServiceManpowerBaselineConfig } from './ServiceManpowerBaselineConfig.jsx';
import { MenuSectionCategoryConfig } from './MenuSectionCategoryConfig.jsx';
import { ConsumptionRulesConfig } from './ConsumptionRulesConfig.jsx';

// ── Shared modal backdrop — or, with `embedded`, plain inline content (used
// by the Access Manager's "Masters" tab so these same editors render as tab
// panels instead of popup overlays) ──
function Modal({open, onClose, wide, embedded, children}) {
  if (!open) return null;
  if (embedded) {
    return (
      <div style={{background:C.surface,borderRadius:16,width:"100%",border:`1px solid ${C.border}`}}>
        {children}
      </div>
    );
  }
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,zIndex:9999,background:"rgba(12,20,16,.5)",display:"flex",alignItems:"flex-start",justifyContent:"center",padding:"40px 16px",overflowY:"auto"}}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.surface,borderRadius:16,width:"100%",maxWidth:wide?640:480,border:`1px solid ${C.border}`,boxShadow:"0 20px 60px rgba(0,0,0,.25)",animation:"fadeInUp .25s ease both"}}>
        {children}
      </div>
    </div>
  );
}

// ── Toggle switch ──
function PToggle({on, onChange}) {
  return (
    <div onClick={e=>{e.stopPropagation();onChange();}} style={{width:36,height:20,borderRadius:10,cursor:"pointer",background:on?C.green:C.border,position:"relative",flexShrink:0,transition:"background .2s"}}>
      <div style={{width:14,height:14,borderRadius:"50%",background:"#fff",position:"absolute",top:3,left:on?19:3,transition:"left .2s",boxShadow:"0 1px 3px rgba(0,0,0,.3)"}}/>
    </div>
  );
}

function AccessManager({lang="en", empDb, setEmpDb, currentUser=null, syncToServer=null}) {
  const T2 = s => T(s, lang);
  // ── Top-level tabs: Staff Directory vs. Masters (the admin-only master
  // control editors below, each its own Masters subtab instead of a row of
  // buttons cluttering the header) ──
  const [topTab, setTopTab] = useState('staff');
  const [mastersSubtab, setMastersSubtab] = useState('sections');
  // Which Masters MAIN tab (group) is open — a second level above
  // mastersSubtab, mirroring how ConsumptionRulesConfig already nests its
  // own Function Type Mapping / Consumption Coefficients sub-tabs inside
  // one Masters pill. Must stay in sync with mastersSubtab's own default
  // ('sections' lives under 'userMasters').
  const [mastersGroup, setMastersGroup] = useState('userMasters');
  // The Manage Screens editor's 6-column grid (56/40/1fr/1fr/70/90) has a
  // wider intrinsic minimum than most tablets, let alone a phone — its own
  // breakpoint, not the shared 1024px shell one.
  const isNarrowScreens = useIsMobile(900);
  // Curated order/wording for the roles with special routing elsewhere in the
  // app (tablet shell, gate kiosk, admin bypass...) — kept as a fixed list so
  // their position/wording in the dropdown doesn't shuffle as roles are
  // edited. Anything else in PRESET_ROLES (sales, sales_manager, and any role
  // created via Manage Roles) is appended after, live — see masterTick.
  const CURATED_ROLE_ORDER = [
    {v:"admin",              l:"👑 Admin — Full Access"},
    {v:"head_chef",          l:"👨‍🍳 Head Chef — Kitchen + Store + Transport"},
    {v:"section_tablet",     l:"📱 Section Tablet — Pick SOP categories below"},
    {v:"service",            l:"🍽 F&B Dept"},
    {v:"crockery",           l:"🍶 Crockery Dept"},
    {v:"beverages",          l:"🥤 Beverages Dept"},
    {v:"fruits",             l:"🍓 Fruits Dept"},
    {v:"transport",          l:"🚛 Transport"},
    {v:"staff",              l:"👤 Basic Staff"},
  ];
  const curatedKeys = CURATED_ROLE_ORDER.map(r=>r.v);
  const extraRoleOptions = Object.keys(PRESET_ROLES)
    .filter(k=>!curatedKeys.includes(k) && !k.startsWith('section_'))
    .map(k=>({v:k, l:(PRESET_ROLES[k].icon||'🧩')+' '+PRESET_ROLES[k].label}));
  const ROLE_OPTIONS = CURATED_ROLE_ORDER.concat(extraRoleOptions);
  const ROLE_MAP = Object.fromEntries(Object.keys(PRESET_ROLES).map(k=>[k,(PRESET_ROLES[k].icon||'')+' '+PRESET_ROLES[k].label]));

  // ── Master data: departments/sections (team_departments + team_sections) and home venues ──
  const [masterTick, setMasterTick] = useState(0); // bump to force a re-render after mutating the module-level arrays below
  const bump = () => setMasterTick(t => t + 1);
  const [newDeptLabel, setNewDeptLabel] = useState("");
  const [newDeptIcon, setNewDeptIcon] = useState("");
  const [newSectionBuf, setNewSectionBuf] = useState({}); // { [deptId]: string }
  const [newVenueName, setNewVenueName] = useState("");
  const [newVenueFull, setNewVenueFull] = useState("");
  const [newVenueCode, setNewVenueCode] = useState("");

  // ── Role Manager (V93) ──
  const [roleEditKey, setRoleEditKey] = useState(null); // null = list view, "" = creating, else editing that key
  const [roleForm, setRoleForm] = useState({label:"",icon:"🧩",tier:2,screens:[],subAccess:{}});
  // Which screen's sub-tab (view/edit) panel is expanded in the Tab Access
  // grid — only one at a time, reset whenever the role editor opens/closes.
  const [expandedScreenId, setExpandedScreenId] = useState(null);
  function slugifyRoleKey(s){ return (s||'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''); }
  function openRoleCreate(){ setRoleForm({label:"",icon:"🧩",tier:2,screens:[],subAccess:{}}); setRoleEditKey(""); setExpandedScreenId(null); }
  function openRoleEdit(key){
    var r = PRESET_ROLES[key]||{};
    setRoleForm({label:r.label||"",icon:r.icon||"🧩",tier:r.tier||2,screens:[...(r.screens||[])],subAccess:JSON.parse(JSON.stringify(r.subAccess||{}))});
    setRoleEditKey(key);
    setExpandedScreenId(null);
  }
  function saveRole(){
    var label = (roleForm.label||'').trim();
    if(!label){ window.alert('Role name is required.'); return; }
    var key = roleEditKey;
    if(key===""){
      key = slugifyRoleKey(label);
      if(!key){ window.alert('Role name must contain at least one letter or number.'); return; }
      if(PRESET_ROLES[key]){ window.alert('A role with key "'+key+'" already exists (from the name "'+(PRESET_ROLES[key].label)+'"). Pick a different name.'); return; }
    }
    var prevElevated = (PRESET_ROLES[key]&&PRESET_ROLES[key].elevated)||[];
    var isBuiltin = !!PRESET_ROLES_DEFAULT[key] || !!(PRESET_ROLES[key]&&PRESET_ROLES[key].isBuiltin);
    // A screen granted full access through `screens` ignores its sub_access
    // entry (full always wins) — strip the overlap here too, same direction
    // hydratePermissions already enforces, so what's saved matches what the
    // very next hydrate would normalize it down to anyway.
    var subAccess = normalizeSubAccess(roleForm.subAccess||{});
    (roleForm.screens||[]).forEach(function(sid){ delete subAccess[sid]; });
    var def = {label:label, icon:(roleForm.icon||'🧩').trim()||'🧩', tier:Number(roleForm.tier)||2, screens:roleForm.screens||[], elevated:prevElevated, subAccess:subAccess, isBuiltin:isBuiltin};
    supabase.from('role_definitions').upsert({role_key:key,label:def.label,icon:def.icon,tier:def.tier,screens:def.screens,elevated:def.elevated,sub_access:def.subAccess,is_builtin:isBuiltin,updated_at:new Date().toISOString()},{onConflict:'role_key'})
      .then(r=>{if(r.error){console.error('Role save err:',r.error);window.alert('Failed to save role: '+r.error.message);}});
    setRoleDefinition(key, def);
    logActivity('access',(roleEditKey===""?'Role created: ':'Role updated: ')+label,roleEditKey===""?'role_add':'role_update',{roleKey:key,subAccess:subAccess},currentUser?.id);
    setRoleEditKey(null);
    bump();
  }
  function confirmDeleteRole(key){
    var r = PRESET_ROLES[key];
    if(!r) return;
    if(PRESET_ROLES_DEFAULT[key] || r.isBuiltin){ window.alert('"'+r.label+'" is a system role and can\'t be deleted — but you can still edit which tabs it includes.'); return; }
    var inUse = safeArr(empDb).filter(s=>s.role===key).length;
    if(inUse>0){ window.alert('Cannot delete "'+r.label+'" — '+inUse+' staff member(s) still have this role. Reassign them first.'); return; }
    if(!window.confirm('Delete role "'+r.label+'"? This cannot be undone.')) return;
    supabase.from('role_definitions').delete().eq('role_key',key).then(res=>{
      if(res.error){ window.alert('Could not delete role: '+res.error.message); return; }
      deleteRoleDefinition(key);
      logActivity('access','Role deleted: '+r.label,'role_delete',{roleKey:key},currentUser?.id);
      bump();
    });
  }

  // ── Screen Manager ("Manage Screens") ──
  // Unlike roles, a screen's KEY always corresponds to a real component
  // (renderScreen()'s switch in App.jsx) — there's no meaningful "create a
  // brand-new screen from here" or "delete one" the way there is for roles.
  // What IS editable: label, icon, which group header it falls under
  // (reorder/regroup), and whether it's hidden app-wide. The full list is
  // saved as one batch, same pattern as the Service Checklist Manager below.
  const [screenItems, setScreenItems] = useState([]); // [{screen_key,label,icon,group,hidden}]
  const [screenSaving, setScreenSaving] = useState(false);
  function openScreenManager(){
    setScreenItems(Object.keys(SCREEN_PERMISSIONS).map(function(k){
      var sp = SCREEN_PERMISSIONS[k];
      return {screen_key:k, label:sp.label, icon:sp.icon||'', group:sp.group||'', hidden:!!sp.hidden};
    }));
  }
  function moveScreenItem(idx,dir){
    setScreenItems(function(p){
      var arr=[...p]; var swap=idx+dir;
      if(swap<0||swap>=arr.length) return arr;
      var t=arr[idx]; arr[idx]=arr[swap]; arr[swap]=t;
      return arr;
    });
  }
  function updateScreenItem(idx,patch){
    setScreenItems(function(p){ var arr=[...p]; arr[idx]={...arr[idx],...patch}; return arr; });
  }
  async function saveScreenItems(){
    setScreenSaving(true);
    try{
      var rows = screenItems.map(function(it,i){
        var fallback = SCREEN_PERMISSIONS_DEFAULT[it.screen_key]||{};
        return {
          screen_key: it.screen_key,
          label: (it.label||'').trim() || fallback.label || it.screen_key,
          icon: (it.icon||'').trim() || fallback.icon || '',
          group_name: (it.group||'').trim() || null,
          sort_order: i,
          is_builtin: true,
          is_hidden: !!it.hidden,
          updated_at: new Date().toISOString(),
        };
      });
      var {error} = await supabase.from('screen_definitions').upsert(rows,{onConflict:'screen_key'});
      if(error) throw error;
      setScreenDefinitions(rows);
      logActivity('access','Screens updated ('+rows.length+' items)','screens_update',{},currentUser?.id);
    }catch(e){ window.alert('Save failed: '+e.message); }
    setScreenSaving(false);
  }

  // ── Masters tab subtabs — mutually exclusive, each subtab's own content
  // visible purely because `mastersSubtab` names it (never re-derived from a
  // show/hide flag an editor's own Save/Cancel button also touches — that
  // used to blank the tab right after a successful save). Switching subtabs
  // reuses each editor's own existing open-logic (openScreenManager
  // populates its edit buffer; the others have none to populate) exactly
  // once per subtab click — never re-run just from
  // switching the Staff Directory/Masters top-level tab, which would
  // silently discard an in-progress edit. ──
  // Two-level nav: a MAIN tab per group (User Masters / Kitchen Manpower /
  // Service Manpower / Consumption Rules), each with its own row of
  // sub-tabs underneath — Consumption Rules has none here because it
  // already nests its own 2 sub-tabs INSIDE ConsumptionRulesConfig, the
  // exact pattern the other 3 groups now follow one level up. `tabs:null`
  // means "this group's own key IS its mastersSubtab" (nothing to pick
  // between at this level).
  const MASTERS_GROUPS = [
    {key:'userMasters', icon:'🗂', label:T2("User Masters"), tabs:[
      {key:'sections', icon:'🗂', label:T2("Sections & Venues")},
      {key:'roles', icon:'🧩', label:T2("Roles")},
      {key:'screens', icon:'🧭', label:T2("Screens")},
    ]},
    {key:'kitchenManpower', icon:'🍽', label:T2("Kitchen Manpower"), tabs:[
      {key:'manpowerRules', icon:'🍽', label:T2("Manpower Plan Rules")},
      {key:'sectionTimings', icon:'⏱', label:T2("Day Sheet Section Timings")},
    ]},
    {key:'serviceManpower', icon:'🧑‍🍳', label:T2("Service Manpower"), tabs:[
      {key:'serviceBaselines', icon:'🧑‍🍳', label:T2("Service Manpower Baselines")},
      {key:'menuSectionCategories', icon:'🗒', label:T2("Menu Section Categories")},
    ]},
    {key:'consumptionRules', icon:'📊', label:T2("Consumption Rules"), tabs:null},
  ];
  function selectMastersSubtab(key){
    setMastersSubtab(key);
    if(key==='roles') setRoleEditKey(null);
    if(key==='screens') openScreenManager();
  }
  function selectMastersGroup(key){
    // Re-clicking the ALREADY-active group must be a no-op on mastersSubtab
    // — otherwise it snaps back to that group's first sub-tab every time,
    // unmounting (and silently discarding any in-progress edit in) whichever
    // sub-tab the admin had actually navigated to within this same group.
    if(key===mastersGroup) return;
    setMastersGroup(key);
    var g = MASTERS_GROUPS.find(function(gg){ return gg.key===key; });
    // Entering a DIFFERENT group always lands on its first sub-tab (or, for
    // a tabs:null group, the group's own key) — never leaves mastersSubtab
    // pointing at a different group's editor while this one's content area
    // tries to render.
    selectMastersSubtab(g && g.tabs && g.tabs.length ? g.tabs[0].key : key);
  }

  // ── FP re-open code — a shared code staff must enter to unlock a Function
  // Plan that's been marked final, so re-opening a locked FP takes more than
  // just typing a reason into the existing prompt. Single global value
  // (app_settings table), not per-staff — admin-only to set. ──
  const [fpCodeDraft, setFpCodeDraft] = useState(APP_SETTINGS.fp_unlock_code || "");
  const [fpCodeSaving, setFpCodeSaving] = useState(false);
  async function saveFpCode(){
    var code = fpCodeDraft.trim();
    setFpCodeSaving(true);
    try{
      var {error} = await supabase.from('app_settings').upsert({key:'fp_unlock_code', value:code||null, updated_at:new Date().toISOString()}, {onConflict:'key'});
      if(error) throw error;
      setAppSetting('fp_unlock_code', code);
      logActivity('access', code?'FP re-open code updated':'FP re-open code cleared','fp_code_update',{},currentUser?.id);
    }catch(e){ window.alert('Save failed: '+e.message); }
    setFpCodeSaving(false);
  }

  // ── Menu package unlock code — same shared-code pattern as the FP re-open
  // code above, just for the Menu Packages tab's own package-lock feature:
  // once an admin locks a package, anyone (including other admins) needs
  // this code to unlock it again and go back to editing its dishes/sections/
  // pricing. Leave blank to allow unlocking with just a confirmation. ──
  const [pkgCodeDraft, setPkgCodeDraft] = useState(APP_SETTINGS.package_unlock_code || "");
  const [pkgCodeSaving, setPkgCodeSaving] = useState(false);
  async function savePkgCode(){
    var code = pkgCodeDraft.trim();
    setPkgCodeSaving(true);
    try{
      var {error} = await supabase.from('app_settings').upsert({key:'package_unlock_code', value:code||null, updated_at:new Date().toISOString()}, {onConflict:'key'});
      if(error) throw error;
      setAppSetting('package_unlock_code', code);
      logActivity('access', code?'Package unlock code updated':'Package unlock code cleared','package_code_update',{},currentUser?.id);
    }catch(e){ window.alert('Save failed: '+e.message); }
    setPkgCodeSaving(false);
  }

  function updateDept(deptId, patch){
    var d = TEAM_DEPTS.find(x=>x.id===deptId);
    if(!d) return;
    var newLabel = (patch.label!=null ? patch.label.trim() : d.label) || d.label;
    var newIcon  = (patch.icon!=null ? patch.icon.trim() : d.icon) || d.icon;
    if(newLabel===d.label && newIcon===d.icon) return;
    var oldLabel = d.label;
    supabase.from('team_departments').update({label:newLabel,icon:newIcon}).eq('id',deptId).then(r=>{
      if(r.error){ window.alert('Could not rename department: '+r.error.message); return; }
      d.label = newLabel; d.icon = newIcon;
      logActivity('access','Department updated: '+oldLabel+' → '+newLabel,'dept_update',{deptId:deptId},currentUser?.id);
      bump();
    });
  }
  function addDept(label, icon){
    var trimmed = (label||'').trim();
    if(!trimmed) return;
    var slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'') || 'dept';
    var existing = {}; TEAM_DEPTS.forEach(d=>{existing[d.id]=true;});
    var id = slug; if(existing[id]) id = slug+'_'+Date.now().toString(36);
    var row = {id:id, label:trimmed, icon:icon||'🏢', sort_order:TEAM_DEPTS.length, is_active:true};
    supabase.from('team_departments').insert(row).then(r=>{if(r.error){console.error('Dept add err:',r.error);window.alert('Failed to add department: '+r.error.message);}});
    TEAM_DEPTS.push({id:id, label:trimmed, icon:icon||'🏢', sections:[]});
    logActivity('access','Department added: '+trimmed,'dept_add',{deptId:id,name:trimmed},currentUser?.id);
    setNewDeptLabel(""); setNewDeptIcon("");
    bump();
  }
  function deleteDept(deptId){
    var d = TEAM_DEPTS.find(x=>x.id===deptId);
    if(!d) return;
    if((d.sections||[]).length>0){ window.alert('Cannot delete "'+d.label+'" — it still has sections. Delete or move them first.'); return; }
    if(!window.confirm('Delete department "'+d.label+'"? This cannot be undone.')) return;
    supabase.from('team_departments').delete().eq('id',deptId).then(r=>{
      if(r.error){ window.alert('Could not delete department: '+r.error.message); return; }
      var idx = TEAM_DEPTS.findIndex(x=>x.id===deptId);
      if(idx>=0) TEAM_DEPTS.splice(idx,1);
      logActivity('access','Department deleted: '+d.label,'dept_delete',{deptId:deptId},currentUser?.id);
      bump();
    });
  }
  function addSection(deptId, name){
    var trimmed = (name||'').trim();
    if(!trimmed) return;
    if(ALL_DEPARTMENTS.includes(trimmed)){ window.alert('A section named "'+trimmed+'" already exists.'); return; }
    var d = TEAM_DEPTS.find(x=>x.id===deptId);
    if(!d) return;
    var row = {name:trimmed, dept_id:deptId, sort_order:(d.sections||[]).length, is_active:true};
    supabase.from('team_sections').insert(row).then(r=>{if(r.error){console.error('Section add err:',r.error);window.alert('Failed to add section: '+r.error.message);}});
    d.sections = [...(d.sections||[]), trimmed];
    ALL_DEPARTMENTS.push(trimmed);
    logActivity('access','Section added: '+trimmed+' → '+d.label,'section_add',{deptId:deptId,name:trimmed},currentUser?.id);
    setNewSectionBuf(p=>({...p,[deptId]:""}));
    bump();
  }
  function renameSection(deptId, oldName, newName){
    var trimmed = (newName||'').trim();
    if(!trimmed || trimmed===oldName) return;
    if(ALL_DEPARTMENTS.includes(trimmed)){ window.alert('A section named "'+trimmed+'" already exists.'); bump(); return; }
    var d = TEAM_DEPTS.find(x=>x.id===deptId);
    if(!d) return;
    var idx = (d.sections||[]).indexOf(oldName);
    if(idx<0) return;
    supabase.from('team_sections').update({name:trimmed}).eq('dept_id',deptId).eq('name',oldName).then(r=>{
      if(r.error){ window.alert('Could not rename section: '+r.error.message); return; }
      d.sections[idx] = trimmed;
      var gi = ALL_DEPARTMENTS.indexOf(oldName);
      if(gi>=0) ALL_DEPARTMENTS[gi] = trimmed;
      logActivity('access','Section renamed: '+oldName+' → '+trimmed,'section_rename',{deptId:deptId,from:oldName,to:trimmed},currentUser?.id);
      bump();
    });
  }
  function deleteSection(deptId, name){
    var usedBy = safeArr(empDb).filter(s=>s.section===name).length;
    var msg = usedBy>0 ? ('⚠ '+usedBy+' staff member(s) are set to "'+name+'". Delete anyway? Their record keeps the name but it will vanish from this dropdown.') : ('Delete section "'+name+'"?');
    if(!window.confirm(msg)) return;
    var d = TEAM_DEPTS.find(x=>x.id===deptId);
    if(!d) return;
    supabase.from('team_sections').delete().eq('dept_id',deptId).eq('name',name).then(r=>{
      if(r.error){ window.alert('Could not delete section: '+r.error.message); return; }
      d.sections = (d.sections||[]).filter(s=>s!==name);
      var gi = ALL_DEPARTMENTS.indexOf(name);
      if(gi>=0) ALL_DEPARTMENTS.splice(gi,1);
      logActivity('access','Section deleted: '+name,'section_delete',{deptId:deptId,name:name},currentUser?.id);
      bump();
    });
  }
  function addVenue(name, fullName, code){
    var trimmed = (name||'').trim();
    if(!trimmed) return;
    if(VENUE_OPTIONS.includes(trimmed)){ window.alert('A venue named "'+trimmed+'" already exists.'); return; }
    var slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'') || 'venue';
    var existing = {}; HOME_VENUES.forEach(v=>{existing[v.id]=true;});
    var id = slug; if(existing[id]) id = slug+'_'+Date.now().toString(36);
    var full = (fullName||'').trim() || trimmed;
    var row = {id:id, name:trimmed, full_name:full, code:(code||'').trim().toUpperCase()||null, sort_order:HOME_VENUES.length*10+10, is_active:true, is_event_venue:true, is_staff_home:true};
    supabase.from('home_venues').insert(row).then(r=>{if(r.error){console.error('Venue add err:',r.error);window.alert('Failed to add venue: '+r.error.message);}});
    HOME_VENUES.push({id:id, name:trimmed, fullName:full, code:row.code||"", sort_order:row.sort_order, isEventVenue:true, isStaffHome:true});
    VENUE_OPTIONS.push(trimmed);
    EVENT_VENUES.push(full);
    logActivity('access','Venue added: '+trimmed,'venue_add',{venueId:id,name:trimmed},currentUser?.id);
    setNewVenueName(""); setNewVenueFull(""); setNewVenueCode("");
    bump();
  }
  // One updater for every editable field on a venue row — short name (feeds
  // VENUE_OPTIONS/staff Home Venue), full name (feeds EVENT_VENUES/the event
  // dropdowns), code, and which of those two lists it belongs in.
  function updateVenue(venueId, field, value){
    var v = HOME_VENUES.find(x=>x.id===venueId);
    if(!v) return;
    if(field==='name'){
      var trimmed = (value||'').trim();
      if(!trimmed || trimmed===v.name) return;
      if(VENUE_OPTIONS.includes(trimmed)){ window.alert('A venue named "'+trimmed+'" already exists.'); bump(); return; }
      var oldName = v.name;
      supabase.from('home_venues').update({name:trimmed}).eq('id',venueId).then(r=>{
        if(r.error){ window.alert('Could not rename venue: '+r.error.message); return; }
        var gi = VENUE_OPTIONS.indexOf(oldName);
        v.name = trimmed;
        if(v.isStaffHome && gi>=0) VENUE_OPTIONS[gi] = trimmed;
        logActivity('access','Venue short name renamed: '+oldName+' → '+trimmed,'venue_rename',{venueId:venueId,from:oldName,to:trimmed},currentUser?.id);
        bump();
      });
      return;
    }
    if(field==='fullName'){
      var trimmedFull = (value||'').trim();
      if(!trimmedFull || trimmedFull===v.fullName) return;
      var oldFull = v.fullName;
      supabase.from('home_venues').update({full_name:trimmedFull}).eq('id',venueId).then(r=>{
        if(r.error){ window.alert('Could not update venue: '+r.error.message); return; }
        var gi = EVENT_VENUES.indexOf(oldFull);
        v.fullName = trimmedFull;
        if(v.isEventVenue && gi>=0) EVENT_VENUES[gi] = trimmedFull;
        logActivity('access','Venue full name updated: '+oldFull+' → '+trimmedFull,'venue_rename',{venueId:venueId,from:oldFull,to:trimmedFull},currentUser?.id);
        bump();
      });
      return;
    }
    if(field==='code'){
      var trimmedCode = (value||'').trim().toUpperCase();
      supabase.from('home_venues').update({code:trimmedCode||null}).eq('id',venueId).then(r=>{
        if(r.error){ window.alert('Could not update venue: '+r.error.message); return; }
        v.code = trimmedCode;
        bump();
      });
      return;
    }
    if(field==='isEventVenue' || field==='isStaffHome'){
      var col = field==='isEventVenue' ? 'is_event_venue' : 'is_staff_home';
      var next = !v[field];
      supabase.from('home_venues').update({[col]:next}).eq('id',venueId).then(r=>{
        if(r.error){ window.alert('Could not update venue: '+r.error.message); return; }
        v[field] = next;
        if(field==='isEventVenue'){
          var ei = EVENT_VENUES.indexOf(v.fullName);
          if(next && ei<0) EVENT_VENUES.push(v.fullName);
          if(!next && ei>=0) EVENT_VENUES.splice(ei,1);
        } else {
          var si = VENUE_OPTIONS.indexOf(v.name);
          if(next && si<0) VENUE_OPTIONS.push(v.name);
          if(!next && si>=0) VENUE_OPTIONS.splice(si,1);
        }
        bump();
      });
    }
  }
  function deleteVenue(venueId){
    var v = HOME_VENUES.find(x=>x.id===venueId);
    if(!v) return;
    var usedBy = safeArr(empDb).filter(s=>s.venue===v.name).length;
    var msg = usedBy>0 ? ('⚠ '+usedBy+' staff member(s) have "'+v.name+'" set as home venue. Delete anyway? Their record keeps it but it will vanish from this dropdown.') : ('Delete venue "'+v.name+'"?');
    if(!window.confirm(msg)) return;
    supabase.from('home_venues').delete().eq('id',venueId).then(r=>{
      if(r.error){ window.alert('Could not delete venue: '+r.error.message); return; }
      var idx = HOME_VENUES.findIndex(x=>x.id===venueId);
      if(idx>=0) HOME_VENUES.splice(idx,1);
      var gi = VENUE_OPTIONS.indexOf(v.name);
      if(gi>=0) VENUE_OPTIONS.splice(gi,1);
      var ei = EVENT_VENUES.indexOf(v.fullName);
      if(ei>=0) EVENT_VENUES.splice(ei,1);
      logActivity('access','Venue deleted: '+v.name,'venue_delete',{venueId:venueId},currentUser?.id);
      bump();
    });
  }

  // ── State ──
  const blankForm = {staff_id:"",name:"",role:"staff",section:"",dept:"kitchen",pin:"1111",is_active:true,venue:"",sop_categories:[]};
  const [showAdd, setShowAdd] = useState(false);
  const [editId, setEditId]   = useState(null);
  const [delId, setDelId]     = useState(null);
  const [search, setSearch]   = useState("");
  const [filterRole, setFilterRole] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterDept, setFilterDept] = useState("all");
  const [showBasicStaff, setShowBasicStaff] = useState(false);
  const [form, setForm]       = useState(blankForm);
  const [addMode, setAddMode] = useState("staff");
  // A staff member's PIN is now the password on their linked Supabase Auth
  // account -- Postgres/GoTrue never expose a password back out through any
  // API, to anyone, regardless of privilege. "Reveal PIN" is therefore not
  // just locked down, it's categorically impossible now; resetPinTarget
  // drives a blind "set a new PIN" prompt instead (see resetStaffPin below).
  const [resetPinTarget, setResetPinTarget] = useState(null); // {staff_id, name} | null
  const [resetPinValue, setResetPinValue] = useState("");
  const [resetPinError, setResetPinError] = useState("");
  const [resetPinBusy, setResetPinBusy] = useState(false);
  async function resetStaffPin(){
    if(!resetPinTarget) return;
    const next = resetPinValue.trim();
    // Exactly 4 -- the login input itself caps entry at 4 digits, so a
    // longer PIN set here could never actually be typed back in at login.
    if(!/^\d{4}$/.test(next)){ setResetPinError("PIN must be 4 digits."); return; }
    setResetPinBusy(true); setResetPinError("");
    const resp = await supabase.functions.invoke('admin-staff-auth', { body: { action:'reset_pin', staff_id: resetPinTarget.staff_id, new_pin: next } }).catch(e=>({error:e}));
    setResetPinBusy(false);
    if(resp.error || !resp.data?.ok){
      setResetPinError("Could not reset PIN: " + (resp.data?.reason || resp.error?.message || 'unknown error'));
      return;
    }
    setResetPinTarget(null);
    setResetPinValue("");
  }

  // Permission modal state
  const [permStaff, setPermStaff] = useState(null);
  const [editPerms, setEditPerms] = useState([]);
  // Per-staff granular sub-tab (view/edit) override — independent of
  // editPerms above, and (unlike editPerms) always wins for a given screen
  // regardless of whether that screen's own toggle is on, including for an
  // admin: this is how one specific admin gets dialed down below the shared
  // "admin" role without touching every other admin. See getScreenAccess in
  // permissions.js.
  const [editSubAccess, setEditSubAccess] = useState({});
  const [expandedPermScreenId, setExpandedPermScreenId] = useState(null);
  const [copyFromId, setCopyFromId] = useState("");
  const [selected, setSelected]   = useState(new Set());

  const getSID = s => s.staffListId||s.staff_id||s.id;

  // ── Bulk actions ──
  // Each syncToServer call here was fire-and-forget with no .catch of its
  // own, so a failed write in the middle of a bulk action was completely
  // silent — the local list still showed every row as changed, Access
  // Manager closed out normally, and nothing ever told the admin that row
  // never actually reached Supabase. Collecting failures and reporting a
  // single summary alert (same pattern backfillHindiNames already uses)
  // surfaces that without spamming one alert per failed row.
  function bulkRemoveAccess() {
    if (!window.confirm('Remove access for ' + selected.size + ' staff?')) return;
    setEmpDb(prev => prev.map(s =>
      selected.has(getSID(s)) ? {...s, role:'staff', custom_screens:null, permissions:null} : s
    ));
    const failed = [];
    const ids = [...selected];
    Promise.allSettled(ids.map(id => {
      const s = safeArr(empDb).find(x => getSID(x) === id);
      if (!s || !syncToServer) return Promise.resolve();
      return syncToServer('upsert', {...s, role:'staff', custom_screens:null, permissions:null}).catch(e => { failed.push(id); console.error('[bulkRemoveAccess]', id, e); });
    })).then(() => { if (failed.length) alert('Failed to save for ' + failed.length + ' of ' + ids.length + ' staff — try again for: ' + failed.join(', ')); });
    setSelected(new Set());
  }
  function bulkDeactivate() {
    if (!window.confirm('Deactivate ' + selected.size + ' staff?')) return;
    setEmpDb(prev => prev.map(s =>
      selected.has(getSID(s)) ? {...s, is_active:false} : s
    ));
    const failed = [];
    const ids = [...selected];
    Promise.allSettled(ids.map(id => {
      const s = safeArr(empDb).find(x => getSID(x) === id);
      if (!s || !syncToServer) return Promise.resolve();
      return syncToServer('upsert', {...s, is_active:false}).catch(e => { failed.push(id); console.error('[bulkDeactivate]', id, e); });
    })).then(() => { if (failed.length) alert('Failed to save for ' + failed.length + ' of ' + ids.length + ' staff — try again for: ' + failed.join(', ')); });
    setSelected(new Set());
  }
  function exportCSV() {
    const rows = staff;
    const headers = ["Staff ID","Name","Role","Section","Department","Home Venue","Status","SOP Categories","Joining Date"];
    const esc = v => { const s = (v==null?"":String(v)); return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s; };
    const lines = [headers.join(",")];
    rows.forEach(s=>{
      const sid = s.staffListId||s.staff_id||s.id;
      const roleLabel = ROLE_MAP[s.role]||s.role||"";
      const isActive = s.is_active!==false&&s.active!==false;
      const deptLabel = ((TEAM_DEPTS||[]).find(d=>d.id===(s.dept||"kitchen"))||{}).label||s.dept||"";
      const cats = Array.isArray(s.sop_categories)?s.sop_categories.map(c=>{const rc=(RECIPE_DB.cats||[]).find(x=>x.id===c);return rc?rc.name:c;}).join(" + "):"";
      lines.push([sid,s.name||"",roleLabel,s.section||"",deptLabel,s.venue||"",isActive?"Active":"Inactive",cats,s.joining||""].map(esc).join(","));
    });
    const csv = lines.join("\r\n");
    const blob = new Blob([csv], {type:"text/csv;charset=utf-8;"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ambria_staff_export_"+TODAY+".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    logActivity('access','Exported staff list CSV ('+rows.length+' rows)','staff_export',{count:rows.length},currentUser?.id);
  }
  function bulkDelete() {
    if (!window.confirm('PERMANENTLY DELETE ' + selected.size + ' staff?')) return;
    const ids = [...selected];
    // Snapshot auth_user_id for each target BEFORE removing them from empDb
    // below -- same reasoning as the single-delete path (deleteStaff): a
    // leftover auth.users account blocks ever re-adding someone under the
    // same staff_id later (the synthetic email would already be taken).
    const authUserIds = safeArr(empDb).filter(s => selected.has(getSID(s)) && s.auth_user_id).map(s => s.auth_user_id);
    setEmpDb(prev => prev.filter(s => !selected.has(getSID(s))));
    const failed = [];
    Promise.allSettled(ids.map(id => {
      if (!syncToServer) return Promise.resolve();
      return syncToServer('delete', {staff_id:id}).catch(e => { failed.push(id); console.error('[bulkDelete]', id, e); });
    })).then(() => { if (failed.length) alert('Failed to delete ' + failed.length + ' of ' + ids.length + ' staff — try again for: ' + failed.join(', ')); });
    authUserIds.forEach(authUserId => {
      supabase.functions.invoke('admin-staff-auth', { body:{ action:'delete', auth_user_id: authUserId } }).catch(e=>console.error('[bulkDelete] auth cleanup failed:', authUserId, e));
    });
    setSelected(new Set());
  }

  // ── Access control ──
  const canAdd   = hasPermission(currentUser, "access.add");
  const canEdit  = hasPermission(currentUser, "access.edit");
  const canDel   = hasPermission(currentUser, "access.delete");
  const canPerms = hasPermission(currentUser, "access.perms");

  // ── Permission helpers ──
  function permCounts(s) {
    const ep = getEffectivePerms(s);
    const screenCount = Object.keys(SCREEN_PERMISSIONS).filter(sid => {
      const sp = SCREEN_PERMISSIONS[sid];
      return sp.perms.some(p => ep.includes(p.id));
    }).length;
    return { total: screenCount };
  }

  // ── Auto ID generation ──
  function autoGenerateId(section, dept) {
    const PREFIX_MAP = {
      "Management":"AM","Sweets":"SW","Chaat":"CT","Chinese":"CH","Tandoor":"TD",
      "Continental":"CN","Indian Curries":"IN","Bakery":"BK",
      "Service":"SV","Crockery":"CR","Beverages":"BV",
      "Transportation":"TR","ODC":"OD",
      "Main Course":"IN","Indian Main Course":"IN","Indian Tandoor":"TD",
      "Chinese & Pan Asian":"CH","Chinese & Pan-Asian":"CH",
      "Chaat Station":"CT","Indian Desserts":"SW","Savoury Halwai":"HW",
      "Soup Station":"SP","Salads":"SL","APC":"AP",
    };
    const DEPT_PREFIX_MAP = {
      "kitchen":"KT","service":"SV","crockery":"CR",
      "beverages":"BV","transport":"TR","odc":"OD",
      "management":"AM","maintenance":"MT"
    };
    var prefix;
    if (dept && DEPT_PREFIX_MAP[dept]) { prefix = DEPT_PREFIX_MAP[dept]; }
    else if (section && PREFIX_MAP[section]) { prefix = PREFIX_MAP[section]; }
    else { prefix = "ST"; }
    var existing = safeArr(empDb)
      .map(function(s) { return s.staffListId || s.staff_id || ''; })
      .filter(function(id) { return id.startsWith(prefix); })
      .map(function(id) { return parseInt(id.replace(prefix, '')) || 0; });
    var next = existing.length > 0 ? Math.max.apply(null, existing) + 1 : 1;
    return prefix + String(next).padStart(3, '0');
  }

  // ── CRUD ──
  function openAdd(){
    setAddMode("staff");
    var autoId = autoGenerateId('Management', 'management');
    setForm({...blankForm, staff_id:autoId});
    setEditId(null); setShowAdd(true);
  }
  function openEdit(s){
    const cats = Array.isArray(s.sop_categories)?s.sop_categories:[];
    // No pin field here at all anymore -- editing an existing staff member's
    // PIN is the separate "Reset PIN" button/modal (resetStaffPin), which
    // goes through admin-staff-auth since that's the only thing allowed to
    // touch a Supabase Auth password.
    setForm({staff_id:s.staffListId||s.staff_id||s.id||"",name:s.name||"",role:s.role==='section_tablet'?'section_tablet':(s.role?.startsWith('section_')?'section_tablet':s.role||"section_tablet"),section:s.section||"",dept:s.dept||"kitchen",is_active:s.is_active!==false,venue:s.venue||"",sop_categories:cats});
    setEditId(s.staffListId||s.staff_id||s.id); setShowAdd(true);
  }
  async function saveForm(){
    if(!form.name.trim()||!form.staff_id.trim()) return;
    // SOP categories & tablet-style section derivation apply ONLY to section_tablet roles.
    // For any other role, section is exactly what the user picked in the Section dropdown.
    const isTablet = form.role==='section_tablet' || (form.role||'').startsWith('section_');
    if(editId){
      const updated = safeArr(empDb).find(s=>(s.staffListId||s.staff_id||s.id)===editId);
      const cats = isTablet ? (form.sop_categories||[]) : [];
      const derivedSection = (isTablet && cats.length>0) ? cats.map(c=>{const rc=(RECIPE_DB.cats||[]).find(x=>x.id===c);return rc?rc.name:c;}).join(' + ') : form.section;
      const entry = {...updated, name:form.name, role:form.role, section:derivedSection, dept:form.dept||"kitchen", is_active:form.is_active, venue:form.venue||null, sop_categories:cats.length>0?cats:null};
      setEmpDb(p=>safeArr(p).map(s=>(s.staffListId||s.staff_id||s.id)===editId?entry:s));
      if(syncToServer) syncToServer('upsert', entry).catch(e=>{console.error('[saveStaff]',e);alert('Failed to save staff change: '+(e.message||e));});
      logActivity('system', 'Staff updated: '+form.name+' ('+editId+')', 'staff_edit', {staff_id:editId, name:form.name, role:form.role}, currentUser?.id);
      setShowAdd(false); setEditId(null);
    } else {
      // Validate before creating anything -- catching this only after the
      // staff row already exists (the edge function's own validation) would
      // leave a half-created staff member with no login until someone
      // notices, deletes, and re-adds them.
      if(!/^\d{4}$/.test(form.pin||"")){ alert("PIN must be 4 digits."); return; }
      const sid = form.staff_id.toUpperCase();
      const cats = isTablet ? (form.sop_categories||[]) : [];
      const derivedSection = (isTablet && cats.length>0) ? cats.map(c=>{const rc=(RECIPE_DB.cats||[]).find(x=>x.id===c);return rc?rc.name:c;}).join(' + ') : form.section;
      const newStaff={staffListId:sid,staff_id:sid,name:form.name,role:form.role,section:derivedSection,dept:form.dept||"kitchen",is_active:true,joining:TODAY,venue:form.venue||null,sop_categories:cats.length>0?cats:null};
      setEmpDb(p=>[...safeArr(p),newStaff]);
      try{
        if(syncToServer) await syncToServer('upsert', newStaff);
      }catch(e){
        console.error('[addStaff]',e);
        alert('Failed to save new staff: '+(e.message||e));
        setEmpDb(p=>safeArr(p).filter(s=>(s.staffListId||s.staff_id||s.id)!==sid));
        return;
      }
      // The staff row exists now; this provisions the matching login (a
      // Supabase Auth account) -- needs the service role, so it's the one
      // thing here that goes through an edge function instead of a plain
      // dbUpsert. If THIS fails, the staff row still exists (visible in the
      // list, so the gap is discoverable) but nobody can log in as them yet.
      const authResp = await supabase.functions.invoke('admin-staff-auth', { body:{ action:'create', staff_id: sid, pin: form.pin } }).catch(e=>({error:e}));
      if(authResp.error || !authResp.data?.ok){
        // Reset PIN won't help recover this -- it needs an auth_user_id to
        // already exist, which is exactly what failed to get created here.
        alert('Staff record created, but login setup failed: '+(authResp.data?.reason||authResp.error?.message||'unknown error')+'. Delete this staff member and add them again to retry.');
      } else {
        setEmpDb(p=>safeArr(p).map(s=>(s.staffListId||s.staff_id||s.id)===sid?{...s,auth_user_id:authResp.data.auth_user_id}:s));
      }
      logActivity('system', 'Staff added: '+form.name+' ('+sid+')', 'staff_add', {staff_id:sid, name:form.name, role:form.role, dept:form.dept}, currentUser?.id);
      setShowAdd(false); setEditId(null);
    }
  }
  function deleteStaff(id){
    const target = safeArr(empDb).find(s=>(s.staffListId||s.staff_id||s.id)===id);
    setEmpDb(p=>safeArr(p).filter(s=>(s.staffListId||s.staff_id||s.id)!==id));
    if(syncToServer) syncToServer('delete', {staff_id:id, staffListId:id}).catch(e=>{console.error('[deleteStaff]',e);alert('Failed to delete staff: '+(e.message||e));});
    // Clean up the linked Supabase Auth account too -- a leftover one would
    // block ever re-adding a staff member under this same staff_id later
    // (the synthetic email would already be taken). Fire-and-forget, same
    // as the staff-row delete above; auth_user_id is read from the snapshot
    // taken before the row was removed from empDb.
    if(target?.auth_user_id) supabase.functions.invoke('admin-staff-auth', { body:{ action:'delete', auth_user_id: target.auth_user_id } }).catch(e=>console.error('[deleteStaff] auth cleanup failed:',e));
    logActivity('system', 'Staff deleted: '+(target?.name||id)+' ('+id+')', 'staff_delete', {staff_id:id, name:target?.name||''}, currentUser?.id);
    setDelId(null);
  }
  function toggleActive(id){
    const target = safeArr(empDb).find(s=>(s.staffListId||s.staff_id||s.id)===id);
    setEmpDb(p=>safeArr(p).map(s=>(s.staffListId||s.staff_id||s.id)===id?{...s,is_active:!s.is_active}:s));
    if(syncToServer && target) syncToServer('upsert', {...target, is_active:!target.is_active}).catch(e=>{console.error('[toggleActive]',e);alert('Failed to save: '+(e.message||e));});
  }

  // ── Permission functions ──
  function openPerms(s) {
    setPermStaff(s); setEditPerms(getEffectivePerms(s));
    setEditSubAccess(normalizeSubAccess(s.sub_access||{}));
    setExpandedPermScreenId(null);
    setCopyFromId("");
  }
  function savePerms() {
    const sid = permStaff.staffListId||permStaff.staff_id||permStaff.id;
    const subAccess = normalizeSubAccess(editSubAccess||{});
    setEmpDb(p=>safeArr(p).map(s=>(s.staffListId||s.staff_id||s.id)===sid?{...s,permissions:editPerms,sub_access:subAccess}:s));
    if(syncToServer) syncToServer('upsert', {...permStaff, permissions:editPerms, sub_access:subAccess}).catch(e=>{console.error('[savePerms]',e);alert('Failed to save permissions: '+(e.message||e));});
    setPermStaff(null);
  }
  function handleCopyFrom(fromId) {
    if (!fromId) return;
    const from = safeArr(empDb).find(s=>(s.staffListId||s.staff_id||s.id)===fromId);
    if (from) setEditPerms(getEffectivePerms(from));
    setCopyFromId(fromId);
  }
  const fld={width:"100%",padding:"10px 14px",borderRadius:10,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg,boxSizing:"border-box",minHeight:42};
  const staff = safeArr(empDb).filter(s=>{
    if(search && !s.name?.toLowerCase().includes(search.toLowerCase()) && !(s.staffListId||s.staff_id||s.id)?.toLowerCase().includes(search.toLowerCase())) return false;
    if(filterStatus==="active" && (s.is_active===false||s.active===false)) return false;
    if(filterStatus==="inactive" && s.is_active!==false&&s.active!==false) return false;
    if(filterRole==="tablet" && !s.role?.startsWith("section_")) return false;
    if(filterRole==="dept" && !["service","crockery","beverages","fruits","transport"].includes(s.role)) return false;
    // Any other non-"all" value is an exact role key — covers every role in
    // ROLE_OPTIONS (admin, head_chef, staff, sales, sales_manager, any
    // custom role from Manage Roles...), not just the handful that used to
    // get their own hardcoded pill.
    if(filterRole!=="all" && filterRole!=="tablet" && filterRole!=="dept" && s.role!==filterRole) return false;
    if(filterDept!=="all" && (s.dept||"kitchen")!==filterDept) return false;
    if(!showBasicStaff && filterRole!=="staff" && s.role==="staff") return false;
    return true;
  });
  const activeFilterCount = (filterRole!=="all"?1:0)+(filterStatus!=="all"?1:0)+(filterDept!=="all"?1:0);

  return(
    <div>
      {/* The shell's own header plate above already shows "Access Manager" +
          today's date (App.jsx), so only this screen's actions live here now. */}
      <div style={{display:"flex",justifyContent:"flex-end",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:8}}>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
          {staff.length>0&&(
            <label style={{display:"flex",alignItems:"center",gap:6,cursor:"pointer",fontSize:12,color:C.muted,padding:"8px 12px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`}}>
              <input type="checkbox" checked={selected.size===staff.length&&staff.length>0}
                onChange={()=>setSelected(selected.size===staff.length?new Set():new Set(staff.map(getSID)))}
                style={{width:15,height:15,cursor:"pointer"}}/>
              {T2("Select All")} ({staff.length})
            </label>
          )}
          <button onClick={exportCSV} disabled={staff.length===0} style={{padding:"10px 16px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:staff.length===0?C.faint:C.muted,fontSize:13,fontWeight:600,cursor:staff.length===0?"not-allowed":"pointer"}}>⬇ {T2("Export CSV")}</button>
          {canAdd&&<button onClick={openAdd} style={{padding:"10px 20px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:13,fontWeight:600,cursor:"pointer"}}>+ {T2("Add Staff")}</button>}
        </div>
      </div>

      {/* ══════ TOP-LEVEL TABS: Staff Directory / Masters ══════ */}
      {canAdd&&(
        <div style={{display:"flex",gap:6,marginBottom:16,borderBottom:`1px solid ${C.border}`}}>
          {[{key:'staff',icon:'👥',label:T2("Staff Directory")},{key:'masters',icon:'🗂',label:T2("Masters")}].map(t=>(
            <button key={t.key} onClick={()=>setTopTab(t.key)}
              style={{padding:"10px 18px",borderRadius:"10px 10px 0 0",border:"none",borderBottom:`2px solid ${topTab===t.key?C.gold:"transparent"}`,background:topTab===t.key?C.goldBg:"transparent",color:topTab===t.key?C.gold:C.muted,fontSize:13,fontWeight:600,cursor:"pointer",marginBottom:-1}}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>
      )}

      {/* ══════ MASTERS TAB ══════ */}
      {canAdd&&topTab==='masters'&&(function(){
        var activeGroup = MASTERS_GROUPS.find(function(g){ return g.key===mastersGroup; });
        var activeTabs = activeGroup && activeGroup.tabs;
        return (
        <div style={{marginBottom:16}}>
          {/* Main tabs — one per group, same underline style the outer
              Staff Directory/Masters tab strip uses, so this reads as a
              second-level tab bar rather than more pills. */}
          <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:14,borderBottom:`1px solid ${C.border}`}}>
            {MASTERS_GROUPS.map(g=>(
              <button key={g.key} onClick={()=>selectMastersGroup(g.key)}
                style={{padding:"9px 16px",borderRadius:"10px 10px 0 0",border:"none",borderBottom:`2px solid ${mastersGroup===g.key?C.gold:"transparent"}`,background:mastersGroup===g.key?C.goldBg:"transparent",color:mastersGroup===g.key?C.gold:C.muted,fontSize:13,fontWeight:600,cursor:"pointer",marginBottom:-1}}>
                {g.icon} {g.label}
              </button>
            ))}
          </div>

          {/* Sub-tabs — only when the active group actually has more than
              one editor to choose between (Consumption Rules doesn't; it
              nests its own 2 sub-tabs inside ConsumptionRulesConfig instead,
              one level further down). */}
          {activeTabs&&activeTabs.length>1&&(
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:14}}>
              {activeTabs.map(t=>(
                <button key={t.key} onClick={()=>selectMastersSubtab(t.key)}
                  style={{padding:"8px 14px",borderRadius:20,border:`1px solid ${mastersSubtab===t.key?C.gold:C.border}`,background:mastersSubtab===t.key?C.goldBg:C.darkCard,color:mastersSubtab===t.key?C.gold:C.muted,fontSize:12,fontWeight:600,cursor:"pointer"}}>
                  {t.icon} {t.label}
                </button>
              ))}
            </div>
          )}

          <Modal open={mastersSubtab==='sections'} onClose={()=>{}} wide embedded>
            <div style={{padding:"20px 24px",borderBottom:`1px solid ${C.border}`}}>
              <div style={{fontSize:17,fontWeight:600,color:C.text,fontFamily:"var(--font-display)"}}>🗂 {T2("Manage Sections & Venues")}</div>
              <div style={{fontSize:12,color:C.muted,marginTop:2}}>{T2("Controls the Section dropdowns and the venue master (Home Venue picker + every event-venue dropdown) — add, rename or remove without touching code.")}</div>
            </div>
            <div style={{padding:"20px 24px"}}>

              {/* ── Departments & Sections ── */}
              <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:.4,marginBottom:10}}>{T2("Departments & Sections")}</div>
              {TEAM_DEPTS.map(d=>(
                <div key={d.id+'_'+masterTick} style={{border:`1px solid ${C.border}`,borderRadius:12,padding:14,marginBottom:10,background:C.bg}}>
                  <div style={{display:"flex",gap:8,alignItems:"center",marginBottom:10}}>
                    <input defaultValue={d.icon} onBlur={e=>updateDept(d.id,{icon:e.target.value})} style={{width:42,textAlign:"center",padding:"8px 4px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:16,background:C.surface}}/>
                    <input defaultValue={d.label} onBlur={e=>updateDept(d.id,{label:e.target.value})} style={{flex:1,padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,fontWeight:600,color:C.text,background:C.surface}}/>
                    <button onClick={()=>deleteDept(d.id)} title={T2("Delete department")} style={{padding:"7px 11px",borderRadius:8,border:`1px solid ${C.redBorder}`,background:C.redBg,color:C.red,cursor:"pointer",fontSize:12}}>🗑</button>
                  </div>
                  <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>
                    {(d.sections||[]).map(sec=>(
                      <div key={sec} style={{display:"flex",alignItems:"center",background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,paddingLeft:10}}>
                        <input defaultValue={sec} onBlur={e=>{if(e.target.value.trim()!==sec) renameSection(d.id,sec,e.target.value);}} size={Math.max(6,sec.length)} style={{border:"none",background:"transparent",fontSize:12,color:C.text,padding:"6px 2px"}}/>
                        <button onClick={()=>deleteSection(d.id,sec)} title={T2("Delete section")} style={{border:"none",background:"transparent",color:C.faint,cursor:"pointer",fontSize:12,padding:"6px 8px"}}>✕</button>
                      </div>
                    ))}
                    {(d.sections||[]).length===0&&<span style={{fontSize:11,color:C.faint,fontStyle:"italic"}}>{T2("No sections yet")}</span>}
                  </div>
                  <div style={{display:"flex",gap:6}}>
                    <input value={newSectionBuf[d.id]||""} onChange={e=>setNewSectionBuf(p=>({...p,[d.id]:e.target.value}))}
                      onKeyDown={e=>{if(e.key==='Enter') addSection(d.id,newSectionBuf[d.id]);}}
                      placeholder={T2("+ Add section")+"…"} style={{flex:1,padding:"7px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,background:C.surface}}/>
                    <button onClick={()=>addSection(d.id,newSectionBuf[d.id])} style={{padding:"7px 14px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:600,cursor:"pointer"}}>+ {T2("Add")}</button>
                  </div>
                </div>
              ))}
              <div style={{display:"flex",gap:8,marginBottom:24}}>
                <input value={newDeptIcon} onChange={e=>setNewDeptIcon(e.target.value)} placeholder="🏢" style={{width:52,textAlign:"center",padding:"9px 4px",borderRadius:8,border:`1px solid ${C.border}`,background:C.surface}}/>
                <input value={newDeptLabel} onChange={e=>setNewDeptLabel(e.target.value)}
                  onKeyDown={e=>{if(e.key==='Enter') addDept(newDeptLabel,newDeptIcon);}}
                  placeholder={T2("New department name")+"…"} style={{flex:1,padding:"9px 10px",borderRadius:8,border:`1px solid ${C.border}`,background:C.surface}}/>
                <button onClick={()=>addDept(newDeptLabel,newDeptIcon)} style={{padding:"9px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"}}>+ {T2("Add Department")}</button>
              </div>

              {/* ── Venues — one master behind both the staff Home Venue picker
                  (short name) and the event-venue dropdowns (full name). ── */}
              <div style={{fontSize:12,fontWeight:700,color:C.muted,textTransform:"uppercase",letterSpacing:.4,marginBottom:4}}>{T2("Venues")}</div>
              <div style={{fontSize:11,color:C.faint,marginBottom:10}}>{T2("Short name feeds staff Home Venue; full name feeds the event-venue dropdowns (Edit Function, vendor booking…).")}</div>
              <div style={{display:"flex",flexDirection:"column",gap:8,marginBottom:10}}>
                {HOME_VENUES.map(v=>(
                  <div key={v.id+'_'+masterTick} style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:10,background:C.bg,border:`1px solid ${C.border}`,borderRadius:10,padding:"8px 10px"}}>
                    <div style={{display:"flex",flexDirection:"column",gap:1}}>
                      <span style={{fontSize:9,color:C.faint,textTransform:"uppercase",letterSpacing:.3}}>{T2("Short")}</span>
                      <input defaultValue={v.name} onBlur={e=>updateVenue(v.id,'name',e.target.value)} size={Math.max(6,v.name.length)} style={{border:`1px solid ${C.border}`,borderRadius:6,background:C.surface,fontSize:12,color:C.text,padding:"5px 6px"}}/>
                    </div>
                    <div style={{display:"flex",flexDirection:"column",gap:1,flex:1,minWidth:140}}>
                      <span style={{fontSize:9,color:C.faint,textTransform:"uppercase",letterSpacing:.3}}>{T2("Full name")}</span>
                      <input defaultValue={v.fullName} onBlur={e=>updateVenue(v.id,'fullName',e.target.value)} style={{border:`1px solid ${C.border}`,borderRadius:6,background:C.surface,fontSize:12,color:C.text,padding:"5px 6px",width:"100%",boxSizing:"border-box"}}/>
                    </div>
                    <div style={{display:"flex",flexDirection:"column",gap:1}}>
                      <span style={{fontSize:9,color:C.faint,textTransform:"uppercase",letterSpacing:.3}}>{T2("Code")}</span>
                      <input defaultValue={v.code} onBlur={e=>updateVenue(v.id,'code',e.target.value)} size={4} style={{border:`1px solid ${C.border}`,borderRadius:6,background:C.surface,fontSize:12,color:C.text,padding:"5px 6px",textAlign:"center",textTransform:"uppercase"}}/>
                    </div>
                    <label style={{display:"flex",alignItems:"center",gap:5,fontSize:11,color:C.muted,cursor:"pointer"}}>
                      <input type="checkbox" checked={v.isStaffHome} onChange={()=>updateVenue(v.id,'isStaffHome')}/>{T2("Home Venue")}
                    </label>
                    <label style={{display:"flex",alignItems:"center",gap:5,fontSize:11,color:C.muted,cursor:"pointer"}}>
                      <input type="checkbox" checked={v.isEventVenue} onChange={()=>updateVenue(v.id,'isEventVenue')}/>{T2("Event venue")}
                    </label>
                    <button onClick={()=>deleteVenue(v.id)} title={T2("Delete venue")} style={{marginLeft:"auto",border:"none",background:"transparent",color:C.faint,cursor:"pointer",fontSize:13,padding:"6px 8px"}}>✕</button>
                  </div>
                ))}
                {HOME_VENUES.length===0&&<span style={{fontSize:11,color:C.faint,fontStyle:"italic"}}>{T2("No venues yet")}</span>}
              </div>
              <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                <input value={newVenueName} onChange={e=>setNewVenueName(e.target.value)}
                  placeholder={T2("Short name")+"…"} style={{width:120,padding:"9px 10px",borderRadius:8,border:`1px solid ${C.border}`,background:C.surface}}/>
                <input value={newVenueFull} onChange={e=>setNewVenueFull(e.target.value)}
                  placeholder={T2("Full name (e.g. Ambria X)")+"…"} style={{flex:1,minWidth:160,padding:"9px 10px",borderRadius:8,border:`1px solid ${C.border}`,background:C.surface}}/>
                <input value={newVenueCode} onChange={e=>setNewVenueCode(e.target.value)}
                  onKeyDown={e=>{if(e.key==='Enter') addVenue(newVenueName,newVenueFull,newVenueCode);}}
                  placeholder={T2("Code")+"…"} style={{width:70,padding:"9px 10px",borderRadius:8,border:`1px solid ${C.border}`,background:C.surface,textTransform:"uppercase"}}/>
                <button onClick={()=>addVenue(newVenueName,newVenueFull,newVenueCode)} style={{padding:"9px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"}}>+ {T2("Add Venue")}</button>
              </div>
            </div>
          </Modal>

          <Modal open={mastersSubtab==='roles'} onClose={()=>setRoleEditKey(null)} wide embedded>
            <div style={{padding:"20px 24px",borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10}}>
              <div>
                <div style={{fontSize:17,fontWeight:600,color:C.text,fontFamily:"var(--font-display)"}}>🧩 {T2("Manage Roles")}</div>
                <div style={{fontSize:12,color:C.muted,marginTop:2}}>{T2("Each role is a bundle of tabs. Create a new role or edit what an existing one includes — changes apply to everyone with that role.")}</div>
              </div>
              {roleEditKey===null&&<button onClick={openRoleCreate} style={{padding:"9px 16px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:700,cursor:"pointer",whiteSpace:"nowrap"}}>+ {T2("New Role")}</button>}
            </div>
            <div style={{padding:"18px 24px"}}>
              {roleEditKey===null ? (
                /* ── List view ── */
                <div style={{display:"flex",flexDirection:"column",gap:8}} key={masterTick}>
                  {Object.keys(PRESET_ROLES).sort((a,b)=>(PRESET_ROLES[b].tier||0)-(PRESET_ROLES[a].tier||0)||a.localeCompare(b)).map(function(key){
                    var r = PRESET_ROLES[key];
                    var count = safeArr(empDb).filter(function(s){return s.role===key;}).length;
                    var isBuiltin = !!PRESET_ROLES_DEFAULT[key] || !!r.isBuiltin;
                    var isAdmin = key==='admin';
                    var subCount = Object.keys(r.subAccess||{}).length;
                    return (
                      <div key={key} style={{display:"flex",alignItems:"center",gap:12,padding:"12px 14px",borderRadius:10,border:`1px solid ${C.border}`,background:C.bg}}>
                        <span style={{fontSize:20}}>{r.icon||'🧩'}</span>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                            <span style={{fontSize:13,fontWeight:700,color:C.text}}>{r.label}</span>
                            {isBuiltin&&<span style={{fontSize:9,fontWeight:700,padding:"2px 6px",borderRadius:5,background:C.darkCard,color:C.muted}}>{T2("SYSTEM")}</span>}
                          </div>
                          <div style={{fontSize:11,color:C.muted,marginTop:2}}>
                            {(r.screens||[]).length+' '+T2("tabs")}{subCount>0?(' + '+subCount+' '+T2("custom")):''} · {count} {count===1?T2("staff member"):T2("staff members")}
                            {isAdmin&&<> · <span style={{color:C.amber}}>{T2("PRATIK always keeps full access regardless")}</span></>}
                          </div>
                        </div>
                        <button onClick={function(){openRoleEdit(key);}} style={{padding:"7px 14px",borderRadius:8,background:C.darkCard,border:`1px solid ${C.border}`,color:C.text,fontSize:11,fontWeight:600,cursor:"pointer"}}>✏️ {T2("Edit")}</button>
                        {!isBuiltin&&<button onClick={function(){confirmDeleteRole(key);}} title={T2("Delete role")} style={{padding:"7px 10px",borderRadius:8,background:C.redBg,border:`1px solid ${C.redBorder}`,color:C.red,fontSize:11,fontWeight:600,cursor:"pointer"}}>🗑</button>}
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* ── Create/Edit form ── */
                <div>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 90px",gap:12,marginBottom:16}}>
                    <div>
                      <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Role name")} *</div>
                      <input value={roleForm.label} onChange={function(e){setRoleForm(function(p){return {...p,label:e.target.value};});}} placeholder="e.g. Sales Rep" style={fld}/>
                      {roleEditKey===""&&roleForm.label.trim()&&<div style={{fontSize:10,color:C.faint,marginTop:4}}>{T2("Key")}: {slugifyRoleKey(roleForm.label)||'—'}</div>}
                    </div>
                    <div>
                      <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Icon")}</div>
                      <input value={roleForm.icon} onChange={function(e){setRoleForm(function(p){return {...p,icon:e.target.value};});}} maxLength={4} style={{...fld,textAlign:"center",fontSize:18}}/>
                    </div>
                  </div>
                  <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:10,textTransform:"uppercase",letterSpacing:.6}}>{T2("Tab access")}</div>
                  <div style={{display:"grid",gridTemplateColumns:isNarrowScreens?"1fr":"1fr 1fr",gap:6,marginBottom:16}}>
                    {Object.keys(SCREEN_PERMISSIONS).map(function(sid){
                      var screen = SCREEN_PERMISSIONS[sid];
                      // The registry (which sub-tabs exist, and whether each
                      // supports view/edit/both) always comes from the code
                      // fallback, same reasoning as `perms` above — never
                      // DB-editable, it's wired into real component code.
                      var registry = SCREEN_PERMISSIONS_DEFAULT[sid]&&SCREEN_PERMISSIONS_DEFAULT[sid].tabs;
                      var isFull = (roleForm.screens||[]).includes(sid);
                      var customTabs = (roleForm.subAccess||{})[sid];
                      var isCustom = !isFull && customTabs && Object.keys(customTabs).length>0;
                      var isExpanded = expandedScreenId===sid;
                      function cycleOff(){
                        setRoleForm(function(p){
                          var sub = {...(p.subAccess||{})};
                          delete sub[sid];
                          return {...p, screens:(p.screens||[]).filter(function(s){return s!==sid;}), subAccess:sub};
                        });
                        if(isExpanded) setExpandedScreenId(null);
                      }
                      function cycleFull(){
                        setRoleForm(function(p){
                          var sub = {...(p.subAccess||{})};
                          delete sub[sid];
                          return {...p, screens:(p.screens||[]).concat([sid]), subAccess:sub};
                        });
                        if(isExpanded) setExpandedScreenId(null);
                      }
                      function setTabLevel(tabKey, level){
                        setRoleForm(function(p){
                          var wasFull = (p.screens||[]).includes(sid);
                          var sub = {...(p.subAccess||{})};
                          var screenSub = {...(sub[sid]||{})};
                          if(wasFull){
                            // Converting Full -> Custom: seed every tab at
                            // its safest level first, then apply this one
                            // change — never silently keep full-everywhere
                            // behaviour under a "Custom" label.
                            screenSub = {};
                            registry.forEach(function(rt){ screenSub[rt.key] = rt.levels.indexOf('view')>=0 ? 'view' : rt.levels[0]; });
                          }
                          if(level) screenSub[tabKey] = level; else delete screenSub[tabKey];
                          if(Object.keys(screenSub).length===0) delete sub[sid]; else sub[sid] = screenSub;
                          return {...p, screens:(p.screens||[]).filter(function(s){return s!==sid;}), subAccess:sub};
                        });
                      }
                      return (
                        <div key={sid} style={isExpanded?{gridColumn:"1 / -1"}:undefined}>
                          <div onClick={function(){ if(isFull||isCustom) cycleOff(); else cycleFull(); }}
                            style={{display:"flex",alignItems:"center",gap:10,padding:"10px 14px",borderRadius:10,border:`1px solid ${(isFull||isCustom)?C.green+"40":C.borderLight}`,background:isCustom?C.amber+"15":(isFull?C.greenBg+"20":"transparent"),cursor:"pointer",transition:"all .15s"}}>
                            <PToggle on={isFull||isCustom} onChange={function(){}}/>
                            <span style={{fontSize:16}}>{screen.icon}</span>
                            <span style={{fontSize:12,fontWeight:(isFull||isCustom)?600:400,color:isFull?C.green:(isCustom?C.amber:C.faint),flex:1,minWidth:0}}>{screen.label}</span>
                            {isCustom&&<span style={{fontSize:9,fontWeight:700,padding:"2px 6px",borderRadius:5,background:C.amber+"25",color:C.amber,whiteSpace:"nowrap"}}>{T2("Custom")} · {Object.keys(customTabs).length}/{registry.length}</span>}
                            {registry&&registry.length>0&&
                              <button onClick={function(e){e.stopPropagation();setExpandedScreenId(isExpanded?null:sid);}}
                                style={{padding:"3px 7px",borderRadius:6,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:10,cursor:"pointer",flexShrink:0}}>{isExpanded?'▲':'▼'}</button>}
                          </div>
                          {isExpanded&&registry&&
                            <div style={{padding:"10px 14px",marginTop:4,borderRadius:10,border:`1px solid ${C.borderLight}`,background:C.bg,display:"flex",flexDirection:"column",gap:8}}>
                              {registry.map(function(t){
                                var lvl = isFull ? (t.levels.indexOf('edit')>=0?'edit':'view') : ((customTabs||{})[t.key]||'none');
                                return (
                                  <div key={t.key} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
                                    <span style={{fontSize:12,color:C.text}}>{t.label}</span>
                                    <div style={{display:"flex",gap:4}}>
                                      {t.levels.length>1&&
                                        <button onClick={function(){setTabLevel(t.key,null);}} style={{padding:"4px 10px",borderRadius:6,fontSize:10,fontWeight:600,cursor:"pointer",border:`1px solid ${lvl==='none'?C.border:C.borderLight}`,background:lvl==='none'?C.darkCard:"transparent",color:lvl==='none'?C.text:C.faint}}>{T2("No access")}</button>}
                                      {t.levels.indexOf('view')>=0&&
                                        <button onClick={function(){setTabLevel(t.key,'view');}} style={{padding:"4px 10px",borderRadius:6,fontSize:10,fontWeight:600,cursor:"pointer",border:`1px solid ${lvl==='view'?C.blueBorder||C.border:C.borderLight}`,background:lvl==='view'?(C.blueBg||C.darkCard):"transparent",color:lvl==='view'?(C.blue||C.text):C.faint}}>{T2("View")}</button>}
                                      {t.levels.indexOf('edit')>=0&&
                                        <button onClick={function(){setTabLevel(t.key,'edit');}} style={{padding:"4px 10px",borderRadius:6,fontSize:10,fontWeight:600,cursor:"pointer",border:`1px solid ${lvl==='edit'?C.green+"40":C.borderLight}`,background:lvl==='edit'?C.greenBg+"30":"transparent",color:lvl==='edit'?C.green:C.faint}}>{t.levels.length>1?T2("Edit"):T2("Access")}</button>}
                                    </div>
                                  </div>
                                );
                              })}
                              {!isFull&&
                                <div style={{display:"flex",gap:8,marginTop:2,paddingTop:8,borderTop:`1px solid ${C.borderLight}`}}>
                                  <button onClick={function(){setRoleForm(function(p){var sub={...(p.subAccess||{})};var screenSub={};registry.forEach(function(rt){screenSub[rt.key]=rt.levels.indexOf('view')>=0?'view':rt.levels[0];});sub[sid]=screenSub;return {...p,subAccess:sub};});}}
                                    style={{fontSize:10,fontWeight:600,color:C.muted,background:"none",border:"none",cursor:"pointer",textDecoration:"underline"}}>{T2("All View")}</button>
                                  <button onClick={function(){setRoleForm(function(p){var sub={...(p.subAccess||{})};delete sub[sid];return {...p,subAccess:sub};});}}
                                    style={{fontSize:10,fontWeight:600,color:C.muted,background:"none",border:"none",cursor:"pointer",textDecoration:"underline"}}>{T2("Clear")}</button>
                                </div>}
                            </div>}
                        </div>
                      );
                    })}
                  </div>
                  {roleEditKey!==""&&safeArr(empDb).some(function(s){return s.role===roleEditKey;})&&
                    <div style={{fontSize:11,color:C.amber,marginBottom:14}}>⚠ {T2("Changes apply immediately to everyone currently assigned this role.")}</div>}
                  <div style={{display:"flex",gap:10}}>
                    <button onClick={saveRole} style={{flex:1,padding:"12px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:13,fontWeight:600,cursor:"pointer"}}>✓ {T2("Save Role")}</button>
                    <button onClick={function(){setRoleEditKey(null);}} style={{padding:"12px 20px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:13,cursor:"pointer"}}>{T2("Cancel")}</button>
                  </div>
                </div>
              )}
            </div>
          </Modal>

          <Modal open={mastersSubtab==='screens'} onClose={()=>{}} wide embedded>
            <div style={{padding:"20px 24px",borderBottom:`1px solid ${C.border}`}}>
              <div style={{fontSize:17,fontWeight:600,color:C.text,fontFamily:"var(--font-display)"}}>🧭 {T2("Manage Screens")}</div>
              <div style={{fontSize:12,color:C.muted,marginTop:2}}>{T2("Reorder, rename, regroup, or hide any tab in the app — this is the same list every login (department, section tablet, sales, management) builds its sidebar from. A screen's key is tied to real app code, so there's no add/delete here — \"Hide\" is how you remove one for everybody without touching code.")}</div>
            </div>
            <div style={{padding:"18px 24px"}}>
              {!isNarrowScreens&&(
                <div style={{display:"grid",gridTemplateColumns:"92px 40px 1fr 1fr 70px 90px",gap:8,padding:"0 4px 8px",fontSize:10,fontWeight:700,color:C.faint,textTransform:"uppercase",letterSpacing:.5}}>
                  <span></span><span>{T2("Icon")}</span><span>{T2("Label")}</span><span>{T2("Group")}</span><span>{T2("Visible")}</span><span></span>
                </div>
              )}
              <div style={{display:"flex",flexDirection:"column",gap:6,marginBottom:16}}>
                {screenItems.map(function(it,idx){
                  var isBuiltin = !!(SCREEN_PERMISSIONS_DEFAULT[it.screen_key]);
                  var moveUp = <button onClick={function(){moveScreenItem(idx,-1);}} disabled={idx===0} title={T2("Move up")} className="kh-tapmin" style={{padding:"5px 7px",borderRadius:6,background:C.darkCard,border:`1px solid ${C.border}`,color:idx===0?C.faint:C.muted,fontSize:11,cursor:idx===0?"not-allowed":"pointer"}}>↑</button>;
                  var moveDown = <button onClick={function(){moveScreenItem(idx,1);}} disabled={idx===screenItems.length-1} title={T2("Move down")} className="kh-tapmin" style={{padding:"5px 7px",borderRadius:6,background:C.darkCard,border:`1px solid ${C.border}`,color:idx===screenItems.length-1?C.faint:C.muted,fontSize:11,cursor:idx===screenItems.length-1?"not-allowed":"pointer"}}>↓</button>;
                  var iconInput = <input value={it.icon} onChange={function(e){updateScreenItem(idx,{icon:e.target.value});}} maxLength={4} style={{...fld,minHeight:34,padding:"6px",textAlign:"center",fontSize:16}}/>;
                  var labelInput = <div><input value={it.label} onChange={function(e){updateScreenItem(idx,{label:e.target.value});}} style={{...fld,minHeight:34,padding:"6px 10px",width:"100%",boxSizing:"border-box"}}/>{!isBuiltin&&<div style={{fontSize:9,color:C.faint,marginTop:2}}>{it.screen_key}</div>}</div>;
                  var groupInput = <input value={it.group} onChange={function(e){updateScreenItem(idx,{group:e.target.value});}} placeholder={T2("(ungrouped)")} style={{...fld,minHeight:34,padding:"6px 10px",width:"100%",boxSizing:"border-box"}}/>;
                  var visToggle = <PToggle on={!it.hidden} onChange={function(){updateScreenItem(idx,{hidden:!it.hidden});}}/>;
                  if(isNarrowScreens){
                    return (
                      <div key={it.screen_key} style={{display:"flex",flexDirection:"column",gap:8,padding:"10px 12px",borderRadius:10,border:`1px solid ${C.border}`,background:it.hidden?C.darkCard:C.bg,opacity:it.hidden?.6:1}}>
                        <div style={{display:"flex",alignItems:"center",gap:8}}>
                          <div style={{display:"flex",gap:3}}>{moveUp}{moveDown}</div>
                          <div style={{width:40,flexShrink:0}}>{iconInput}</div>
                          <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:8}}>
                            {it.hidden&&<span style={{fontSize:10,color:C.red}}>{T2("Hidden")}</span>}
                            {visToggle}
                          </div>
                        </div>
                        {labelInput}
                        {groupInput}
                      </div>
                    );
                  }
                  return (
                    <div key={it.screen_key} style={{display:"grid",gridTemplateColumns:"92px 40px 1fr 1fr 70px 90px",gap:8,alignItems:"center",padding:"8px 4px",borderRadius:10,border:`1px solid ${C.border}`,background:it.hidden?C.darkCard:C.bg,opacity:it.hidden?.6:1}}>
                      <div style={{display:"flex",gap:3}}>{moveUp}{moveDown}</div>
                      {iconInput}
                      {labelInput}
                      {groupInput}
                      <div style={{display:"flex",justifyContent:"center"}}>{visToggle}</div>
                      <div style={{fontSize:10,color:it.hidden?C.red:C.faint,textAlign:"right",paddingRight:4}}>{it.hidden?T2("Hidden"):""}</div>
                    </div>
                  );
                })}
              </div>
              <div style={{fontSize:11,color:C.amber,marginBottom:14}}>⚠ {T2("Hiding a screen removes it for everyone except Admin — Admin can always come back here to turn it back on.")}</div>
              <div style={{display:"flex",gap:10}}>
                <button onClick={saveScreenItems} disabled={screenSaving} style={{flex:1,padding:"12px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:13,fontWeight:600,cursor:"pointer",opacity:screenSaving?.6:1}}>{screenSaving?T2("Saving…"):"✓ "+T2("Save Screens")}</button>
                <button onClick={openScreenManager} title={T2("Discard unsaved changes and reload")} style={{padding:"12px 20px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:13,cursor:"pointer"}}>{T2("Cancel")}</button>
              </div>
            </div>
          </Modal>

          <ManpowerRulesConfig open={mastersSubtab==='manpowerRules'} onClose={()=>{}} lang={lang} embedded />
          <ServiceManpowerBaselineConfig open={mastersSubtab==='serviceBaselines'} onClose={()=>{}} lang={lang} embedded />
          <SectionTimingConfig open={mastersSubtab==='sectionTimings'} onClose={()=>{}} lang={lang} embedded />
          <MenuSectionCategoryConfig open={mastersSubtab==='menuSectionCategories'} onClose={()=>{}} lang={lang} embedded />
          <ConsumptionRulesConfig open={mastersSubtab==='consumptionRules'} onClose={()=>{}} lang={lang} embedded />
        </div>
        );
      })()}

      {(topTab==='staff'||!canAdd)&&(<React.Fragment>

      {/* ══════ STATS ══════ */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:8,marginBottom:14}}>
        {[
          {l:T2("Total Staff"),v:safeArr(empDb).length,c:C.gold},
          {l:T2("Active"),v:safeArr(empDb).filter(s=>s.is_active!==false&&s.active!==false).length,c:C.green},
          {l:T2("Section Tablets"),v:safeArr(empDb).filter(s=>s.role?.startsWith("section_")).length,c:C.amber},
          {l:T2("Admin"),v:safeArr(empDb).filter(s=>s.role==="admin").length,c:C.purple||C.gold},
        ].map(s=>(
          <div key={s.l} style={{background:C.darkCard,borderRadius:12,padding:"12px 10px",textAlign:"center",border:`1px solid ${s.c}20`}}>
            <div style={{fontSize:22,fontWeight:800,color:s.c,lineHeight:1}}>{s.v}</div>
            <div style={{fontSize:10,color:s.c,fontWeight:600,marginTop:4}}>{s.l}</div>
          </div>
        ))}
      </div>

      {/* ══════ SECURITY — FP re-open code ══════ */}
      {canAdd&&(
        <div style={{background:C.darkCard,borderRadius:12,padding:"12px 14px",marginBottom:14,display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",border:`1px solid ${C.border}`}}>
          <div style={{flex:"1 1 220px",minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:C.text}}>🔑 {T2("FP Re-open Code")}</div>
            <div style={{fontSize:11,color:C.muted,marginTop:2}}>{T2("Staff must enter this to unlock a Function Plan that's been marked final. Leave blank to allow unlocking with just a reason, same as before.")}</div>
          </div>
          <input value={fpCodeDraft} onChange={e=>setFpCodeDraft(e.target.value)} placeholder={T2("e.g. 4821")}
            style={{width:140,padding:"9px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg}}/>
          <button onClick={saveFpCode} disabled={fpCodeSaving||fpCodeDraft.trim()===(APP_SETTINGS.fp_unlock_code||"")}
            style={{padding:"9px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:700,cursor:"pointer",opacity:(fpCodeSaving||fpCodeDraft.trim()===(APP_SETTINGS.fp_unlock_code||""))?.5:1}}>
            {fpCodeSaving?T2("Saving…"):T2("Save")}
          </button>
        </div>
      )}

      {/* ══════ SECURITY — Menu package unlock code ══════ */}
      {canAdd&&(
        <div style={{background:C.darkCard,borderRadius:12,padding:"12px 14px",marginBottom:14,display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",border:`1px solid ${C.border}`}}>
          <div style={{flex:"1 1 220px",minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:C.text}}>📦 {T2("Package Unlock Code")}</div>
            <div style={{fontSize:11,color:C.muted,marginTop:2}}>{T2("Required to unlock a menu package that's been locked in the Packages tab. Leave blank to allow unlocking with just a confirmation.")}</div>
          </div>
          <input value={pkgCodeDraft} onChange={e=>setPkgCodeDraft(e.target.value)} placeholder={T2("e.g. 4821")}
            style={{width:140,padding:"9px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg}}/>
          <button onClick={savePkgCode} disabled={pkgCodeSaving||pkgCodeDraft.trim()===(APP_SETTINGS.package_unlock_code||"")}
            style={{padding:"9px 16px",borderRadius:8,background:C.gold,color:"#fff",border:"none",fontSize:12,fontWeight:700,cursor:"pointer",opacity:(pkgCodeSaving||pkgCodeDraft.trim()===(APP_SETTINGS.package_unlock_code||""))?.5:1}}>
            {pkgCodeSaving?T2("Saving…"):T2("Save")}
          </button>
        </div>
      )}

      {/* ══════ SEARCH ══════ */}
      <input value={search} onChange={e=>setSearch(e.target.value)} placeholder={T2("Search by name or ID…")}
        style={{...fld,marginBottom:10,fontSize:13}}/>

      {/* ══════ FILTERS ══════ */}
      <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",marginBottom:14}}>
        <span style={{fontSize:11,color:C.faint,marginRight:2}}>🔍</span>
        <select value={filterRole} onChange={e=>setFilterRole(e.target.value)}
          style={{padding:"4px 10px",borderRadius:20,fontSize:11,border:`1px solid ${filterRole!=="all"?C.gold:C.border}`,color:filterRole!=="all"?C.gold:C.muted,background:filterRole!=="all"?C.goldBg:"transparent",cursor:"pointer"}}>
          <option value="all">{T2("All roles")}</option>
          <option value="tablet">📱 {T2("Section Tablets (grouped)")}</option>
          <option value="dept">🏢 {T2("Dept Roles (grouped)")}</option>
          {ROLE_OPTIONS.map(r=><option key={r.v} value={r.v}>{r.l}</option>)}
        </select>
        <div style={{width:1,height:18,background:C.border,margin:"0 2px"}}/>
        {[{v:"all",l:T2("Any status")},{v:"active",l:"✅ Active"},{v:"inactive",l:"🔴 Inactive"}].map(f=>(
          <button key={f.v} onClick={()=>setFilterStatus(f.v)} style={{padding:"4px 12px",borderRadius:20,fontSize:11,fontWeight:filterStatus===f.v?600:400,cursor:"pointer",background:filterStatus===f.v?C.greenBg:"transparent",border:`1px solid ${filterStatus===f.v?C.green:C.border}`,color:filterStatus===f.v?C.green:C.muted,transition:"all .15s"}}>{f.l}</button>
        ))}
        <div style={{width:1,height:18,background:C.border,margin:"0 2px"}}/>
        <select value={filterDept} onChange={e=>setFilterDept(e.target.value)} style={{padding:"4px 10px",borderRadius:20,fontSize:11,border:`1px solid ${filterDept!=="all"?C.gold:C.border}`,color:filterDept!=="all"?C.gold:C.muted,background:filterDept!=="all"?C.goldBg:"transparent",cursor:"pointer"}}>
          <option value="all">{T2("All depts")}</option>
          <option value="kitchen">Kitchen</option>
          <option value="service">Service</option>
          <option value="crockery">Crockery</option>
          <option value="beverages">Beverages</option>
          <option value="transport">Transport</option>
          <option value="management">Management</option>
          <option value="maintenance">Maintenance</option>
          <option value="odc">ODC</option>
        </select>
        {activeFilterCount>0&&<button onClick={()=>{setFilterRole("all");setFilterStatus("all");setFilterDept("all");}} style={{padding:"4px 10px",borderRadius:20,fontSize:10,cursor:"pointer",background:C.redBg,border:`1px solid ${C.redBorder}`,color:C.red}}>✕ {T2("Clear")} ({activeFilterCount})</button>}
        <button onClick={()=>setShowBasicStaff(v=>!v)} title={T2("Basic Staff are hidden by default")} style={{padding:"4px 12px",borderRadius:20,fontSize:11,fontWeight:showBasicStaff?600:400,cursor:"pointer",background:showBasicStaff?C.goldBg:"transparent",border:`1px solid ${showBasicStaff?C.gold:C.border}`,color:showBasicStaff?C.gold:C.muted,transition:"all .15s"}}>{showBasicStaff?"👤 "+T2("Basic staff shown"):"👤 "+T2("Show basic staff")}</button>
        <span style={{fontSize:11,color:C.faint,marginLeft:"auto"}}>{staff.length} {T2("shown")}</span>
      </div>

      {/* ══════ ADD / EDIT STAFF MODAL ══════ */}
      <Modal open={showAdd} onClose={()=>{setShowAdd(false);setEditId(null);}}>
        <div style={{padding:"24px 28px"}}>
          <div style={{fontSize:18,fontWeight:600,color:C.text,fontFamily:"var(--font-display)",marginBottom:18}}>
            {editId?"✏️ "+T2("Edit Staff"):addMode==="tablet"?"📱 "+T2("Add Dept Tablet"):"👤 "+T2("Add Staff")}
          </div>

          {/* Mode toggle — only when adding */}
          {!editId&&(
            <div style={{display:"flex",gap:0,borderRadius:10,overflow:"hidden",border:`1px solid ${C.border}`,marginBottom:18}}>
              <button onClick={()=>{
                setAddMode("staff");
                setForm(p=>({...p,staff_id:autoGenerateId(p.section,p.dept)}));
              }} style={{flex:1,padding:"12px",border:"none",cursor:"pointer",background:addMode==="staff"?C.goldBg:"transparent",borderRight:`1px solid ${C.border}`}}>
                <div style={{fontSize:13,fontWeight:addMode==="staff"?600:400,color:addMode==="staff"?C.gold:C.muted}}>👤 {T2("Staff Login")}</div>
                <div style={{fontSize:10,color:C.faint}}>{T2("Individual person access")}</div>
              </button>
              <button onClick={()=>{
                setAddMode("tablet");
                setForm(p=>{
                  return{...p,staff_id:autoGenerateId(p.section,p.dept),name:p.section?p.section+" Tablet":"Section Tablet",role:"section_tablet"};
                });
              }} style={{flex:1,padding:"12px",border:"none",cursor:"pointer",background:addMode==="tablet"?C.goldBg:"transparent"}}>
                <div style={{fontSize:13,fontWeight:addMode==="tablet"?600:400,color:addMode==="tablet"?C.gold:C.muted}}>📱 {T2("Dept Tablet")}</div>
                <div style={{fontSize:10,color:C.faint}}>{T2("Shared section login")}</div>
              </button>
            </div>
          )}

          {/* Tablet info */}
          {addMode==="tablet"&&!editId&&(
            <div style={{background:C.blueBg,border:`1px solid ${C.blueBorder}`,borderRadius:10,padding:"10px 14px",marginBottom:14,fontSize:11,color:C.blue}}>
              📱 {T2("Creates a shared login for a department tablet. Multiple staff in this section use the same PIN.")}
            </div>
          )}

          {/* Form fields */}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginBottom:16}}>
            <div>
              <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Staff ID")} *</div>
              <input value={form.staff_id} onChange={e=>setForm(p=>({...p,staff_id:e.target.value.toUpperCase()}))} placeholder="Auto-generated" style={fld}/>
            </div>
            <div>
              <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Full Name")} *</div>
              <input value={form.name} onChange={e=>setForm(p=>({...p,name:e.target.value}))} placeholder={addMode==="tablet"?"e.g. Indian Curries Tablet":"e.g. Ramesh Kumar"} style={fld}/>
            </div>
            <div>
              <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Role / Access Level")}</div>
              <select value={form.role} onChange={e=>setForm(p=>({...p,role:e.target.value}))} style={fld}>
                {ROLE_OPTIONS.map(r=><option key={r.v} value={r.v}>{r.l}</option>)}
              </select>
            </div>
            {form.role!=='section_tablet'&&!form.role?.startsWith('section_')&&(
            <div>
              <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Department")}</div>
              <select value={form.dept||""} onChange={e=>{var d=e.target.value;setForm(p=>({...p,dept:d,section:""}));}} style={fld}>
                <option value="">— {T2("Select department")} —</option>
                {(TEAM_DEPTS||[]).map(d=><option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </div>
            )}
            {form.role!=='section_tablet'&&!form.role?.startsWith('section_')&&(
            <div>
              <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Section")}</div>
              <select value={form.section||""} disabled={!form.dept}
                onChange={e=>{var s=e.target.value;setForm(p=>({...p,section:s,staff_id:editId?p.staff_id:autoGenerateId(s,p.dept)}));}}
                style={{...fld,...(!form.dept?{opacity:.55,cursor:"not-allowed"}:{})}}>
                <option value="">{form.dept?("— "+T2("Select section")+" —"):("— "+T2("Pick a department first")+" —")}</option>
                {((TEAM_DEPTS||[]).find(d=>d.id===form.dept)||{}).sections?.map(s=><option key={s}>{s}</option>)}
              </select>
            </div>
            )}
            {!editId && (
            <div>
              <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("PIN (4 digits)")}</div>
              <input value={form.pin||""} onChange={e=>setForm(p=>({...p,pin:e.target.value.replace(/\D/g,"").slice(0,4)}))} placeholder="0000" maxLength={4} style={{...fld,letterSpacing:8,textAlign:"center",fontSize:18,fontWeight:700,fontFamily:"monospace"}} type="text" inputMode="numeric"/>
            </div>
            )}
          </div>

          {/* Venue (home location for tablets) */}
          <div style={{marginBottom:16}}>
            <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("Home Venue")} <span style={{fontWeight:400,fontSize:10,color:C.faint}}>({T2("for transport routing")})</span></div>
            <select value={form.venue||""} onChange={e=>setForm(p=>({...p,venue:e.target.value}))} style={fld}>
              <option value="">— {T2("Not set")} —</option>
              {VENUE_OPTIONS.map(v=><option key={v} value={v}>{v}</option>)}
            </select>
          </div>

          {/* SOP Categories (for section tablets) */}
          {form.role?.startsWith('section_')&&(
            <div style={{marginBottom:16}}>
              <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:5}}>{T2("SOP Categories")} <span style={{fontWeight:400,fontSize:10,color:C.faint}}>({T2("which recipe sections this tablet sees")})</span></div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                {safeArr(RECIPE_DB.cats).map(cat=>{
                  const isOn=(form.sop_categories||[]).includes(cat.id);
                  return(
                    <button key={cat.id} type="button" onClick={()=>setForm(p=>{const cur=p.sop_categories||[];const next=isOn?cur.filter(c=>c!==cat.id):[...cur,cat.id];const names=next.map(c=>{const rc=(RECIPE_DB.cats||[]).find(x=>x.id===c);return rc?rc.name:c;});const sec=names.join(' + ');return{...p,sop_categories:next,section:sec,name:addMode==="tablet"&&next.length>0?sec+' Tablet':p.name};})}
                      style={{padding:"6px 12px",borderRadius:8,fontSize:11,fontWeight:isOn?700:400,cursor:"pointer",
                        background:isOn?(cat.color||C.gold)+"18":"transparent",border:`1.5px solid ${isOn?(cat.color||C.gold):C.border}`,color:isOn?(cat.color||C.gold):C.muted,transition:"all .15s"}}>
                      {cat.icon||"📋"} {cat.name}{isOn?" ✓":""}
                    </button>
                  );
                })}
              </div>
              {(form.sop_categories||[]).length===0&&<div style={{fontSize:10,color:C.amber,marginTop:4}}>⚠ {T2("No categories selected — tablet won't see any SOPs or dishes")}</div>}
            </div>
          )}

          {/* Status toggle */}
          <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:20}}>
            <span style={{fontSize:12,color:C.muted}}>{T2("Status")}:</span>
            <button onClick={()=>setForm(p=>({...p,is_active:!p.is_active}))}
              style={{padding:"6px 14px",borderRadius:8,background:form.is_active?C.greenBg:C.redBg,border:`1px solid ${form.is_active?C.greenBorder:C.redBorder}`,color:form.is_active?C.green:C.red,fontSize:12,fontWeight:600,cursor:"pointer"}}>
              {form.is_active?"✅ Active":"🔴 Inactive"}
            </button>
          </div>

          {/* Actions */}
          <div style={{display:"flex",gap:10}}>
            <button onClick={saveForm} disabled={!form.name.trim()||!form.staff_id.trim()}
              style={{flex:1,padding:"12px",borderRadius:10,background:form.name.trim()&&form.staff_id.trim()?C.gold:C.border,color:form.name.trim()&&form.staff_id.trim()?"#fff":C.faint,border:"none",fontSize:13,fontWeight:600,cursor:form.name.trim()&&form.staff_id.trim()?"pointer":"not-allowed"}}>
              {editId?"✓ "+T2("Save Changes"):addMode==="tablet"?"✓ "+T2("Add Tablet Login"):"✓ "+T2("Add Staff Member")}
            </button>
            <button onClick={()=>{setShowAdd(false);setEditId(null);}} style={{padding:"12px 20px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:13,cursor:"pointer"}}>
              {T2("Cancel")}
            </button>
          </div>
        </div>
      </Modal>

      {/* ══════ PERMISSIONS MODAL ══════ */}
      <Modal open={!!permStaff} onClose={()=>setPermStaff(null)} wide>
        {permStaff&&(()=>{
          const psid = permStaff.staffListId||permStaff.staff_id||permStaff.id;
          const roleLabel = ROLE_MAP[permStaff.role]||permStaff.role||"—";
          // Derive which screens are currently enabled from editPerms
          const enabledScreens = Object.keys(SCREEN_PERMISSIONS).filter(sid=>{
            const sp = SCREEN_PERMISSIONS[sid];
            return sp.perms.some(p=>editPerms.includes(p.id));
          });
          const allScreenIds = Object.keys(SCREEN_PERMISSIONS);
          // Toggle a whole screen on/off. Turning on bundles the screen's
          // core perms only (permsFromScreens excludes subTabs — those are
          // opt-in extras with their own toggle, below); turning off clears
          // everything for that screen, subTabs included.
          function toggleScreenAccess(sid) {
            const sp = SCREEN_PERMISSIONS[sid].perms.map(p=>p.id);
            const isOn = sp.some(p=>editPerms.includes(p));
            setEditPerms(prev => isOn ? prev.filter(id=>!sp.includes(id)) : [...new Set([...prev,...permsFromScreens([sid])])]);
          }
          // Apply a role preset
          function applyRole(roleKey) {
            const screens = getScreensForRole(roleKey);
            setEditPerms(permsFromScreens(screens));
          }
          // Role tier labels for visual grouping
          const TIER_ROLES = [
            {tier:"System",roles:[{v:"admin",l:"👑 Admin",desc:"Full access to everything"}]},
            {tier:"Management",roles:[
              {v:"head_chef",l:"👨‍🍳 Head Chef",desc:"Kitchen + Store + Transport + Team"},
            ]},
            {tier:"Departments",roles:[
              {v:"service",l:"🍽 F&B"},{v:"crockery",l:"🍶 Crockery"},{v:"beverages",l:"🥤 Beverages"},{v:"transport",l:"🚛 Transport"},
            ]},
            {tier:"Section Tablets",roles:[
              {v:"section_tablet",l:"📱 Kitchen Tablet"},
            ]},
            {tier:"Special",roles:[
              {v:"staff",l:"👤 Basic Staff"},
            ]},
          ];
          return (
            <div style={{maxHeight:"85vh",overflowY:"auto"}}>
              {/* ── Header ── */}
              <div style={{padding:"20px 24px",borderBottom:`1px solid ${C.border}`,position:"sticky",top:0,background:C.surface,zIndex:1,borderRadius:"16px 16px 0 0"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <div>
                    <div style={{fontSize:18,fontWeight:600,color:C.text,fontFamily:"var(--font-display)"}}>🔐 {permStaff.name}</div>
                    <div style={{fontSize:11,color:C.muted,marginTop:2}}>{psid} · {roleLabel}</div>
                  </div>
                  <div style={{fontSize:13,fontWeight:700,color:enabledScreens.length>0?C.gold:C.faint}}>
                    {enabledScreens.length}<span style={{fontWeight:400,color:C.muted}}>/{allScreenIds.length} tabs</span>
                  </div>
                </div>
              </div>

              {/* ── Role Presets ── */}
              <div style={{padding:"16px 24px",borderBottom:`1px solid ${C.borderLight}`}}>
                <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:10,textTransform:"uppercase",letterSpacing:.6}}>{T2("Quick assign — pick a role")}</div>
                {TIER_ROLES.map(tier=>(
                  <div key={tier.tier} style={{marginBottom:10}}>
                    <div style={{fontSize:10,color:C.faint,marginBottom:5,fontWeight:600}}>{tier.tier}</div>
                    <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
                      {tier.roles.map(r=>{
                        const roleScreens = getScreensForRole(r.v);
                        const isMatch = roleScreens.length===enabledScreens.length && roleScreens.every(s=>enabledScreens.includes(s));
                        return(
                          <button key={r.v} onClick={()=>applyRole(r.v)}
                            style={{padding:"6px 12px",borderRadius:8,fontSize:11,fontWeight:isMatch?600:400,cursor:"pointer",
                              background:isMatch?C.goldBg:C.bg,border:`1px solid ${isMatch?C.gold:C.borderLight}`,color:isMatch?C.gold:C.muted}}>
                            {r.l}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <div style={{display:"flex",gap:6,marginTop:8,flexWrap:"wrap"}}>
                  <button onClick={()=>setEditPerms(permsFromScreens(allScreenIds))} style={{padding:"5px 10px",borderRadius:8,background:C.greenBg,border:`1px solid ${C.greenBorder}`,color:C.green,fontSize:10,fontWeight:600,cursor:"pointer"}}>✅ All On</button>
                  <button onClick={()=>setEditPerms([])} style={{padding:"5px 10px",borderRadius:8,background:C.redBg,border:`1px solid ${C.redBorder}`,color:C.red,fontSize:10,fontWeight:600,cursor:"pointer"}}>🔒 All Off</button>
                  {/* marginLeft:auto only pulls this beside the two buttons
                      when there's room; with flexWrap above, a modal this
                      narrow (the Perms modal is 640px max, so ~360px on
                      phone) just drops it to its own row instead of
                      clipping the select. */}
                  <div style={{display:"flex",alignItems:"center",gap:6,marginLeft:"auto"}}>
                    <span style={{fontSize:10,color:C.faint}}>Copy from:</span>
                    <select value={copyFromId} onChange={e=>handleCopyFrom(e.target.value)} style={{padding:"4px 8px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:10,color:C.text,background:C.bg,minWidth:100}}>
                      <option value="">— staff —</option>
                      {safeArr(empDb).filter(s=>getSID(s)!==psid).map(s=><option key={getSID(s)} value={getSID(s)}>{s.name} ({s.role})</option>)}
                    </select>
                  </div>
                </div>
              </div>

              {/* ── Screen Toggles (simple on/off per tab) ── */}
              <div style={{padding:"16px 24px"}}>
                <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:10,textTransform:"uppercase",letterSpacing:.6}}>{T2("Tab access")}</div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))",gap:6}}>
                  {allScreenIds.map(sid=>{
                    const screen = SCREEN_PERMISSIONS[sid];
                    const isOn = enabledScreens.includes(sid);
                    const subTabs = (screen.subTabs||[]).map(pid=>(screen.perms||[]).find(p=>p.id===pid)).filter(Boolean);
                    // A granular sub_access override (below) always wins over this
                    // toggle for the same screen — flag it here so toggling this
                    // off doesn't look like it revoked access when it didn't.
                    const hasGranularOverride = !!(editSubAccess&&editSubAccess[sid]&&Object.keys(editSubAccess[sid]).length>0);
                    return(
                      <div key={sid} style={{display:"flex",flexDirection:"column",gap:5}}>
                        <div onClick={()=>toggleScreenAccess(sid)}
                          style={{display:"flex",alignItems:"center",gap:10,padding:"10px 14px",borderRadius:10,
                            border:`1px solid ${isOn?C.green+"40":C.borderLight}`,background:isOn?C.greenBg+"20":"transparent",
                            cursor:"pointer",transition:"all .15s"}}>
                          <PToggle on={isOn} onChange={()=>toggleScreenAccess(sid)}/>
                          <span style={{fontSize:16}}>{screen.icon}</span>
                          <span style={{fontSize:12,fontWeight:isOn?600:400,color:isOn?C.green:C.faint,flex:1,minWidth:0}}>{screen.label}</span>
                          {hasGranularOverride&&<span title={T2("A granular sub-tab override below takes priority over this toggle")} style={{fontSize:9,fontWeight:700,padding:"2px 6px",borderRadius:5,background:C.amber+"25",color:C.amber,whiteSpace:"nowrap"}}>{T2("Override set")}</span>}
                        </div>
                        {/* Sub-tab perms — only meaningful once the screen itself is
                            on; a tablet with Kitchen Hub off has no tab bar to add
                            Planning/Analytics to in the first place. */}
                        {isOn && subTabs.length>0 && (
                          <div style={{display:"flex",flexWrap:"wrap",gap:5,paddingLeft:14}}>
                            {subTabs.map(p=>{
                              const pOn = editPerms.includes(p.id);
                              return (
                                <div key={p.id} onClick={()=>setEditPerms(prev=>pOn?prev.filter(id=>id!==p.id):[...prev,p.id])}
                                  style={{display:"flex",alignItems:"center",gap:6,padding:"4px 10px",borderRadius:999,cursor:"pointer",
                                    border:`1px solid ${pOn?C.green+"40":C.borderLight}`,background:pOn?C.greenBg+"20":"transparent"}}>
                                  <PToggle on={pOn} onChange={()=>setEditPerms(prev=>pOn?prev.filter(id=>id!==p.id):[...prev,p.id])}/>
                                  <span style={{fontSize:10.5,fontWeight:pOn?600:400,color:pOn?C.green:C.faint}}>{T2(p.label.replace(/^View /,"").replace(/ tab$/,""))}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* ── Granular sub-tab access (view/edit) — independent override,
                  always wins for a screen regardless of the simple on/off
                  toggles above. This is what lets one specific admin (or
                  anyone else) be dialed down below whatever their role
                  otherwise grants, without touching every other person in
                  that role. ── */}
              {isSuperAdmin(currentUser)&&
              <div style={{padding:"16px 24px",borderTop:`1px solid ${C.borderLight}`}}>
                <div style={{fontSize:11,fontWeight:600,color:C.muted,marginBottom:4,textTransform:"uppercase",letterSpacing:.6}}>{T2("Granular sub-tab access")}</div>
                <div style={{fontSize:10.5,color:C.faint,marginBottom:10}}>{T2("Override specific sub-tabs for this person only — takes priority over their role and the toggles above.")}</div>
                <div style={{display:"grid",gridTemplateColumns:isNarrowScreens?"1fr":"1fr 1fr",gap:6}}>
                  {Object.keys(SCREEN_PERMISSIONS_DEFAULT).filter(function(sid){return SCREEN_PERMISSIONS_DEFAULT[sid].tabs&&SCREEN_PERMISSIONS_DEFAULT[sid].tabs.length>0;}).map(function(sid){
                    var screen = SCREEN_PERMISSIONS[sid]||SCREEN_PERMISSIONS_DEFAULT[sid];
                    var registry = SCREEN_PERMISSIONS_DEFAULT[sid].tabs;
                    var customTabs = (editSubAccess||{})[sid];
                    var isCustom = customTabs && Object.keys(customTabs).length>0;
                    var isExpanded = expandedPermScreenId===sid;
                    function setTabLevel(tabKey, level){
                      setEditSubAccess(function(prev){
                        var sub = {...(prev||{})};
                        var hadOverride = !!(sub[sid]&&Object.keys(sub[sid]).length>0);
                        var screenSub = {...(sub[sid]||{})};
                        if(!hadOverride){
                          // No granular override exists for this screen yet, so
                          // today's access comes from the role/permissions/
                          // custom_screens path — find out if that's "full" by
                          // resolving access with this screen's sub_access
                          // blanked out. If so, seed every tab at its safest
                          // level first, then apply this one change — never
                          // silently collapse "full" down to just the one tab
                          // the admin clicked (that would revoke everything
                          // else on the screen the moment Phase 3 enforcement
                          // lands, with no warning given here).
                          var probe = {...permStaff, permissions:editPerms, sub_access:{}};
                          var wasFull = getScreenAccess(probe, sid).level==='full';
                          if(wasFull){
                            registry.forEach(function(rt){ screenSub[rt.key] = rt.levels.indexOf('view')>=0 ? 'view' : rt.levels[0]; });
                          }
                        }
                        if(level) screenSub[tabKey] = level; else delete screenSub[tabKey];
                        if(Object.keys(screenSub).length===0) delete sub[sid]; else sub[sid] = screenSub;
                        return sub;
                      });
                    }
                    return (
                      <div key={sid} style={isExpanded?{gridColumn:"1 / -1"}:undefined}>
                        <div onClick={function(){setExpandedPermScreenId(isExpanded?null:sid);}}
                          style={{display:"flex",alignItems:"center",gap:10,padding:"8px 12px",borderRadius:10,border:`1px solid ${isCustom?C.amber+"50":C.borderLight}`,background:isCustom?C.amber+"15":"transparent",cursor:"pointer"}}>
                          <span style={{fontSize:15}}>{screen.icon}</span>
                          <span style={{fontSize:11.5,fontWeight:isCustom?600:400,color:isCustom?C.amber:C.faint,flex:1,minWidth:0}}>{screen.label}</span>
                          {isCustom&&<span style={{fontSize:9,fontWeight:700,padding:"2px 6px",borderRadius:5,background:C.amber+"25",color:C.amber,whiteSpace:"nowrap"}}>{Object.keys(customTabs).length}/{registry.length}</span>}
                          <span style={{fontSize:10,color:C.muted}}>{isExpanded?'▲':'▼'}</span>
                        </div>
                        {isExpanded&&
                          <div style={{padding:"10px 14px",marginTop:4,borderRadius:10,border:`1px solid ${C.borderLight}`,background:C.bg,display:"flex",flexDirection:"column",gap:8}}>
                            {registry.map(function(t){
                              var lvl = (customTabs||{})[t.key]||'none';
                              return (
                                <div key={t.key} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
                                  <span style={{fontSize:12,color:C.text}}>{t.label}</span>
                                  <div style={{display:"flex",gap:4}}>
                                    {t.levels.length>1&&
                                      <button onClick={function(){setTabLevel(t.key,null);}} style={{padding:"4px 10px",borderRadius:6,fontSize:10,fontWeight:600,cursor:"pointer",border:`1px solid ${lvl==='none'?C.border:C.borderLight}`,background:lvl==='none'?C.darkCard:"transparent",color:lvl==='none'?C.text:C.faint}}>{T2("No override")}</button>}
                                    {t.levels.indexOf('view')>=0&&
                                      <button onClick={function(){setTabLevel(t.key,'view');}} style={{padding:"4px 10px",borderRadius:6,fontSize:10,fontWeight:600,cursor:"pointer",border:`1px solid ${lvl==='view'?C.blueBorder:C.borderLight}`,background:lvl==='view'?C.blueBg:"transparent",color:lvl==='view'?C.blue:C.faint}}>{T2("View")}</button>}
                                    {t.levels.indexOf('edit')>=0&&
                                      <button onClick={function(){setTabLevel(t.key,'edit');}} style={{padding:"4px 10px",borderRadius:6,fontSize:10,fontWeight:600,cursor:"pointer",border:`1px solid ${lvl==='edit'?C.green+"40":C.borderLight}`,background:lvl==='edit'?C.greenBg+"30":"transparent",color:lvl==='edit'?C.green:C.faint}}>{t.levels.length>1?T2("Edit"):T2("Access")}</button>}
                                  </div>
                                </div>
                              );
                            })}
                          </div>}
                      </div>
                    );
                  })}
                </div>
              </div>}

              {/* ── Footer ── */}
              <div style={{padding:"16px 24px",borderTop:`1px solid ${C.border}`,position:"sticky",bottom:0,background:C.surface,display:"flex",gap:10,borderRadius:"0 0 16px 16px"}}>
                <button onClick={savePerms} style={{flex:1,padding:"12px",borderRadius:10,background:C.gold,color:"#fff",border:"none",fontSize:13,fontWeight:600,cursor:"pointer"}}>
                  ✓ {T2("Save Permissions")}
                </button>
                <button onClick={()=>setPermStaff(null)} style={{padding:"12px 20px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:13,cursor:"pointer"}}>
                  {T2("Cancel")}
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* ══════ DELETE CONFIRM MODAL ══════ */}
      <Modal open={!!delId} onClose={()=>setDelId(null)}>
        <div style={{padding:"28px 24px",textAlign:"center"}}>
          <div style={{fontSize:28,marginBottom:10}}>⚠️</div>
          <div style={{fontSize:16,fontWeight:600,color:C.text,marginBottom:6,fontFamily:"var(--font-display)"}}>{T2("Delete Staff Member?")}</div>
          <div style={{fontSize:12,color:C.muted,marginBottom:20}}>{T2("This removes their login access permanently.")}</div>
          <div style={{display:"flex",gap:10}}>
            <button onClick={()=>deleteStaff(delId)} style={{flex:1,padding:"12px",borderRadius:10,background:C.red,color:"#fff",border:"none",fontSize:13,fontWeight:600,cursor:"pointer"}}>🗑 {T2("Delete")}</button>
            <button onClick={()=>setDelId(null)} style={{flex:1,padding:"12px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:13,cursor:"pointer"}}>{T2("Cancel")}</button>
          </div>
        </div>
      </Modal>

      {/* ══════ RESET PIN MODAL — blind reset only, the PIN itself can
          never be shown again once it's a Supabase Auth password ══════ */}
      <Modal open={!!resetPinTarget} onClose={()=>{setResetPinTarget(null);setResetPinValue("");setResetPinError("");}}>
        <div style={{padding:"28px 24px"}}>
          <div style={{fontSize:28,marginBottom:10,textAlign:"center"}}>🔑</div>
          <div style={{fontSize:16,fontWeight:600,color:C.text,marginBottom:6,fontFamily:"var(--font-display)",textAlign:"center"}}>{T2("Set a new PIN for")} {resetPinTarget?.name}</div>
          <div style={{fontSize:12,color:C.muted,marginBottom:18,textAlign:"center"}}>{T2("Their current PIN can't be shown — only replaced. This signs them out everywhere else immediately.")}</div>
          <input value={resetPinValue} onChange={e=>setResetPinValue(e.target.value.replace(/\D/g,"").slice(0,4))} placeholder="0000" maxLength={4} autoFocus
            style={{width:"100%",padding:"13px 16px",borderRadius:12,border:`1.5px solid ${resetPinError?C.red:C.border}`,fontSize:20,textAlign:"center",letterSpacing:8,fontFamily:"monospace",color:C.text,background:C.bg,outline:"none",boxSizing:"border-box",marginBottom:resetPinError?8:18}}
            type="text" inputMode="numeric" onKeyDown={e=>e.key==="Enter"&&resetStaffPin()}/>
          {resetPinError&&<div style={{fontSize:11,color:C.red,marginBottom:10,textAlign:"center"}}>{resetPinError}</div>}
          <div style={{display:"flex",gap:10}}>
            <button onClick={resetStaffPin} disabled={resetPinBusy||resetPinValue.length<4} style={{flex:1,padding:"12px",borderRadius:10,background:resetPinBusy||resetPinValue.length<4?C.border:C.gold,color:resetPinBusy||resetPinValue.length<4?C.muted:"#fff",border:"none",fontSize:13,fontWeight:600,cursor:resetPinBusy||resetPinValue.length<4?"not-allowed":"pointer"}}>{resetPinBusy?T2("Saving…"):T2("Set New PIN")}</button>
            <button onClick={()=>{setResetPinTarget(null);setResetPinValue("");setResetPinError("");}} style={{flex:1,padding:"12px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:13,cursor:"pointer"}}>{T2("Cancel")}</button>
          </div>
        </div>
      </Modal>

      {/* ══════ STAFF LIST ══════ */}
      {staff.map(s=>{
        const roleLabel = ROLE_MAP[s.role||"section_tablet"] || s.role || "—";
        const isActive = s.is_active!==false&&s.active!==false;
        const sid = s.staffListId||s.staff_id||s.id;
        const pc = permCounts(s);
        const isSel = selected.has(sid);
        return(
          <Card key={sid} style={{marginBottom:8,padding:"14px 16px",opacity:isActive?1:.6,border:`1px solid ${isSel?C.gold:isActive?C.border:C.redBorder}`,background:isSel?C.gold+"08":undefined}}>
            <div style={{display:"flex",gap:12,alignItems:"center"}}>
              {/* Checkbox */}
              <div onClick={()=>setSelected(p=>{const n=new Set(p);isSel?n.delete(sid):n.add(sid);return n;})}
                style={{width:20,height:20,borderRadius:5,border:`2px solid ${isSel?C.gold:C.border}`,background:isSel?C.gold:"transparent",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",flexShrink:0,fontSize:11,color:"#fff",fontWeight:700}}>
                {isSel?"✓":""}
              </div>
              {/* Avatar */}
              <div style={{width:40,height:40,borderRadius:10,background:C.gold+"15",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,flexShrink:0}}>
                {roleLabel.split(" ")[0]}
              </div>
              {/* Info */}
              <div style={{flex:1,minWidth:0}}>
                <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:2}}>
                  <span style={{fontSize:14,fontWeight:600,color:C.text}}>{s.name||"—"}</span>
                  <span style={{fontSize:10,padding:"2px 8px",borderRadius:6,background:C.gold+"12",color:C.gold,fontWeight:600}}>{sid}</span>
                  {!isActive&&<span style={{fontSize:10,padding:"2px 8px",borderRadius:6,background:C.redBg,color:C.red}}>Inactive</span>}
                </div>
                <div style={{fontSize:11,color:C.muted,marginBottom:3}}>{roleLabel}{Array.isArray(s.sop_categories)&&s.sop_categories.length>0?" · 🏷 "+s.sop_categories.map(c=>{const cc=(RECIPE_DB.cats||[]).find(x=>x.id===c);return cc?cc.name:c;}).join(', '):(s.section?" · 📍 "+s.section:"")}{s.venue?" · 🏠 "+s.venue:""}</div>
                {/* Permission pills */}
                <div style={{display:"flex",gap:4,marginTop:5,flexWrap:"wrap"}}>
                  {pc.total===0
                    ? <span style={{fontSize:10,padding:"2px 7px",borderRadius:6,background:C.redBg,color:C.red,fontWeight:600}}>🔒 No access</span>
                    : <span style={{fontSize:10,padding:"2px 7px",borderRadius:6,background:C.greenBg,color:C.green,fontWeight:600}}>{pc.total} tabs</span>
                  }
                </div>
              </div>
              {/* Action buttons — compact row */}
              <div style={{display:"flex",gap:6,flexShrink:0,flexWrap:"wrap",justifyContent:"flex-end",maxWidth:180}}>
                {canEdit&&<button onClick={()=>openEdit(s)} style={{padding:"6px 12px",borderRadius:8,background:C.goldBg,border:`1px solid ${C.goldBorder}`,color:C.gold,fontSize:11,fontWeight:600,cursor:"pointer"}}>✏️ Edit</button>}
                {/* admin-staff-auth (the edge function this calls) strictly requires
                    role==='admin', a narrower check than the access.edit permission
                    canEdit is based on -- gating on both avoids offering an action
                    that would otherwise fail with a confusing server-side rejection
                    for a non-admin role that's merely been granted access.edit. */}
                {canEdit&&currentUser?.role==='admin'&&<button onClick={()=>{setResetPinTarget({staff_id:sid,name:s.name}); setResetPinValue(""); setResetPinError("");}} style={{padding:"6px 12px",borderRadius:8,background:C.darkCard,border:`1px solid ${C.border}`,color:C.faint,fontSize:11,fontWeight:600,cursor:"pointer"}}>🔑 Reset PIN</button>}
                {canPerms&&<button onClick={()=>openPerms(s)} style={{padding:"6px 12px",borderRadius:8,background:C.blueBg,border:`1px solid ${C.blueBorder}`,color:C.blue,fontSize:11,fontWeight:600,cursor:"pointer"}}>🔐 Perms</button>}
                <button onClick={()=>toggleActive(sid)} style={{padding:"6px 12px",borderRadius:8,background:isActive?C.redBg:C.greenBg,border:`1px solid ${isActive?C.redBorder:C.greenBorder}`,color:isActive?C.red:C.green,fontSize:11,fontWeight:600,cursor:"pointer"}}>{isActive?"🔴":"✅"}</button>
                {canDel&&<button onClick={()=>setDelId(sid)} style={{padding:"6px 12px",borderRadius:8,background:C.darkCard,border:`1px solid ${C.border}`,color:C.faint,fontSize:11,cursor:"pointer"}}>🗑</button>}
              </div>
            </div>
          </Card>
        );
      })}
      {staff.length===0&&<div style={{textAlign:"center",padding:28,color:C.faint,fontSize:12}}>{T2("No staff found")}</div>}

      {/* Bottom padding for bulk bar */}
      {selected.size>0&&<div style={{height:72}}/>}

      {/* ══════ BULK ACTION BAR ══════ */}
      {selected.size>0&&(
        <div style={{position:"fixed",bottom:0,left:0,right:0,zIndex:9000,background:C.surface,borderTop:`2px solid ${C.goldBorder}`,padding:"12px 20px",display:"flex",alignItems:"center",gap:10,boxShadow:"0 -4px 24px rgba(0,0,0,.15)"}}>
          <span style={{fontSize:13,fontWeight:600,color:C.gold,marginRight:8}}>{selected.size} {T2("selected")}</span>
          <button onClick={bulkRemoveAccess} style={{padding:"8px 14px",borderRadius:10,background:C.amberBg,border:`1px solid ${C.amberBorder||C.amber}`,color:C.amber,fontSize:12,fontWeight:600,cursor:"pointer"}}>{T2("Remove Access")}</button>
          <button onClick={bulkDeactivate} style={{padding:"8px 14px",borderRadius:10,background:C.redBg,border:`1px solid ${C.redBorder}`,color:C.red,fontSize:12,fontWeight:600,cursor:"pointer"}}>{T2("Deactivate")}</button>
          <button onClick={bulkDelete} style={{padding:"8px 14px",borderRadius:10,background:C.red,border:"none",color:"#fff",fontSize:12,fontWeight:600,cursor:"pointer"}}>🗑 {T2("Delete")}</button>
          <button onClick={()=>setSelected(new Set())} style={{padding:"8px 14px",borderRadius:10,background:C.darkCard,border:`1px solid ${C.border}`,color:C.muted,fontSize:12,cursor:"pointer",marginLeft:"auto"}}>{T2("Cancel")}</button>
        </div>
      )}

      </React.Fragment>)}
    </div>
  );
}

export { AccessManager };