// Ambria FnB — Department View / Selector
import React, { useState, useRef, useEffect, Suspense } from "react";
import { C, ALL_DEPARTMENTS, SECTION_META, AMBRIA_VENUES, VEHICLES, COLD_ITEMS } from '../data/constants.js';
import { T } from '../data/translations.js';
import { TODAY, TODAY_LABEL, safeArr, safeNum, safePct, safeObj, TOMORROW, fmtQty, unitFamily, unitToBase, categorizeIngredient, INGR_CATEGORY_ORDER, storeItemKey, markAllCollected, mergeDishState, stepDone } from '../utils/helpers.js';
import { kitchenDishState, isKitchenDishReady, kitchenTrackableDishes, isExcludedFromKitchenTracking } from '../lib/kitchenDishKey.js';
import { GROOMING_CHECKS } from '../data/staffData.js';
import { MENU_PACKAGES, describeEventMenu } from '../data/menuPackages.js';
import { Avatar, DonutChart, Card, Btn, Chip, STag } from './SharedUI.jsx';
import { canAccessScreen } from '../data/permissions.js';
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
import { DEPT_CONFIGS } from '../data/salesConfig.js';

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

function DeptView({events, kitchenTracking, setKitchenTracking, lang="en", setLang, onSelectDept, onLogout, currentUser, forceDept, empDb, setEmpDb, allocRules={}, setAllocRules, checklistsCfg={}}) {
  const T2 = s => T(s, lang);
  const [selDept, setSelDept] = useState(forceDept||null);
  const [deptTab, setDeptTab] = useState(null); // null = auto-pick first tab
  const [time, setTime] = useState(new Date());
  const [svcChecks, setSvcChecks] = useState({});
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
  // Service > Staff Allocation's admin rule editor — lifted here from a nested
  // IIFE that only runs when selDept==="service" && activeTab==="staffing" &&
  // currentUser is admin. useState INSIDE that conditional closure meant these
  // three hooks simply didn't exist on renders where the condition was false,
  // so switching tabs changed the total hook count render-to-render — exactly
  // React's "rendered more/fewer hooks than previous render" crash (minified
  // error #310), which is what threw opening this tab at all.
  const [editRule,setEditRule_]=useState(null);
  const [ruleForm,setRuleForm_]=useState({per100:6,per50:3,ref:[]});
  const [ruleSaving,setRuleSaving_]=useState(false);
  useEffect(()=>{const t=setInterval(()=>setTime(new Date()),30000);return()=>clearInterval(t);},[]);
  useEffect(()=>{if(forceDept){setSelDept(forceDept);setDeptTab(null);}},[forceDept]);

  const todayEvs = safeArr(events).filter(e=>e.date===TODAY);
  // Service/Crockery/Beverages/Fruits Ops: a real date picker replacing the
  // old hardcoded "today" assumption, so staff can check/prep for any day,
  // not just today. Kitchen/Transport/ODC are untouched — they keep reading
  // todayEvs directly. D-1 Store Req tabs keep their own wider "any upcoming
  // function" scope (upcomingEvs below), since picking a day doesn't change
  // what hasn't happened yet.
  const [selDate, setSelDate] = useState(TODAY);
  const selEvs = safeArr(events).filter(e=>e.date===selDate);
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
    service: { setter: setSvcChecks, flat: false },
    crockery: { setter: setCrockChecks, flat: false },
    transport_load: { setter: setLoadChecks, flat: false },
    odc: { setter: setOdcChecks, flat: false },
    beverages: { setter: setBevChecks, flat: true },
    fruits: { setter: setFruitChecks, flat: true },
  };
  function mergeDeptChecksRows(data){
    const nested = { service:{}, crockery:{}, transport_load:{}, odc:{} };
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

  // Service > Staff Allocation: the saved Waiters Ratio config (event_configs,
  // dept_id='svc', config_key='waiter_ratio') for the picked date's events,
  // so the tab can use the real per-event ratio when one's been set instead of
  // only ever guessing from the menu package. Fetched once per visit to the
  // Service dept, keyed by event id (undefined = not loaded yet). Gated on
  // selDept only, not activeTab — activeTab isn't computed until after this
  // component's early returns (kiosk mode, dept selector), and a hook can't
  // reference it without being skipped on those renders, which is exactly the
  // "hooks ran a different number of times" crash fixed elsewhere in this file.
  const [waiterRatioByEv, setWaiterRatioByEv] = useState({});
  const staffingEvIds = selEvs.map(e=>e.id).join(',');
  useEffect(()=>{
    if(selDept!=="service") return;
    const ids = staffingEvIds ? staffingEvIds.split(',') : [];
    const missing = ids.filter(id=>waiterRatioByEv[id]===undefined);
    if(missing.length===0) return;
    let cancelled = false;
    supabase.from('event_configs').select('event_id, config_value').eq('dept_id','svc').eq('config_key','waiter_ratio').in('event_id', missing)
      .then(({data,error})=>{
        if(cancelled || error) return;
        setWaiterRatioByEv(p=>{
          const next = {...p};
          missing.forEach(id=>{ next[id] = null; }); // seen, nothing saved
          (data||[]).forEach(r=>{ next[r.event_id] = r.config_value; });
          return next;
        });
      });
    return ()=>{ cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selDept, staffingEvIds]);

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
    {id:"service",name:"Service",icon:"🍽️",color:"#5B8FD0",bg:"#EEF4FD",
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

  // Service checklist template
  // Hardcoded fallback only — the real list is the `checklists` table
  // (type='service'), admin-editable via Access Manager's Service Checklist
  // Manager. Same table/pattern ODCModule.jsx already uses for its own
  // checklist types; this was seeded with matching rows but DeptView was
  // never actually wired to read them.
  const SERVICE_CHECKLIST_FALLBACK = [
    {id:"briefing",label:"Event Briefing Done",h:"इवेंट ब्रीफिंग पूर्ण",icon:"📋"},
    {id:"table_setup",label:"Tables & Chairs Setup",h:"टेबल और कुर्सी सेटअप",icon:"🪑"},
    {id:"linen",label:"Linen & Table Covers",h:"लिनन और टेबल कवर",icon:"🧵"},
    {id:"buffet_setup",label:"Buffet Counter Setup",h:"बुफ़े काउंटर सेटअप",icon:"🍽"},
    {id:"live_counter",label:"Live Counters Ready",h:"लाइव काउंटर तैयार",icon:"🔥"},
    {id:"water_station",label:"Water Station Placed",h:"पानी स्टेशन लगा",icon:"💧"},
    {id:"napkins",label:"Napkins & Cutlery Set",h:"नैपकिन और कटलरी सेट",icon:"🍴"},
    {id:"dustbins",label:"Dustbins Placed",h:"डस्टबिन लगाए",icon:"🗑"},
    {id:"staff_uniform",label:"Staff Uniform Check",h:"स्टाफ यूनिफ़ॉर्म चेक",icon:"👔"},
    {id:"vip_table",label:"VIP / Host Table Ready",h:"VIP / होस्ट टेबल तैयार",icon:"⭐"},
    {id:"final_walkthrough",label:"Final Walkthrough Done",h:"अंतिम निरीक्षण पूर्ण",icon:"✅"},
  ];
  const svcRows = safeArr(checklistsCfg && checklistsCfg.service);
  const SERVICE_CHECKLIST = svcRows.length > 0
    ? svcRows.map(r=>({id:r.item_key, label:r.label_en, h:r.label_hi||"", icon:r.icon||"📋"}))
    : SERVICE_CHECKLIST_FALLBACK;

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
        {/* Service & Crockery Ops are temporarily disabled (being rebuilt) —
            filtered out of the picker here; DEPTS itself still has both
            entries intact (icon/name/color still needed if someone reaches
            them via forceDept routing — see the "being rebuilt" guard
            below). */}
        {DEPTS.filter(d=>d.id!=="service"&&d.id!=="crockery").map(dept=>{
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

  // Service & Crockery Ops are being rebuilt — disabled rather than reachable
  // with half-finished logic. The picker grid above already excludes them;
  // this covers the other way in (forceDept routed straight from the
  // sidebar — App.jsx's dept_service/dept_crockery cases). Everything these
  // two used to render is still below, just unreachable now that selDept can
  // never actually be "service"/"crockery" past this point — nothing was
  // deleted, so restoring them later is just removing this block.
  if (selDept==="service" || selDept==="crockery") {
    return (
      <div style={{padding:"4px 0"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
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
    service:  [{v:"staffing",l:`👥 ${T2("Staff Allocation")}`},{v:"checklist",l:`📋 ${T2("Service Checklist")}`}],
    crockery: [{v:"requirements",l:`📦 ${T2("Requirements")}`},{v:"dispatch",l:`🚛 ${T2("Dispatch")}`}],
    beverages:[{v:"store_req",l:`📦 ${T2("Store Req")}`},{v:"live_prep",l:`🥤 ${T2("Live Prep")}`},{v:"menu",l:`📜 ${T2("Menu")}`}],
    fruits:   [{v:"store_req",l:`📦 ${T2("D-1 Store Req")}`},{v:"live_prep",l:`🍓 ${T2("Live Prep")}`},{v:"menu",l:`📜 ${T2("Menu")}`}],
    transport:[{v:"live",l:`📍 ${T2("Live Transport")}`},{v:"pickup",l:`🔔 ${T2("Kitchen Pickup")}`},{v:"checklist",l:`📋 ${T2("Loading Checklist")}`}],
    odc:      [{v:"bookings",l:`🏕️ ${T2("ODC Bookings")}`},{v:"kitchen",l:`👨‍🍳 ${T2("Kitchen Tasks")}`},{v:"checklist",l:`📋 ${T2("Site Checklist")}`}],
  };
  const tabs = DEPT_TABS[selDept]||DEPT_TABS.kitchen;
  const activeTab = (deptTab && tabs.some(t=>t.v===deptTab)) ? deptTab : (tabs[0]?.v || "kitchen");

  return (
    <div style={{padding:"4px 0"}}>
      {/* ── DEPT HEADER ── */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          <div style={{width:48,height:48,borderRadius:14,background:dept.color+"15",display:"flex",alignItems:"center",justifyContent:"center",fontSize:24}}>{dept.icon}</div>
          <div>
            <div style={{fontSize:20,fontWeight:700,color:C.text,fontFamily:"var(--font-display)"}}>{T2(dept.name)}</div>
            <div style={{fontSize:12,color:C.muted}}>{lang==="hi"?dept.descHi:dept.desc}</div>
          </div>
        </div>
        <div style={{display:"flex",gap:8,alignItems:"center"}}>
          <div style={{textAlign:"right",marginRight:8}}>
            <div style={{fontSize:16,fontWeight:700,color:C.text}}>{time.toLocaleTimeString(lang==="hi"?"hi-IN":"en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})}</div>
            <div style={{fontSize:12,color:C.muted}}>{TODAY_LABEL}</div>
          </div>
          <button onClick={()=>{setSelDept(null);setDeptTab(null);}} style={{padding:"10px 16px",borderRadius:10,background:C.bg,border:`1px solid ${C.border}`,color:C.muted,fontSize:12,cursor:"pointer",minHeight:44}}>🔄 {T2("Change Dept")}</button>
        </div>
      </div>

      {/* ── Date picker (Service/Crockery/Beverages/Fruits only) — replaces the
          old hardcoded "today" assumption so staff can check/prep any day. ── */}
      {["service","crockery","beverages","fruits"].includes(selDept)&&(
        <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:14,flexWrap:"wrap"}}>
          <div style={{display:"flex",borderRadius:20,overflow:"hidden",border:`1px solid ${C.border}`,background:C.bg}}>
            <button onClick={()=>setSelDate(TODAY)} style={{padding:"8px 16px",fontSize:12,fontWeight:700,cursor:"pointer",border:"none",background:selDate===TODAY?dept.color:"transparent",color:selDate===TODAY?"#fff":C.muted,minHeight:40}}>{T2("Today")}</button>
            <button onClick={()=>setSelDate(TOMORROW)} style={{padding:"8px 16px",fontSize:12,fontWeight:700,cursor:"pointer",border:"none",background:selDate===TOMORROW?dept.color:"transparent",color:selDate===TOMORROW?"#fff":C.muted,minHeight:40}}>{T2("Tomorrow")}</button>
          </div>
          <input type="date" value={selDate} onChange={e=>e.target.value&&setSelDate(e.target.value)}
            style={{padding:"8px 14px",borderRadius:20,border:`1px solid ${C.border}`,background:C.bg,color:C.text,fontSize:12,fontWeight:700,cursor:"pointer",minHeight:40}}/>
          {selDate!==TODAY&&<span style={{fontSize:11,color:C.muted}}>{new Date(selDate+"T00:00").toLocaleDateString(lang==="hi"?"hi-IN":"en-IN",{weekday:"short",day:"numeric",month:"short"})}</span>}
        </div>
      )}

      {/* ── TABS (tablet: large touch targets) ── */}
      <div style={{display:"flex",gap:8,marginBottom:16}}>
        {tabs.map(t=>(
          <button key={t.v} onClick={()=>setDeptTab(t.v)} style={{padding:"10px 18px",borderRadius:24,fontSize:13,fontWeight:600,cursor:"pointer",background:activeTab===t.v?dept.color:"transparent",color:activeTab===t.v?"#fff":C.muted,border:`2px solid ${activeTab===t.v?dept.color:C.border}`,minHeight:44,transition:"all .15s"}}>{t.l}</button>
        ))}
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

      {/* ══════ SERVICE: Staff Allocation ══════ */}
      {selDept==="service"&&activeTab==="staffing"&&(()=>{
        // Staff allocation — prefer Supabase rules, fall back to hardcoded
        const ALLOC_FALLBACK = {
          "Magnum Veg":        {ref:[{pax:100,staff:17},{pax:200,staff:26}],per100:6,per50:3},
          "Magnum Non-Veg":    {ref:[{pax:100,staff:18},{pax:200,staff:28}],per100:6,per50:3},
          "Double Magnum Veg": {ref:[{pax:100,staff:20},{pax:200,staff:29}],per100:6,per50:3},
          "Double Magnum Non-Veg":{ref:[{pax:100,staff:21},{pax:200,staff:29}],per100:6,per50:3},
          "Multi-Cuisine Veg": {ref:[{pax:300,staff:36},{pax:400,staff:42},{pax:500,staff:49}],per100:6,per50:3},
          "Multi-Cuisine Non-Veg":{ref:[{pax:300,staff:37},{pax:400,staff:43},{pax:500,staff:49}],per100:6,per50:3},
          "Luxury Veg":        {ref:[{pax:300,staff:46},{pax:400,staff:53},{pax:500,staff:60}],per100:7,per50:4},
          "Luxury Non-Veg":    {ref:[{pax:300,staff:47},{pax:400,staff:54},{pax:500,staff:61}],per100:7,per50:4},
        };
        const ALLOC_BASE = (allocRules && Object.keys(allocRules).length > 0) ? allocRules : ALLOC_FALLBACK;
        function calcStaff(pkg,pax){
          const ab=ALLOC_BASE[pkg];if(!ab)return{staff:null,note:T2("No allocation data for this menu")};
          const refs=ab.ref.sort((a,b)=>a.pax-b.pax);
          // Find closest reference point
          let base=refs[0];
          for(const r of refs){if(pax>=r.pax)base=r;else break;}
          const diff=pax-base.pax;
          const extra100=Math.floor(diff/100)*ab.per100;
          const remainder=diff%100;
          const extra50=remainder>=50?ab.per50:Math.round(remainder/100*ab.per100);
          const total=base.staff+extra100+extra50;
          return{staff:total,base:base.staff,basePax:base.pax,extraPax:diff,extraStaff:extra100+extra50,per100:ab.per100,per50:ab.per50};
        }
        const allEvs=selEvs;
        let grandTotal=0;
        // Prefer the event's own saved Waiters Ratio config (Build Menu /
        // Booked Functions > Service > Configs) over the package/pax formula
        // below when one's been set — ConfigsPanel.jsx now defaults every
        // event to "Standard" the first time its Configs tab is opened, so
        // this should be populated for anything touched since that change.
        // calcStaff/ALLOC_BASE stay exactly as they were: events with no
        // saved config yet (or an unmapped package) still fall back to them.
        const waiterCfgDef = (DEPT_CONFIGS.svc||[]).find(c=>c.key==='waiter_ratio');
        function fromWaiterConfig(ev){
          const saved = waiterRatioByEv[ev.id];
          if(!saved||!saved.ratio_id||!waiterCfgDef) return null;
          const ratio = (waiterCfgDef.ratios||[]).find(r=>r.id===saved.ratio_id);
          if(!ratio) return null;
          const pax = +ev.pax||0;
          const extras = saved.extras||0;
          const staff = Math.ceil(pax/ratio.den)*ratio.num + extras;
          return {staff, fromConfig:true, ratioLabel:ratio.label, num:ratio.num, den:ratio.den, extras};
        }
        return(
          <div>
            <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>{T2("Service Staff Allocation")}</div>
            <div style={{fontSize:12,color:C.muted,marginBottom:16}}>{T2("Uses the event's Waiters Ratio config when set, otherwise estimated from menu package and guest count")}</div>
            {allEvs.length===0&&<div style={{textAlign:"center",padding:24,background:C.surface,borderRadius:12,border:`1px solid ${C.border}`,color:C.muted,fontSize:12}}>{T2("No events on this date")}</div>}
            {allEvs.map(ev=>{
              const pkg=ev.menuPackage||"";
              const pax=+ev.pax||0;
              const result=fromWaiterConfig(ev)||calcStaff(pkg,pax);
              if(result.staff)grandTotal+=result.staff;
              return(
                <Card key={ev.id} style={{marginBottom:10,padding:0,overflow:"hidden"}}>
                  <div style={{padding:"14px 16px",background:C.bg,borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div>
                      <div style={{display:"flex",gap:8,alignItems:"center"}}>
                        <span style={{fontSize:14,fontWeight:700,color:C.text}}>{ev.guest}</span>
                      </div>
                      <div style={{fontSize:12,color:C.muted,marginTop:2}}>{ev.venue} · {ev.time} · {pax} {T2("pax")} · 📜 {pkg||T2("Custom")}</div>
                      {ev.special&&<div style={{fontSize:11,color:C.amber,marginTop:2}}>⚠ {ev.special}</div>}
                    </div>
                    <div style={{textAlign:"center",flexShrink:0}}>
                      <div style={{fontSize:28,fontWeight:800,color:result.staff?C.gold:C.muted}}>{result.staff||"—"}</div>
                      <div style={{fontSize:10,color:C.muted}}>{T2("staff needed")}</div>
                    </div>
                  </div>
                  {result.staff&&result.fromConfig&&(
                    <div style={{padding:"12px 16px"}}>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:10,marginBottom:10}}>
                        <div style={{background:C.bg,borderRadius:10,padding:"8px 12px",textAlign:"center"}}>
                          <div style={{fontSize:10,color:C.muted}}>{T2("Ratio")}</div>
                          <div style={{fontSize:16,fontWeight:700,color:C.text}}>{result.num}:{result.den}</div>
                          <div style={{fontSize:10,color:C.muted}}>{result.ratioLabel}</div>
                        </div>
                        <div style={{background:C.bg,borderRadius:10,padding:"8px 12px",textAlign:"center"}}>
                          <div style={{fontSize:10,color:C.muted}}>{T2("Extra")}</div>
                          <div style={{fontSize:16,fontWeight:700,color:C.amber}}>+{result.extras}</div>
                          <div style={{fontSize:10,color:C.muted}}>{T2("staff")}</div>
                        </div>
                        <div style={{background:C.goldBg,border:`1px solid ${C.goldBorder}`,borderRadius:10,padding:"8px 12px",textAlign:"center"}}>
                          <div style={{fontSize:10,color:C.gold}}>{T2("Total")}</div>
                          <div style={{fontSize:20,fontWeight:800,color:C.gold}}>{result.staff}</div>
                          <div style={{fontSize:10,color:C.gold}}>{T2("staff")}</div>
                        </div>
                      </div>
                      <div style={{fontSize:11,color:C.muted,background:C.bg,borderRadius:8,padding:"8px 12px"}}>
                        ⚙ {T2("From this function's Waiters Ratio config")} ({T2(result.ratioLabel)})
                      </div>
                    </div>
                  )}
                  {result.staff&&!result.fromConfig&&(
                    <div style={{padding:"12px 16px"}}>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:10,marginBottom:10}}>
                        <div style={{background:C.bg,borderRadius:10,padding:"8px 12px",textAlign:"center"}}>
                          <div style={{fontSize:10,color:C.muted}}>{T2("Base")}</div>
                          <div style={{fontSize:16,fontWeight:700,color:C.text}}>{result.base}</div>
                          <div style={{fontSize:10,color:C.muted}}>@ {result.basePax} {T2("pax")}</div>
                        </div>
                        <div style={{background:C.bg,borderRadius:10,padding:"8px 12px",textAlign:"center"}}>
                          <div style={{fontSize:10,color:C.muted}}>{T2("Extra")}</div>
                          <div style={{fontSize:16,fontWeight:700,color:C.amber}}>+{result.extraStaff}</div>
                          <div style={{fontSize:10,color:C.muted}}>+{result.extraPax} {T2("pax")}</div>
                        </div>
                        <div style={{background:C.goldBg,border:`1px solid ${C.goldBorder}`,borderRadius:10,padding:"8px 12px",textAlign:"center"}}>
                          <div style={{fontSize:10,color:C.gold}}>{T2("Total")}</div>
                          <div style={{fontSize:20,fontWeight:800,color:C.gold}}>{result.staff}</div>
                          <div style={{fontSize:10,color:C.gold}}>{T2("staff")}</div>
                        </div>
                      </div>
                      <div style={{fontSize:11,color:C.muted,background:C.bg,borderRadius:8,padding:"8px 12px"}}>
                        📊 {T2("Scale")}: +{result.per100} {T2("staff per")} 100 {T2("pax")} · +{result.per50} {T2("staff per")} 50 {T2("pax")}
                        {/luxury/i.test(pkg)&&<span style={{color:C.gold,marginLeft:6}}>★ {T2("Luxury rate")}</span>}
                      </div>
                    </div>
                  )}
                  {!result.staff&&<div style={{padding:"12px 16px",fontSize:12,color:C.muted}}>{result.note}</div>}
                </Card>
              );
            })}
            {allEvs.length>1&&grandTotal>0&&(
              <Card style={{padding:"14px 18px",background:C.goldBg,border:`2px solid ${C.gold}40`}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <span style={{fontSize:14,fontWeight:700,color:C.gold}}>{T2("Grand Total Service Staff")}</span>
                  <span style={{fontSize:24,fontWeight:800,color:C.gold}}>{grandTotal}</span>
                </div>
              </Card>
            )}

            {/* ── Admin: Edit Allocation Rules ── */}
            {(currentUser?.role==='admin')&&(()=>{
              function openRule(pkg){
                const r=ALLOC_BASE[pkg]||{per100:6,per50:3,ref:[]};
                setRuleForm_({per100:r.per100||6,per50:r.per50||3,ref:(r.ref||[]).map(x=>({...x}))});
                setEditRule_(pkg);
              }
              function addRefRow(){setRuleForm_(f=>({...f,ref:[...f.ref,{pax:0,staff:0}]}));}
              function removeRefRow(i){setRuleForm_(f=>({...f,ref:f.ref.filter((_,j)=>j!==i)}));}
              function updateRef(i,k,v){setRuleForm_(f=>{const ref=[...f.ref];ref[i]={...ref[i],[k]:+v||0};return{...f,ref};});}
              async function saveRule(){
                if(!editRule||!supabase)return;
                setRuleSaving_(true);
                try{
                  const {error}=await supabase.from('staff_allocation_rules').upsert({
                    menu_package:editRule,per_100:ruleForm.per100,per_50:ruleForm.per50,
                    ref_data:ruleForm.ref
                  },{onConflict:'menu_package'});
                  if(error)throw error;
                  if(setAllocRules)setAllocRules(p=>({...p,[editRule]:{ref:ruleForm.ref,per100:ruleForm.per100,per50:ruleForm.per50}}));
                  setEditRule_(null);
                }catch(e){alert('Save failed: '+e.message);}
                setRuleSaving_(false);
              }
              return(
                <div style={{marginTop:20}}>
                  <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:8}}>⚙️ {T2("Allocation Rules")} <span style={{fontSize:11,fontWeight:400,color:C.muted}}>(admin)</span></div>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6,marginBottom:8}}>
                    {Object.keys(ALLOC_BASE).map(pkg=>{
                      const r=ALLOC_BASE[pkg];
                      return(
                        <button key={pkg} onClick={()=>openRule(pkg)}
                          style={{padding:"10px 12px",borderRadius:10,border:`1px solid ${C.border}`,background:C.surface,cursor:"pointer",textAlign:"left"}}>
                          <div style={{fontSize:12,fontWeight:600,color:C.text}}>{pkg}</div>
                          <div style={{fontSize:10,color:C.muted,marginTop:2}}>+{r.per100}/100pax · +{r.per50}/50pax · {(r.ref||[]).length} ref pts</div>
                        </button>
                      );
                    })}
                  </div>
                  {editRule&&(
                    <div style={{position:"fixed",inset:0,zIndex:9999,background:"rgba(0,0,0,.5)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
                      <div style={{background:C.surface,borderRadius:16,padding:"20px",maxWidth:420,width:"100%",border:`2px solid ${C.goldBorder}`,boxShadow:"0 16px 48px rgba(0,0,0,.3)"}}>
                        <div style={{fontSize:16,fontWeight:700,color:C.gold,marginBottom:12}}>{editRule}</div>
                        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:12}}>
                          <div>
                            <div style={{fontSize:11,color:C.muted,marginBottom:4}}>Staff per +100 pax</div>
                            <input type="number" value={ruleForm.per100} onChange={e=>setRuleForm_(f=>({...f,per100:+e.target.value||0}))}
                              style={{width:"100%",padding:"8px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg,boxSizing:"border-box"}}/>
                          </div>
                          <div>
                            <div style={{fontSize:11,color:C.muted,marginBottom:4}}>Staff per +50 pax</div>
                            <input type="number" value={ruleForm.per50} onChange={e=>setRuleForm_(f=>({...f,per50:+e.target.value||0}))}
                              style={{width:"100%",padding:"8px 12px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:13,color:C.text,background:C.bg,boxSizing:"border-box"}}/>
                          </div>
                        </div>
                        <div style={{fontSize:12,fontWeight:600,color:C.text,marginBottom:6}}>Reference Points</div>
                        {ruleForm.ref.map((r,i)=>(
                          <div key={i} style={{display:"flex",gap:8,alignItems:"center",marginBottom:6}}>
                            <input type="number" value={r.pax} onChange={e=>updateRef(i,'pax',e.target.value)} placeholder="Pax"
                              style={{flex:1,padding:"7px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.bg}}/>
                            <input type="number" value={r.staff} onChange={e=>updateRef(i,'staff',e.target.value)} placeholder="Staff"
                              style={{flex:1,padding:"7px 10px",borderRadius:8,border:`1px solid ${C.border}`,fontSize:12,color:C.text,background:C.bg}}/>
                            <button onClick={()=>removeRefRow(i)} style={{padding:"4px 8px",borderRadius:6,border:`1px solid ${C.redBorder}`,background:C.redBg,color:C.red,fontSize:11,cursor:"pointer"}}>✕</button>
                          </div>
                        ))}
                        <button onClick={addRefRow} style={{padding:"6px 12px",borderRadius:8,border:`1px solid ${C.border}`,background:C.bg,color:C.muted,fontSize:11,cursor:"pointer",marginBottom:12}}>+ Add Reference Point</button>
                        <div style={{display:"flex",gap:8}}>
                          <button onClick={saveRule} disabled={ruleSaving}
                            style={{flex:1,padding:"12px",borderRadius:10,background:C.green,color:"#fff",border:"none",fontSize:13,fontWeight:600,cursor:"pointer",opacity:ruleSaving?.5:1}}>
                            {ruleSaving?"Saving…":"💾 Save"}
                          </button>
                          <button onClick={()=>setEditRule_(null)}
                            style={{padding:"12px 16px",borderRadius:10,background:C.bg,border:`1px solid ${C.border}`,color:C.muted,fontSize:13,cursor:"pointer"}}>Cancel</button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })()}

      {/* ══════ SERVICE: Checklist ══════ */}
      {selDept==="service"&&activeTab==="checklist"&&(
        <div>
          {selEvs.map(ev=>{
            const checks = svcChecks[ev.id]||{};
            const doneCt = SERVICE_CHECKLIST.filter(c=>checks[c.id]).length;
            return (
              <Card key={ev.id} style={{marginBottom:10,padding:0,overflow:"hidden"}}>
                <div style={{padding:"12px 16px",background:C.bg,borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <div><div style={{fontSize:13,fontWeight:700,color:C.text}}>{ev.guest}</div><div style={{fontSize:12,color:C.muted}}>{ev.venue} · {ev.time} · {ev.pax} {T2("pax")}</div></div>
                  <span style={{fontSize:12,fontWeight:700,color:doneCt===SERVICE_CHECKLIST.length?C.green:C.amber}}>{doneCt}/{SERVICE_CHECKLIST.length}</span>
                </div>
                <div style={{padding:"12px 16px",display:"grid",gridTemplateColumns:"repeat(auto-fit, minmax(96px, 1fr))",gap:8}}>
                  {SERVICE_CHECKLIST.map(item=>{
                    const done = !!checks[item.id];
                    return (
                      <div key={item.id} onClick={()=>{const nextVal=!done;setSvcChecks(p=>({...p,[ev.id]:{...(p[ev.id]||{}),[item.id]:nextVal}}));persistCheck(ev.id,'service',item.id,nextVal);}}
                        style={{display:"flex",flexDirection:"column",alignItems:"center",textAlign:"center",gap:4,padding:"10px 6px",borderRadius:10,cursor:"pointer",background:done?C.greenBg:C.surface,border:`1px solid ${done?C.greenBorder:C.border}`,minHeight:84}}>
                        <span style={{fontSize:16}}>{item.icon}</span>
                        <span style={{fontSize:10.5,lineHeight:1.25,color:done?C.green:C.text,textDecoration:done?"line-through":"none"}}>{lang==="hi"?item.h:item.label}</span>
                        <div style={{width:18,height:18,borderRadius:4,border:`2px solid ${done?C.green:C.border}`,background:done?C.green:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,marginTop:"auto"}}>
                          {done&&<span style={{color:"#fff",fontSize:9}}>✓</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            );
          })}
          {selEvs.length===0&&<div style={{textAlign:"center",padding:24,background:C.bg,borderRadius:10,color:C.muted,fontSize:12}}>{T2("No events on this date")}</div>}
        </div>
      )}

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



    </div>
  );
}

export { DeptView };


