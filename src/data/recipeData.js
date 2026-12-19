// Ambria FnB — Recipe database, SOP steps, dish helpers
// Extracted from App.jsx
// ALL RECIPE DATA NOW LIVES IN SUPABASE — this file provides structure + helper functions only

import { MENU_PACKAGES, MENU_PACKAGE_SECTIONS } from './menuPackages.js';
import INGREDIENT_HINDI from './ingredientHindi.js';
import { buildDishSectionsMap, primarySectionFor, sectionIdsFor, sectionSortMapFor } from '../lib/dishSections.js';

   // Raw dish_section_links rows (the true many-to-many dish<->catalogue-
   // section join table) -- kept live here, separately from DISH_MASTER
   // itself, because a single realtime row-change event only tells you
   // about ONE membership; recomputing a dish's full section_id (tie-break)
   // / section_ids (full set) needs every row for that dish, not just the
   // one that changed. Seeded at boot from loadAllConfig's own fetch (see
   // hydrateRecipeData below), kept current by subscribeDishMetaRealtime's
   // dish_section_links handler.
   let DISH_SECTION_LINKS = [];
   function recomputeDishSectionFields(dishName) {
     if (!dishName || !DISH_MASTER[dishName]) return;
     var map = buildDishSectionsMap(DISH_SECTION_LINKS);
     DISH_MASTER[dishName] = {
       ...DISH_MASTER[dishName],
       section_id: primarySectionFor(dishName, map),
       section_ids: sectionIdsFor(dishName, map),
       section_sort: sectionSortMapFor(dishName, map),
     };
   }

   let DISH_HINDI_MAP = {};
   function setDishHindiMap(m) { DISH_HINDI_MAP = m || {}; }
   function upsertDishHindi(dishName, hi) {
     if (!dishName) return;
     if (hi) DISH_HINDI_MAP[dishName] = hi;
     else delete DISH_HINDI_MAP[dishName];
   }
   function upsertDishCat(dishName, catId) {
     if (!dishName) return;
     if (catId) DISH_CAT_MAP[dishName] = catId;
     else delete DISH_CAT_MAP[dishName];
   }

   // ── Dish master catalogue (canonical list of every dish we serve) ──
   // Shape: { [dish_name]: { is_active, notes, image_url, diet } }
   // diet: 'veg' | 'nonveg' | 'egg' | 'jain' | null (unclassified) — same
   // vocabulary as salesConfig.js's DIET_TAGS. Never guessed from the name.
   let DISH_MASTER = {};
   function setDishMaster(m) { DISH_MASTER = m || {}; }
   function upsertDishMaster(dishName, patch) {
     if (!dishName) return;
     const prev = DISH_MASTER[dishName] || { is_active: true };
     DISH_MASTER[dishName] = { ...prev, ...(patch || {}) };
   }
   function resolveDishDiet(dishName) {
     if (!dishName) return null;
     const row = DISH_MASTER[dishName];
     return (row && row.diet) || null;
   }
   function deactivateDish(dishName) {
     if (!dishName || !DISH_MASTER[dishName]) return;
     DISH_MASTER[dishName] = { ...DISH_MASTER[dishName], is_active: false };
   }

   // ── Dish → Ops store item mapping (V62) ──
   // Shape: { [dish_name]: { ops_item_id, ops_inventory_id, ops_item_name, ops_item_hindi, ops_item_unit, qty_per_cover } }
   // V64: ops_inventory_id is the stable prefix key (CS-/FLO-/PRBR-) that survives Ops inventory rebuilds; ops_item_id is legacy numeric, kept for back-compat during migration
   let DISH_STORE_MAP = {};
   function setDishStoreMap(m) { DISH_STORE_MAP = m || {}; }
   function upsertDishStoreMap(dishName, row) {
     if (!dishName) return;
     if (row) DISH_STORE_MAP[dishName] = row;
     else delete DISH_STORE_MAP[dishName];
   }

function guessSectionForDish(name) {
  const n = (name||"").toLowerCase().trim();

  // ── Beverages — checked FIRST (juices/drinks/coolers often have fruit words) ──
  if(/\bjuice|lassi|mocktail|shikanji|jaljeera|\btea\b|lemonade|aerated|mineral water|\bcoke\b|\bfanta\b|\bsprite\b|mojito|pina colada|\bpunch\b|cooler|shots|green apple cooler|sweet sunrise|rose sherbet|\bsodas|virgin|thandai|aam panna|nimbu pani|chaas|fruit counter|fresh fruit|imported fruit|\bfruits\b|fruit punch|refreshing station|fresh juices|\bshakes\b/i.test(n)) return "Beverages";

  // ── Sweets / Desserts — check before Indian (halwa, kheer etc) ──
  if(/halwa|gulab jamun|\bkheer\b|\bbarfi\b|jalebi|rasmalai|rabri|\bkulfi\b|ice.?cream|mithai|dessert|gajar ka|mousse|parfait|\bcake\b|brownie|cheesecake|tiramisu|\bpudding\b|boondi|sheera|payasam|basundi|kaju|\bpeda\b|ladoo|modak|rasgulla|cham.?cham|kalakand|bal.?mithai|ghevar|gajak|revdi|coconut barfi|chocolate fountain|live dessert|assorted dessert|sweet counter|mithai counter|paan counter/i.test(n)) return "Sweets";

  // ── Chaat — before Indian ──
  if(/chaat|golgap|pani puri|\bbhel\b|bhalla papdi|matra kulcha|moonglet|aloo tikki|khajoor chutney|papdi|\bsev\b|ragda|aloo chana|kund.?dahi|\bpuchka\b|dahi station|chaat counter|street food|crispy aloo/i.test(n)) return "Chaat";

  // ── APC (Achar, Papad, Chutney, Raita) — checked before the generic Indian
  // Curries catch-all, or these all fell through to Main Course ──
  if(/\bachar\b|\bpapad\b|chutney|\braita\b/i.test(n)) return "APC";

  // ── Tandoor ──
  if(/\btikka\b|seekh|\bkebab\b|tandoor|\bboti\b|chaap|\bshawarma\b|stuffed mushroom|afghani|ananas tikka|tandoori|galouti|dahi ke kabab|bhutte ki seekh|papad waala|golden coin|shami|galawat|kasturi|reshmi|murgh malai/i.test(n)) return "Tandoor";

  // ── Chinese / Pan-Asian ──
  if(/hakka|\bnoodle|manchurian|fried rice|kung pao|chilli paneer|schezwan|dim.?sum|spring roll|manchow|wonton|teppanyaki|\bthai\b|\bsushi\b|\bramen\b|udon|banh mi|kimchi|som tom|raw papaya|chilli garlic idli|honey chilli|szechuan|sichuan|crystal dim|chilli baby corn|pepper corn/i.test(n)) return "Chinese";

  // ── Continental / Bakery items → Indian (since we don't have Continental dept) ──
  if(/pasta|bruschetta|\bpizza\b|garlic bread|pita|falafel|hummus|babaganoush|mezze|lasagna|sandwich|burger|\bwrap\b|vol.au|cigar roll|corn and sweet pepper|corn pepper salad|caesar|waldorf|herb|watermelon|caprese|italian/i.test(n)) return "Indian Curries";

  // ── Soups → Chinese if clear; else Indian ──
  if(/\bsoup\b|\bshorba\b/i.test(n)) {
    if(/manchow|hot.?sour|tom|wonton/i.test(n)) return "Chinese";
    return "Indian Curries";
  }

  // ── Salads → Indian (served from main kitchen) ──
  if(/\bsalad\b|\braita\b|\bkachumber\b/i.test(n)) return "Indian Curries";

  // ── Sweets catch-all: anything with "sweet" as standalone word ──
  if(/\bsweet\b/i.test(n)) return "Sweets";

  // ── Drinks/Stations ──
  if(/counter|station|bar |\bbar\b|live |stall/i.test(n)) {
    if(/chaat|pani puri|bhel/i.test(n)) return "Chaat";
    if(/dessert|sweet|ice cream|kulfi/i.test(n)) return "Sweets";
    if(/juice|mocktail|drink|beverag/i.test(n)) return "Beverages";
    if(/tandoor|kebab|tikka/i.test(n)) return "Tandoor";
  }

  return "Indian Curries";
}

// ─── GENERIC STEPS (fallback for dishes without recipe) ──────────

const GENERIC_STEPS = [
  {t:"Mesa",desc:"Wash, cut, measure all ingredients",tm:600,ccp:null,d1:true},
  {t:"Primary prep",desc:"Prepare base masala / paste / batter",tm:480,ccp:null,d1:true},
  {t:"Cooking",desc:"Cook the dish as per standard method",tm:900,ccp:null,d1:false},
  {t:"Final seasoning",desc:"Adjust salt, spice, garnish",tm:120,ccp:null,d1:false},
  {t:"Garnish & plate",desc:"Garnish and transfer to serving vessel",tm:60,ccp:null,d1:false},
];

// ─── RECIPE INGREDIENTS ──────────────────────────────────────────
// All ingredient data now lives in Supabase `recipes.ingredients` JSONB column.
// This object is kept as a hydration target — Supabase data merges in on boot.
// Only non-Supabase entries (if any) should remain here as fallback.
const RECIPE_INGREDIENTS = {};

// ─── RECIPE DATABASE ─────────────────────────────────────────────
// All recipe SOPs now live in Supabase `recipes` + `recipe_categories` tables.
// Local cats array is the fallback before Supabase loads.
// Recipe arrays are empty — hydrateRecipeData() fills them from Supabase on boot.
const RECIPE_DB = {
  cats:[
    {id:"halwai",name:"Halwai & Savoury",icon:"🫓",count:0},
    {id:"tandoor",name:"Indian Tandoor",icon:"🔥",count:0},
    {id:"chinese",name:"Chinese & Pan-Asian",icon:"🥢",count:0},
    {id:"beverages",name:"Beverages",icon:"☕",count:0},
    {id:"maincourse",name:"Indian Main Course",icon:"🍛",count:0},
    {id:"sweets",name:"Indian Desserts",icon:"🍮",count:0},
  ],
  recipes:{
    halwai:[],
    tandoor:[],
    chinese:[],
    beverages:[],
    maincourse:[],
    sweets:[],
  },
};

// ─── DISH NAME NORMALIZATION ─────────────────────────────────────
// Strips Hindi in parens, trailing tags (Live/Gravy/Station/Counter),
// normalizes dashes/slashes/ampersands to spaces, collapses whitespace.
function normDish(name) {
  if (!name) return "";
  return name
    .replace(/\s*\(.*?\)\s*/g, " ")        // remove parenthetical: (Agra Style), (दाल मखनी), (Chef's Special)
    .replace(/\s*[\/–—]\s*/g, " ")          // slashes & dashes → space
    .replace(/\s*&\s*/g, " ")               // ampersand → space
    .replace(/\b(live|gravy|station|counter|assorted|chef.?s?\s+special)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .toLowerCase().trim();
}

// Case/whitespace-insensitive DISH_NAME_MAP lookup — shared by findRecipeForDish's
// Tier 0 and by isDishNoSopMarked, so both agree on what counts as "mapped".
function lookupDishNameMap(dishName) {
  return DISH_NAME_MAP[dishName] || (Object.keys(DISH_NAME_MAP).find(k => k.toLowerCase().trim() === dishName.toLowerCase().trim()) && DISH_NAME_MAP[Object.keys(DISH_NAME_MAP).find(k => k.toLowerCase().trim() === dishName.toLowerCase().trim())]);
}

// findRecipeForDish returns null both for "nothing has been mapped yet" and for
// "deliberately marked __none__ — no SOP needed", since neither has a recipe to
// return. Callers that need to tell those apart (an Unmapped bucket, a Dashboard
// alert — anywhere a dish shows up specifically BECAUSE it lacks a recipe) must
// check this first and skip a dish it returns true for, or marking a dish
// "no SOP needed" would never actually clear it from that list.
function isDishNoSopMarked(dishName) {
  if (!dishName) return false;
  return lookupDishNameMap(dishName) === '__none__';
}

// Tier 0 (explicit dish_name_map link) + Tier 1 (exact name match) ONLY — the
// same two tiers getAllDishes's own hasRecipe trusts for the Dish Library
// "Unmapped" badge. Split out of findRecipeForDish so a caller that needs to
// show whether a dish REALLY has a recipe (not just "something fuzzy-
// matched") doesn't have to re-derive this logic — see DishMappingModal.jsx's
// "Currently linked to" display, which used to show findRecipeForDish's
// looser Tier 2 (substring) result as if it were a real saved link: a dish
// like "Afghani Malai Soya Chaap" with NO dish_name_map row at all still read
// "Currently linked to: Malai Soya Chaap" purely because that shorter
// recipe's name happens to be a text substring of its own — exactly the
// false-match risk findRecipeForDish's own Tier 2 comment already warns
// about, just surfaced as a misleading UI label instead of a bad Kitchen
// pipeline entry.
function findExplicitRecipeForDish(dishName) {
  if(!dishName || typeof RECIPE_DB === "undefined") return null;
  try {
    const all = RECIPE_DB.cats.flatMap(cat => (RECIPE_DB.recipes[cat.id]||[]).map(r=>({...r,cat})));
    const mapped = lookupDishNameMap(dishName);
    if (mapped === '__none__') return null;
    if (mapped) {
      const mapMatch = all.find(r => r.n === mapped || r.n.toLowerCase().trim() === mapped.toLowerCase().trim());
      if (mapMatch) return mapMatch;
    }
    const n = dishName.toLowerCase().trim();
    const exact = all.find(r=>r.n.toLowerCase()===n);
    if (exact) return exact;
    return null;
  } catch(e) { return null; }
}

function findRecipeForDish(dishName) {
  if(!dishName || typeof RECIPE_DB === "undefined") return null;
  try {
    const explicit = findExplicitRecipeForDish(dishName);
    if (explicit) return explicit;
    // Explicitly marked "no SOP" — authoritative, must not fall through to the
    // fuzzy tiers below (which can false-match short names as substrings of
    // unrelated recipes, e.g. "Tea" ⊂ "S-tea-med Chicken Dimsum").
    if (lookupDishNameMap(dishName) === '__none__') return null;
    const all = RECIPE_DB.cats.flatMap(cat => (RECIPE_DB.recipes[cat.id]||[]).map(r=>({...r,cat})));
    const n   = dishName.toLowerCase().trim();
    // Tier 2: substring match
    const sub = all.find(r=>n.includes(r.n.toLowerCase())||r.n.toLowerCase().includes(n));
    if (sub) return sub;
    // Tier 3: normalized match (strips Hindi, slashes, suffixes)
    const nn = normDish(dishName);
    if (nn) {
      const normMatch = all.find(r => normDish(r.n) === nn);
      if (normMatch) return normMatch;
      const normSub = all.find(r => nn.includes(normDish(r.n)) || normDish(r.n).includes(nn));
      if (normSub) return normSub;
    }
    return null;
  } catch(e) { return null; }
}

function getStepsForDish(name) {
  try {
    const r = findRecipeForDish(name);
    if (!r) { const allNames = RECIPE_DB.cats.flatMap(c=>(RECIPE_DB.recipes[c.id]||[]).map(r2=>r2.n)); console.warn('[SOP miss]', name, '→ no recipe found ('+allNames.length+' recipes in DB). Closest:', allNames.filter(rn=>rn.toLowerCase().includes(name.split(' ')[0].toLowerCase())||name.toLowerCase().includes(rn.split(' ')[0].toLowerCase()))); return GENERIC_STEPS; }
    // Defensive: handle triple-encoded steps (string instead of array)
    let steps = r.steps;
    if (typeof steps === 'string') { try { steps = JSON.parse(steps); } catch(e2){} }
    if (typeof steps === 'string') { try { steps = JSON.parse(steps); } catch(e3){} }
    if (!Array.isArray(steps) || steps.length === 0) { console.warn('[SOP miss]', name, '→ recipe found (' + r.n + ') but steps empty/invalid'); return GENERIC_STEPS; }
    return steps.map(s=>({t:s.t||"Step",desc:s.i||"",tm:s.tm||null,ccp:s.ccp||null,d1:!!s.d1,subs:Array.isArray(s.subs)&&s.subs.length>0?s.subs.map(sb=>({t:sb.t||"",i:sb.i||"",tm:sb.tm||0})):null}));
  } catch(e){ console.warn('[SOP miss]', name, '→ error:', e.message); }
  return GENERIC_STEPS;
}

// ─── SHARED HELPERS (used by Kitchen + Beverages) ───────────────
function fmtT(s){if(s>=3600)return Math.floor(s/3600)+"h "+Math.floor((s%3600)/60)+"m";if(s>=60)return Math.floor(s/60)+"m "+String(s%60).padStart(2,"0")+"s";return s+"s";}
const BEV_RE=/mocktail|juice|drink|tea|coffee|lassi|sharbat|nimbu|jal jeera|chaas|sprite|coke|fanta|lemonade|virgin|pina|mojito|sunrise|mineral|water|soda/i;
function getFullSteps(name){
  const isBev=guessSectionForDish(name)==="Beverages";
  const sopSteps=getStepsForDish(name);
  // A dish with its own SOP recipe (set up the same way as any other recipe,
  // just filed under the Beverages category) should show ITS steps, not the
  // generic per-type template below. getStepsForDish returns the exact
  // GENERIC_STEPS constant when nothing is mapped for this dish, so that's
  // the one reliable signal that no real recipe exists to prefer.
  if(isBev && sopSteps!==GENERIC_STEPS){
    return [{t:"Collect ingredients from Store",i:"Collect syrups, fruits, ice, garnishes, glasses per recipe. Verify stock.",tm:900,store:true},...sopSteps];
  }
  if(isBev){
    const bevSteps=[{t:"Collect ingredients from Store",i:"Collect syrups, fruits, ice, garnishes, glasses per recipe. Verify stock.",tm:900,store:true},{t:"Setup counter at venue",i:"Arrange dispensers, ice bins, garnish trays, glasses on counter",tm:600}];
    if(/fruit counter|fresh fruit|imported fruit|\bfruits\b/i.test(name)){bevSteps.push({t:"Wash & sort fruits",i:"Wash all fruits thoroughly. Sort Indian and imported separately.",tm:600},{t:"Peel & slice",i:"Peel, deseed, and slice fruits into serving portions",tm:900},{t:"Arrange on platter",i:"Arrange beautifully on platters with garnish. Keep chilled.",tm:300},{t:"Serve fresh",i:"Replenish platters as needed. Keep ice bed fresh.",tm:0,live:true});}
    else if(/mocktail|virgin|pina|mojito|sunrise|pink lady|blue lagoon/i.test(name)){bevSteps.push({t:"Prepare base mix",i:"Mix syrups, juices, soda as per recipe proportion",tm:300},{t:"Ice & garnish prep",i:"Crush/cube ice, cut fruit slices, prepare mint sprigs",tm:300},{t:"Serve fresh on order",i:"Pour over ice, garnish, serve immediately to guests",tm:0,live:true});}
    else if(/tea|coffee|chai/i.test(name)){bevSteps.push({t:"Boil water & brew",i:"Boil water/milk, add tea leaves/coffee, brew to strength",tm:480},{t:"Strain & serve",i:"Strain into cups, add sugar per guest preference",tm:0,live:true});}
    else if(/juice|nimbu|jal jeera|sharbat|chaas|lassi/i.test(name)){bevSteps.push({t:"Blend & mix",i:"Blend fruits/ingredients, strain if needed, adjust sweetness",tm:360},{t:"Chill & serve",i:"Add ice, pour into glasses, garnish with mint/fruit slice",tm:0,live:true});}
    else{bevSteps.push({t:"Chill & arrange",i:"Chill bottles/cans, arrange on ice bed at counter",tm:300},{t:"Serve on demand",i:"Pour/open and serve to guests",tm:0,live:true});}
    return bevSteps;
  }
  return [{t:"Collect ingredients from Store",i:"Collect all ingredients as per recipe from AP/AE store. Verify quantities.",tm:1200,store:true},...sopSteps];
}

// ─── DISH IMAGE MAP (Unsplash food photos) ───────────────────────────────────
// `strict` returns a photo ONLY for a dish that is actually in the map below.
// Without it this falls through a first-word substring match, then keyword
// guesses, then one generic photo for everything else — so unmapped dishes all
// came out wearing the same wrong picture.
function getDishImageUrl(dishName, strict = false) {
  const DISH_IMAGES = {
    "Paneer Lababdar":"https://images.unsplash.com/photo-1565557623262-b51c2513a641?w=400&q=70",
    "Dal Makhani":"https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=400&q=70",
    "Dal-E-Ambria":"https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=400&q=70",
    "Palak Paneer":"https://images.unsplash.com/photo-1631452180519-c014fe946bc7?w=400&q=70",
    "Malai Kofta":"https://images.unsplash.com/photo-1645177628172-a94c1f96e6db?w=400&q=70",
    "Butter Chicken":"https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=400&q=70",
    "Murgh Lababdar":"https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=400&q=70",
    "Mutton Rogan Josh":"https://images.unsplash.com/photo-1545247181-516773cae754?w=400&q=70",
    "Mutton Beliram":"https://images.unsplash.com/photo-1545247181-516773cae754?w=400&q=70",
    "Dum Aloo Kashmiri":"https://images.unsplash.com/photo-1606491956689-2ea866880c84?w=400&q=70",
    "Amritsari Pindi Choley":"https://images.unsplash.com/photo-1585937421612-70a008356fbe?w=400&q=70",
    "Kadhi Pakoda":"https://images.unsplash.com/photo-1630851840633-f96999247032?w=400&q=70",
    "Sarson Ka Saag":"https://images.unsplash.com/photo-1606491956689-2ea866880c84?w=400&q=70",
    "Hyderabadi Subz Biryani":"https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=400&q=70",
    "Chicken Dum Biryani":"https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=400&q=70",
    "Gobhi Masala":"https://images.unsplash.com/photo-1574653853027-5382a3d23a15?w=400&q=70",
    "Diwan-e-Handi":"https://images.unsplash.com/photo-1565557623262-b51c2513a641?w=400&q=70",
    "Paneer Tikka Shashlik":"https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?w=400&q=70",
    "Paneer Tikka":"https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?w=400&q=70",
    "Murgh Malai Tikka":"https://images.unsplash.com/photo-1599487488170-d11ec9c172f0?w=400&q=70",
    "Mutton Seekh Kebab":"https://images.unsplash.com/photo-1606491956689-2ea866880c84?w=400&q=70",
    "Tandoori Roti":"https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=400&q=70",
    "Naan":"https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=400&q=70",
    "Steamed Rice":"https://images.unsplash.com/photo-1516684732162-798a0062be99?w=400&q=70",
    "Veg Biryani":"https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=400&q=70",
    "Jeera Rice":"https://images.unsplash.com/photo-1516684732162-798a0062be99?w=400&q=70",
    "Golgappe with Varieties of Water":"https://images.unsplash.com/photo-1606491956689-2ea866880c84?w=400&q=70",
    "Golgappe":"https://images.unsplash.com/photo-1606491956689-2ea866880c84?w=400&q=70",
    "Crispy Aloo Tikki":"https://images.unsplash.com/photo-1601050690597-df0568f70950?w=400&q=70",
    "Honey Chilli Potatoes":"https://images.unsplash.com/photo-1576402187878-974f70c890a5?w=400&q=70",
    "Veg Manchurian Gravy":"https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?w=400&q=70",
    "Vegetable Hakka Noodles":"https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?w=400&q=70",
    "Chilli Chicken Dry":"https://images.unsplash.com/photo-1610057099431-d73a1c9d2f2f?w=400&q=70",
    "Gajar Ka Halwa":"https://images.unsplash.com/photo-1576158113928-4c240eaaf360?w=400&q=70",
    "Gulab Jamun":"https://images.unsplash.com/photo-1607920591413-4ec007e70023?w=400&q=70",
    "Ras Malai":"https://images.unsplash.com/photo-1611270418597-a6c77f4b7271?w=400&q=70",
    "Phirni":"https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=400&q=70",
    "Gulab Kheer":"https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=400&q=70",
    "Kaju Katli":"https://images.unsplash.com/photo-1519676867240-f03562e64548?w=400&q=70",
    "Jalebi":"https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=400&q=70",
    "Tilla Kulfi":"https://images.unsplash.com/photo-1559703248-dcaaec9fab78?w=400&q=70",
    "Rasgulla":"https://images.unsplash.com/photo-1581424089014-81c0c5ca0bd7?w=400&q=70",
    "Moong Dal Halwa":"https://images.unsplash.com/photo-1576158113928-4c240eaaf360?w=400&q=70",
    "Shahi Tukda":"https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=400&q=70",
    "Fruit Cream":"https://images.unsplash.com/photo-1488477181946-6428a0291777?w=400&q=70",
    "Fruit Custard":"https://images.unsplash.com/photo-1488477181946-6428a0291777?w=400&q=70",
    "Bhindi Do Pyaza":"https://images.unsplash.com/photo-1674825810891-4e3c0e92da19?w=400&q=70",
    "Dal Tarka":"https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=400&q=70",
    "Fish Goan Curry":"https://images.unsplash.com/photo-1565557623262-b51c2513a641?w=400&q=70",
    "Egg Curry":"https://images.unsplash.com/photo-1565557623262-b51c2513a641?w=400&q=70",
    "Dhaba Chicken":"https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=400&q=70",
    "Subz Miloni":"https://images.unsplash.com/photo-1631452180519-c014fe946bc7?w=400&q=70",
    "Aloo Methi":"https://images.unsplash.com/photo-1574653853027-5382a3d23a15?w=400&q=70",
    "Mirch Ka Salan":"https://images.unsplash.com/photo-1565557623262-b51c2513a641?w=400&q=70",
  };
  // Exact match
  if(DISH_IMAGES[dishName]) return DISH_IMAGES[dishName];
  if(strict) return null;
  // Partial match
  const key = Object.keys(DISH_IMAGES).find(k=>dishName.toLowerCase().includes(k.toLowerCase())||k.toLowerCase().includes(dishName.split(" ")[0].toLowerCase()));
  if(key) return DISH_IMAGES[key];
  // Fallback by section keyword
  const dl = dishName.toLowerCase();
  if(dl.includes("paneer")||dl.includes("tofu")) return "https://images.unsplash.com/photo-1565557623262-b51c2513a641?w=400&q=70";
  if(dl.includes("chicken")||dl.includes("murgh")) return "https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=400&q=70";
  if(dl.includes("mutton")||dl.includes("lamb")) return "https://images.unsplash.com/photo-1545247181-516773cae754?w=400&q=70";
  if(dl.includes("biryani")||dl.includes("rice")||dl.includes("pulao")) return "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=400&q=70";
  if(dl.includes("dal")||dl.includes("lentil")) return "https://images.unsplash.com/photo-1546833999-b9f581a1996d?w=400&q=70";
  if(dl.includes("naan")||dl.includes("roti")||dl.includes("bread")) return "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=400&q=70";
  if(dl.includes("tikka")||dl.includes("kebab")||dl.includes("seekh")) return "https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?w=400&q=70";
  if(dl.includes("halwa")||dl.includes("kheer")||dl.includes("sweet")||dl.includes("rabri")) return "https://images.unsplash.com/photo-1576158113928-4c240eaaf360?w=400&q=70";
  if(dl.includes("chaat")||dl.includes("golgapp")||dl.includes("papdi")) return "https://images.unsplash.com/photo-1606491956689-2ea866880c84?w=400&q=70";
  return "https://images.unsplash.com/photo-1512058564366-18510be2db19?w=400&q=70";
}


// ─── HYDRATE FROM SUPABASE ──────────────────────────────────────
// Called once on boot from App.jsx after loadAllConfig()
// Merges Supabase recipe_categories + recipes + recipe_ingredients into the in-memory objects
function hydrateRecipeData(cfg) {
  // Hydrate categories
  if (cfg.recipeCategories && cfg.recipeCategories.length) {
    RECIPE_DB.cats = cfg.recipeCategories.map(c => ({
      id: c.id, name: c.name, icon: c.icon || '📋', color: c.color || '#61708C', count: 0, manpowerCounter: c.manpower_counter || null
    }));
  }
  // Hydrate recipes by category
  if (cfg.recipes) {
    Object.keys(cfg.recipes).forEach(catId => {
      RECIPE_DB.recipes[catId] = cfg.recipes[catId];
    });
  }
  // Update counts
  RECIPE_DB.cats.forEach(c => {
    c.count = (RECIPE_DB.recipes[c.id] || []).length;
  });
  // Hydrate per-pax ingredients (from legacy recipe_ingredients table, if any)
  if (cfg.recipeIngredients) {
    Object.assign(RECIPE_INGREDIENTS, cfg.recipeIngredients);
  }
  // Hydrate dish→category classification map
  if (cfg.dishCategories) {
    DISH_CAT_MAP = cfg.dishCategories;
  }
  // Hydrate LMS→SOP dish name map
  if (cfg.dishNameMap) {
    DISH_NAME_MAP = cfg.dishNameMap;
  }
  // Hydrate dish → Hindi override map
  if (cfg.dishHindiMap) {
    DISH_HINDI_MAP = cfg.dishHindiMap;
  }
  // Hydrate dish master catalogue
  if (cfg.dishMaster) {
    DISH_MASTER = cfg.dishMaster;
  }
  // Hydrate the raw dish<->section membership rows (section_id/section_ids
  // on DISH_MASTER entries are already baked in via cfg.dishMaster above --
  // this is purely so later realtime dish_section_links events can
  // recompute just the one affected dish without needing a full reload).
  if (cfg.dishSectionLinks) {
    DISH_SECTION_LINKS = cfg.dishSectionLinks;
  }
  // V62: Hydrate dish → Ops store item map
  if (cfg.dishStoreMap) {
    DISH_STORE_MAP = cfg.dishStoreMap;
  }
  // A component mounted before boot hydration finishes (App.jsx restores a
  // cached login before config has loaded) would otherwise keep showing
  // whatever it read on its OWN mount — an empty/stale dish list — until an
  // unrelated realtime change happened to notify it later. notifyDishDataChange
  // is defined further down in this file but, as a function declaration, is
  // hoisted and safely callable here regardless of source order.
  notifyDishDataChange();
}

// ─── RECIPE REALTIME SYNC ────────────────────────────────────────
// RECIPE_DB is a plain mutable object, not React state — hydrated once at
// boot and otherwise never re-fetched. A recipe edited anywhere (ingredient
// merge in StoreModule, SOP edits in KitchenHub, another device/tab) used to
// only reach THAT tab's RECIPE_DB; every other open tab kept serving its
// stale copy until a full page reload. Call this once at boot (App.jsx) so
// RECIPE_DB stays live-patched for the whole session regardless of which
// screen is open — the next time any view re-renders (e.g. reopening the
// Ordering Sheet modal) it reads the current data, no reload needed.
function patchRecipeRow(r, isDelete) {
  try {
    if (isDelete) {
      const oldId = r && r.id;
      Object.keys(RECIPE_DB.recipes || {}).forEach(catId => {
        RECIPE_DB.recipes[catId] = (RECIPE_DB.recipes[catId] || []).filter(x => x.id !== oldId);
      });
      return;
    }
    if (!r) return;
    const entry = {
      id: r.id,
      n: r.dish_name,
      n_hi: r.dish_name_hi || '',
      sub: r.sub || '',
      steps: typeof r.steps === 'string' ? JSON.parse(r.steps) : r.steps,
      ingredients: r.ingredients && typeof r.ingredients === 'string' ? JSON.parse(r.ingredients) : (r.ingredients || null),
      yield: r.yield && typeof r.yield === 'string' ? JSON.parse(r.yield) : (r.yield || null),
      bg: !!r.bg,
    };
    const catId = String(r.category_id);
    // Drop from any other category first, in case this was a category move
    Object.keys(RECIPE_DB.recipes || {}).forEach(cid => {
      if (cid !== catId) RECIPE_DB.recipes[cid] = (RECIPE_DB.recipes[cid] || []).filter(x => x.id !== r.id);
    });
    if (!RECIPE_DB.recipes[catId]) RECIPE_DB.recipes[catId] = [];
    const list = RECIPE_DB.recipes[catId];
    const idx = list.findIndex(x => x.id === r.id);
    if (idx >= 0) list[idx] = entry; else list.push(entry);
    const catObj = (RECIPE_DB.cats || []).find(c => c.id === catId);
    if (catObj) catObj.count = list.length;
  } catch (e) {
    console.error('[patchRecipeRow] failed', e);
  }
}
// A small pub-sub set so a consumer (useMenuItemGrouping.js's allDishes —
// see its own comment) can re-derive whatever it built from DISH_MASTER/
// RECIPE_DB/DISH_CAT_MAP/DISH_NAME_MAP/DISH_HINDI_MAP the moment any of them
// actually changes, WITHOUT opening its own separate realtime channel.
// Opening a second, independent subscription to the same table was tried
// first and reviewed out: realtime-js gives no ordering guarantee between
// two separate channels receiving the same underlying row change, so a
// consumer's own channel could fire and re-read BEFORE this file's own
// handler (a different channel) had actually patched the map yet — a race
// that could leave a consumer stuck one change stale until some unrelated
// later change came along. Calling listeners from INSIDE each handler here,
// after it finishes patching, removes that race by construction: by the
// time a listener runs, the map it's about to re-read is already current.
const dishDataListeners = new Set();
function onDishDataChange(cb) {
  dishDataListeners.add(cb);
  return function () { dishDataListeners.delete(cb); };
}
function notifyDishDataChange() {
  dishDataListeners.forEach(function (cb) {
    try { cb(); } catch (e) { console.error('[recipeData] onDishDataChange listener threw:', e); }
  });
}

function subscribeRecipeRealtime(supabase) {
  return supabase.channel('recipes_global_rt')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'recipes' }, (p) => {
      if (p.eventType === 'DELETE') patchRecipeRow(p.old, true);
      else patchRecipeRow(p.new, false);
      notifyDishDataChange();
    })
    .subscribe();
}

function upsertDishNameMap(lmsName, recipeDishName) {
  if (!lmsName) return;
  if (recipeDishName) DISH_NAME_MAP[lmsName] = recipeDishName;
  else delete DISH_NAME_MAP[lmsName];
}

// Same disease as RECIPE_DB above, same fix: these five maps (category tag,
// LMS-name→SOP mapping, Hindi override, dish-master catalogue, Ops store
// mapping) are plain mutable objects hydrated once at boot with no realtime
// of their own — unlike RECIPE_DB/MENU_PACKAGES, which already got this
// treatment. DishLibrary.jsx/DishMappingModal.jsx patch their OWN tab's copy
// immediately after writing (via the upsert* helpers below), but any other
// already-open session (a Kitchen Hub tablet, a second admin) kept reading
// the stale map until a full reload — wrong category/department/recipe/
// store-item for the rest of a shift. Call this once at boot (App.jsx),
// alongside subscribeRecipeRealtime.
function subscribeDishMetaRealtime(supabase) {
  return supabase.channel('dish_meta_global_rt')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_categories' }, (p) => {
      const row = p.eventType === 'DELETE' ? p.old : p.new;
      upsertDishCat(row && row.dish_name, p.eventType === 'DELETE' ? null : row.category_id);
      notifyDishDataChange();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_name_map' }, (p) => {
      const row = p.eventType === 'DELETE' ? p.old : p.new;
      upsertDishNameMap(row && row.lms_name, p.eventType === 'DELETE' ? null : row.recipe_dish_name);
      notifyDishDataChange();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_hindi_map' }, (p) => {
      const row = p.eventType === 'DELETE' ? p.old : p.new;
      upsertDishHindi(row && row.dish_name, p.eventType === 'DELETE' ? null : row.hi);
      notifyDishDataChange();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dishes_master' }, (p) => {
      if (p.eventType === 'DELETE') { if (p.old && p.old.dish_name) delete DISH_MASTER[p.old.dish_name]; notifyDishDataChange(); return; }
      const r = p.new;
      if (!r || !r.dish_name) return;
      // section_id/section_ids deliberately NOT read from r.section_id here
      // — that raw column stopped being the source of truth once a dish's
      // sections live in dish_section_links; recompute from the rows this
      // session already has (DISH_SECTION_LINKS) instead of overwriting them
      // with the (now-stale) scalar column every time an UNRELATED field on
      // this dish changes (Hindi name, veg toggle, ...).
      var map = buildDishSectionsMap(DISH_SECTION_LINKS);
      DISH_MASTER[r.dish_name] = {
        is_active:       r.is_active !== false,
        notes:           r.notes || '',
        image_url:       r.image_url || '',
        section_id:      primarySectionFor(r.dish_name, map),
        section_ids:     sectionIdsFor(r.dish_name, map),
        sort_in_section: (r.sort_in_section == null ? null : r.sort_in_section),
        section_sort:    sectionSortMapFor(r.dish_name, map),
        diet:            r.diet || null,
        no_auto_select:  !!r.no_auto_select,
        alt_group:       r.alt_group || null
      };
      notifyDishDataChange();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_section_links' }, (p) => {
      const row = p.eventType === 'DELETE' ? p.old : p.new;
      if (!row || !row.dish_name || !row.section_id) return;
      const matches = function(x){ return x.dish_name === row.dish_name && x.section_id === row.section_id; };
      if (p.eventType === 'DELETE') {
        DISH_SECTION_LINKS = DISH_SECTION_LINKS.filter((x) => !matches(x));
      } else {
        const idx = DISH_SECTION_LINKS.findIndex(matches);
        if (idx >= 0) DISH_SECTION_LINKS[idx] = row; else DISH_SECTION_LINKS = [...DISH_SECTION_LINKS, row];
      }
      recomputeDishSectionFields(row.dish_name);
      notifyDishDataChange();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_store_map' }, (p) => {
      if (p.eventType === 'DELETE') { if (p.old && p.old.dish_name) delete DISH_STORE_MAP[p.old.dish_name]; return; }
      const r = p.new;
      if (!r || !r.dish_name || !r.ops_item_id) return;
      DISH_STORE_MAP[r.dish_name] = {
        ops_item_id:      r.ops_item_id,
        ops_inventory_id: r.ops_inventory_id || null,
        ops_item_name:    r.ops_item_name || '',
        ops_item_hindi:   r.ops_item_hindi || '',
        ops_item_unit:    r.ops_item_unit || '',
        qty_per_cover:    Number(r.qty_per_cover) || 1
      };
    })
    .subscribe();
}



// ─── DISH → CATEGORY RESOLVER ───────────────────────────────────
// Single source of truth: always returns SOP category, never kitchen sections.
// Priority: dish_categories table → recipes table → regex guess → fallback
let DISH_CAT_MAP = {};  // hydrated on boot
let DISH_NAME_MAP = {}; // LMS menu name → SOP recipe dish_name
//let DISH_HINDI_MAP = {}; // dish_name → Hindi override (menu-package dishes)

// Explicit admin-set tag only — no fuzzy fallback. getCatIdForDish always
// resolves to SOMETHING (guessed, or 'maincourse'), so a UI can't tell "this
// dish is explicitly tagged Beverages" from "we guessed Beverages" just from
// its return value; this is how it tells the two apart.
function getExplicitCatIdForDish(dishName) {
  if (!dishName) return null;
  const n = dishName.toLowerCase().trim();
  if (DISH_CAT_MAP[dishName]) return DISH_CAT_MAP[dishName];
  const k = Object.keys(DISH_CAT_MAP).find(k => k.toLowerCase().trim() === n);
  return k ? DISH_CAT_MAP[k] : null;
}

function getCatIdForDish(dishName) {
  if (!dishName) return null;
  const n = dishName.toLowerCase().trim();
  const explicit = DISH_CAT_MAP[dishName] || Object.keys(DISH_CAT_MAP).find(k => k.toLowerCase().trim() === n) && DISH_CAT_MAP[Object.keys(DISH_CAT_MAP).find(k => k.toLowerCase().trim() === n)];
  if (explicit) return explicit;
  // A dish explicitly marked "no SOP needed" (dish_name_map → '__none__') is
  // authoritative, same as findRecipeForDish's own guard above — matching it
  // against RECIPE_DB names below is the identical false-match-prone substring
  // search findRecipeForDish blocks for exactly this reason (e.g. "Tea" ⊂
  // "S-tea-med Chicken Dimsum"), just run again for a category instead of a
  // recipe. Skip straight to the regex-based guess, same as an untagged dish.
  const skipRecipeMatch = isDishNoSopMarked(dishName);
  if (!skipRecipeMatch) {
    for (const cat of RECIPE_DB.cats) {
      const recipes = RECIPE_DB.recipes[cat.id] || [];
      if (recipes.some(r => r.n && r.n.toLowerCase().trim() === n)) return cat.id;
    }
    for (const cat of RECIPE_DB.cats) {
      const recipes = RECIPE_DB.recipes[cat.id] || [];
      if (recipes.some(r => r.n && (n.includes(r.n.toLowerCase()) || r.n.toLowerCase().includes(n)))) return cat.id;
    }
    // Tier 3: normalized match
    const nn = normDish(dishName);
    if (nn) {
      for (const cat of RECIPE_DB.cats) {
        const recipes = RECIPE_DB.recipes[cat.id] || [];
        if (recipes.some(r => r.n && (normDish(r.n) === nn || nn.includes(normDish(r.n)) || normDish(r.n).includes(nn)))) return cat.id;
      }
    }
  }
  const guessedSection = guessSectionForDish(dishName);
  const SECTION_TO_CAT = {
    'Indian Curries':'maincourse','Tandoor':'tandoor','Chinese':'chinese',
    'Chaat':'chaat_master','Sweets':'sweets','Continental':'continental','Beverages':'beverages',
    'APC':'apc',
  };
  return SECTION_TO_CAT[guessedSection] || 'maincourse';
}

function getCatForDish(dishName) {
  const catId = getCatIdForDish(dishName);
  return RECIPE_DB.cats.find(c => c.id === catId) || { id: catId || 'maincourse', name: catId || 'Other', icon: '🍽', color: '#61708C' };
}

// ─── LEGACY COMPAT ──────────────────────────────────────────────
// Thin wrappers — now return category names instead of kitchen section names.
function catIdToSection(catId) {
  const cat = RECIPE_DB.cats.find(c => c.id === catId);
  return cat ? cat.name : null;
}

function getSectionForDish(dishName) {
  const cat = getCatForDish(dishName);
  return cat.name;
}

// ─── FRUIT-COUNTER DISH DETECTION ────────────────────────────────
// "3+3 Fruits", "4 Indian Fruits", "5 Indian & 5 Imported Fruits" etc. aren't
// real recipes — they're a live counter where the SPECIFIC fruits vary per
// function (whatever's in season / available that day), so there's no fixed
// SOP recipe or inventory item to tag them to. Detected by NAME PATTERN
// (counts + "fruits") rather than any dish_categories tag, so these dishes
// route to Fruits Ops automatically — no manual tagging step required, and
// no risk of the tag drifting out of sync with the naming convention.
// Returns { indian, imported } counts (either may be 0) or null if this isn't
// a fruit-counter-style dish.
function parseFruitSpec(dishName) {
  if (!dishName) return null;
  const n = dishName.toLowerCase().trim();
  if (!/fruits?/.test(n)) return null;
  // "N Indian & M Imported Fruits" / "N Indian and M Imported Fruits"
  let m = n.match(/(\d+)\s*indian\b[^\d]*?(\d+)\s*imported\b/);
  if (m) return { indian: +m[1], imported: +m[2] };
  // "N+N Fruits" / "N+Nfruits" — order is Indian+Imported by convention
  m = n.match(/(\d+)\s*\+\s*(\d+)\s*fruits?/);
  if (m) return { indian: +m[1], imported: +m[2] };
  // Single-side dish: "N Indian Fruits" or "N Imported Fruits"
  m = n.match(/^(\d+)\s*indian\s*fruits?$/);
  if (m) return { indian: +m[1], imported: 0 };
  m = n.match(/^(\d+)\s*imported\s*fruits?$/);
  if (m) return { indian: 0, imported: +m[1] };
  return null;
}
function isFruitSelectionDish(dishName) {
  return !!parseFruitSpec(dishName);
}

// ─── INGREDIENT HELPERS (shared across KitchenHub, EventDayTab, StoreModule) ──
function interpolatePax(qtyArr, sizes, targetPax) {
  if (!qtyArr || !sizes || sizes.length === 0) return 0;
  if (sizes.length === 1) return (targetPax / sizes[0]) * (qtyArr[0] || 0);
  if (targetPax <= sizes[0]) return (targetPax / sizes[0]) * (qtyArr[0] || 0);
  if (targetPax >= sizes[sizes.length - 1]) {
    const last = sizes.length - 1;
    return (targetPax / sizes[last]) * (qtyArr[last] || 0);
  }
  for (let i = 0; i < sizes.length - 1; i++) {
    if (targetPax >= sizes[i] && targetPax <= sizes[i + 1]) {
      const ratio = (targetPax - sizes[i]) / (sizes[i + 1] - sizes[i]);
      return (qtyArr[i] || 0) + ratio * ((qtyArr[i + 1] || 0) - (qtyArr[i] || 0));
    }
  }
  return qtyArr[0] || 0;
}

// hi ↔ hindi (SQL rebuild uses `hi`, older UI writes `hindi`)
function readHi(it) { return it.hi ?? it.hindi ?? ""; }

// Scale by pax ratio from the recipe's base_pax anchor (default 300).
// Used as the default until yield-based planning is active.
function getIngrForDish(dishName, targetPax) {
  const rec = findRecipeForDish(dishName);
  const items = rec?.ingredients?.items;
  if (items?.length > 0) {
    // 9A — skip type='bg' rows here; 9B will do the recursive resolution
    const firstQtyRow = items.find(it => !it.isSection && it.type !== 'bg');
    // NEW schema (post-V48): scalar qty at base_pax=300
    if (firstQtyRow && (typeof firstQtyRow.qty === 'number' || firstQtyRow.qty === null)) {
      const basePax = rec.ingredients.base_pax || 300;
      const factor = (targetPax || basePax) / basePax;
      return items.filter(it => it.type !== 'bg').map(it => (
        // Section rows were being emitted as ordinary zero-qty ingredients, so
        // every consumer that filters on q > 0 silently dropped them. Flag them
        // the same way getIngrForYield does — a dish with five sub-preparations
        // then reads as five groups instead of one flat list with Water in it
        // five times. No rows are added or removed, only labelled.
        it.isSection
          ? { n: it.name, h: readHi(it), q: 0, u: '', _newFmt: true, _isSection: true }
          : {
              n: it.name,
              h: readHi(it),
              q: (it.qty || 0) * factor,
              u: it.unit || "kg",
              _newFmt: true,
              ...(it.type === 'inv' ? { _type: 'inv', ops_inventory_id: it.ops_inventory_id || null } : {})
            }
      ));
    }
    // LEGACY schema (pre-V48): qty[] array indexed by pax_sizes
    if (rec.ingredients.pax_sizes?.length > 0) {
      const sizes = rec.ingredients.pax_sizes;
      return items.map(it => {
        const qty = interpolatePax(it.qty, sizes, targetPax);
        return { n: it.name, h: readHi(it), q: qty, u: it.unit || "kg", _newFmt: true };
      });
    }
  }
  return RECIPE_INGREDIENTS[dishName] || null;
}

// Scale by target finished yield (kg). Requires base_yield.kg on the recipe.
// Returns null if yield not configured — caller should fall back to getIngrForDish.
function getIngrForYield(dishName, targetKg, sectionFactors) {
  const rec = findRecipeForDish(dishName);
  const items = rec?.ingredients?.items;
  if (!items?.length) return null;
  const baseKg = rec.ingredients.base_yield?.kg;
  // targetKg===0 is a real pin ("make none of this") — baseKg && targetKg
  // treated 0 as falsy and silently fell through to null (no ingredients),
  // which then sent callers back to pax-based scaling instead of zeroing out.
  const globalFactor = (baseKg && targetKg != null) ? targetKg / baseKg : null;
  if (globalFactor == null && !sectionFactors) return null;
  let currentSectionFactor = globalFactor;
  // 9A — skip type='bg' rows; 9B adds recursive resolution
  return items.filter(it => it.type !== 'bg').map(it => {
    if (it.isSection) {
      if (sectionFactors && sectionFactors[it.name] != null) currentSectionFactor = sectionFactors[it.name];
      else currentSectionFactor = globalFactor;
      return { n: it.name, h: readHi(it), q: 0, u: '', _newFmt: true, _yieldBased: true, _isSection: true };
    }
    const f = currentSectionFactor;
    return {
      n: it.name,
      h: readHi(it),
      q: f == null ? 0 : (it.qty || 0) * f,
      u: it.unit || "kg",
      _newFmt: true,
      _yieldBased: true,
      ...(it.type === 'inv' ? { _type: 'inv', ops_inventory_id: it.ops_inventory_id || null } : {})
    };
  });
}

// V71 (9C) — scan a dish's ingredients for type='bg' consumption rows,
// scale each by the dish's own pax/factor, return demand entries.
// Consumers: KitchenHub + EventDayTab bg injection loop.
function getBgDemandForDish(dishName, targetPax) {
  const rec = findRecipeForDish(dishName);
  const items = rec?.ingredients?.items;
  if (!items?.length) return [];
  const basePax = rec.ingredients.base_pax || 300;
  const factor = (targetPax || basePax) / basePax;
  const out = [];
  items.forEach(it => {
    if (it.type !== 'bg') return;
    const nm = (it.name || '').trim();
    if (!nm) return;
    out.push({ bgName: nm, qty: (it.qty || 0) * factor, unit: it.unit || 'kg' });
  });
  return out;
}

function getBgDemandForYield(dishName, targetKg, sectionFactors) {
  const rec = findRecipeForDish(dishName);
  const items = rec?.ingredients?.items;
  if (!items?.length) return [];
  const baseKg = rec.ingredients.base_yield?.kg;
  // targetKg===0 is a real pin ("make none of this") — see getIngrForYield.
  const globalFactor = (baseKg && targetKg != null) ? targetKg / baseKg : null;
  if (globalFactor == null && !sectionFactors) return [];
  let currentSectionFactor = globalFactor;
  const out = [];
  items.forEach(it => {
    if (it.isSection) {
      if (sectionFactors && sectionFactors[it.name] != null) currentSectionFactor = sectionFactors[it.name];
      else currentSectionFactor = globalFactor;
      return;
    }
    if (it.type !== 'bg') return;
    const nm = (it.name || '').trim();
    if (!nm) return;
    const f = currentSectionFactor;
    out.push({ bgName: nm, qty: f == null ? 0 : (it.qty || 0) * f, unit: it.unit || 'kg' });
  });
  return out;
}

function resolveDishHindi(dishName) {
  if (!dishName) return '';
  const key = typeof dishName === 'string' ? dishName : (dishName.name || dishName.n || '');
  if (!key) return '';
  if (DISH_HINDI_MAP[key]) return DISH_HINDI_MAP[key];
  const keyL = key.toLowerCase().trim();
  const mk = Object.keys(DISH_HINDI_MAP).find(k => k.toLowerCase().trim() === keyL);
  if (mk && DISH_HINDI_MAP[mk]) return DISH_HINDI_MAP[mk];
  try { const rec = findRecipeForDish(key); if (rec && rec.n_hi) return rec.n_hi; } catch (e) {}
  if (INGREDIENT_HINDI && INGREDIENT_HINDI[key]) return INGREDIENT_HINDI[key];
  if (INGREDIENT_HINDI && INGREDIENT_HINDI[keyL]) return INGREDIENT_HINDI[keyL];
  return '';
}

// V62: Resolve a dish to its Ops store-item mapping (returns null if unmapped).
// Case-insensitive key match, mirroring resolveDishHindi.
function resolveDishStore(dishName) {
  if (!dishName) return null;
  const key = typeof dishName === 'string' ? dishName : (dishName.name || dishName.n || '');
  if (!key) return null;
  if (DISH_STORE_MAP[key]) return DISH_STORE_MAP[key];
  const keyL = key.toLowerCase().trim();
  const mk = Object.keys(DISH_STORE_MAP).find(k => k.toLowerCase().trim() === keyL);
  if (mk && DISH_STORE_MAP[mk]) return DISH_STORE_MAP[mk];
  return null;
}

function dishLabel(dishName, lang) {
  const en = typeof dishName === 'string' ? dishName : (dishName && (dishName.name || dishName.n)) || '';
  if (lang !== 'hi') return en;
  const hi = resolveDishHindi(en);
  return hi || en;
}

// Joined view: master ⋈ dish_categories ⋈ recipes ⋈ dish_hindi_map
// Returns [{ dish_name, is_active, notes, image_url, catId, catName, hasRecipe, hindi }]
// Options: { includeInactive: false } — set true to include retired dishes
function getAllDishes(opts) {
  const options = opts || {};
  const includeInactive = !!options.includeInactive;
  const catIdToName = {};
  (RECIPE_DB.cats || []).forEach(c => { catIdToName[c.id] = c.name; });
  // hasRecipe used to be a STRICT, case/whitespace-sensitive exact match —
  // stricter than findRecipeForDish (the function actually used everywhere a
  // recipe's steps get displayed), which also accepts a case/whitespace-
  // insensitive match (its Tier 1) and a case/whitespace-insensitive
  // DISH_NAME_MAP lookup (its Tier 0, via lookupDishNameMap). A dish whose
  // dishes_master name differed from its recipes.dish_name by case/
  // whitespace ONLY had a perfectly findable recipe (steps displayed fine)
  // but hasRecipe said false — which isKitchenTrackedDish/syncAllKitchenMenuMirrors/
  // getEventItemsByDept all gate on, so the dish never reached events.menu
  // at all: invisible to Kitchen Hub (Prep Day, Event Day, kitchen_tracking),
  // and NOT even in Planning's "Unmapped" list (that list is itself built
  // FROM events.menu, so a dish that never got mirrored in can't appear
  // there either) — completely silent.
  //
  // Fixed by adding findRecipeForDish's Tier 0 (DISH_NAME_MAP, case/
  // whitespace-insensitive) and Tier 1 (exact name, case/whitespace-
  // insensitive) here too — built as lookup tables ONCE per call (not
  // per-dish — this function iterates potentially hundreds of dishes, and
  // RECIPE_DB/DISH_NAME_MAP are live-patched at module scope by
  // subscribeRecipeRealtime/hydrateRecipeData, so these must NOT be cached
  // across calls either). Tier 2 (substring) and Tier 3 (normalized) are
  // DELIBERATELY excluded here — findRecipeForDish's own comment warns Tier 2
  // "can false-match short names as substrings of unrelated recipes" (e.g.
  // "Tea" ⊂ "S-tea-med Chicken Dimsum"); that's an acceptable risk for
  // DISPLAYING a plausible-if-imperfect recipe's steps, but not for GATING
  // whether a dish enters Kitchen's live production pipeline at all — a
  // false positive here would sweep a dish with no real intended recipe
  // into Prep Day/Event Day under someone else's steps. Verified against a
  // production data simulation: Tier 0+1 flip exactly 26 real dishes
  // (all correct matches, e.g. "Kadai paneer" -> "Kadai Paneer"), Tier 2/3
  // would additionally match 115 dishes, many clearly wrong (e.g.
  // "Mineral Water 200ml" -> "Water", "Paneer jalebi" -> "Jalebi").
  const recipeNameSet = new Set();       // exact r.n (unchanged, existing behavior)
  const recipeNameLower = new Set();     // r.n.toLowerCase() — mirrors findRecipeForDish's Tier 1 exactly (recipe side NOT trimmed there either)
  const recipeNameLowerTrim = new Set(); // r.n.toLowerCase().trim() — mirrors Tier 0's mapMatch
  const recipeNameByLowerTrim = new Map(); // normalized -> the recipe's own real-cased name, so mappedTo can show that instead of DISH_NAME_MAP's literal (often differently-cased) value
  (RECIPE_DB.cats || []).forEach(c => {
    (RECIPE_DB.recipes[c.id] || []).forEach(r => {
      if (r && r.n) recipeNameSet.add(r.n);
      if (r && typeof r.n === 'string' && r.n) {
        recipeNameLower.add(r.n.toLowerCase());
        const lt = r.n.toLowerCase().trim();
        recipeNameLowerTrim.add(lt);
        if (!recipeNameByLowerTrim.has(lt)) recipeNameByLowerTrim.set(lt, r.n);
      }
    });
  });
  // Case/whitespace-insensitive DISH_NAME_MAP index (first matching key
  // wins) — same result as lookupDishNameMap's own Object.keys(...).find(...),
  // just precomputed once instead of re-scanned per dish.
  const nameMapCI = new Map();
  Object.keys(DISH_NAME_MAP).forEach(k => { const lk = k.toLowerCase().trim(); if (!nameMapCI.has(lk)) nameMapCI.set(lk, DISH_NAME_MAP[k]); });
  const out = [];
  Object.keys(DISH_MASTER).forEach(name => {
    const row = DISH_MASTER[name] || {};
    if (!includeInactive && row.is_active === false) return;
    const catId = DISH_CAT_MAP[name] || null;
    const lname = name.toLowerCase().trim();
    // hasRecipe: direct name match OR resolvable via DISH_NAME_MAP (excluding __none__ sentinel)
    const mapped = DISH_NAME_MAP[name]; // exact key only — unchanged, still drives explicitNone below
    const mappedCI = mapped || nameMapCI.get(lname); // === lookupDishNameMap(name)
    const noSop = mappedCI === '__none__'; // authoritative opt-out, same as findRecipeForDish's early return — blocks the new Tier 0/1 matches below, same as it already blocks findRecipeForDish's own fuzzy tiers
    const mappedResolves = !!mappedCI && !noSop && recipeNameLowerTrim.has(String(mappedCI).toLowerCase().trim());
    const ciNameMatch = !noSop && recipeNameLower.has(lname);
    out.push({
      dish_name:       name,
      is_active:       row.is_active !== false,
      notes:           row.notes || '',
      image_url:       row.image_url || '',
      catId,
      catName:         catId ? (catIdToName[catId] || catId) : null,
      // recipeNameSet.has(name) is deliberately left unguarded by `noSop`,
      // same as before this fix — a couple of real dishes have BOTH an
      // exact-name recipe AND an explicit __none__ map entry; changing that
      // would pull them out of Kitchen, a separate, out-of-scope behavior
      // change (logged in MEMORY.md, not fixed here).
      hasRecipe:       recipeNameSet.has(name) || mappedResolves || ciNameMatch,
      // Shows the recipe's own real-cased name (e.g. "Paneer Tikka") rather
      // than DISH_NAME_MAP's literal stored value (which can be differently
      // cased, e.g. "paneer tikka") — purely a display nicety for Dish
      // Library's mapping text, no functional effect.
      mappedTo:        mappedResolves ? (recipeNameByLowerTrim.get(String(mappedCI).toLowerCase().trim()) || mappedCI) : null,
      explicitNone:    mapped === '__none__',
      hindi:           DISH_HINDI_MAP[name] || '',
      // section_id (a deterministic tie-break, NOT a stored primary -- see
      // dishSections.js) and section_ids (the real, possibly-multi-valued
      // set) both come straight off the DISH_MASTER entry, which already
      // has them baked in by buildDishMasterMap/the realtime handlers above.
      section_id:      row.section_id || null,
      section_ids:     row.section_ids || [],
      sort_in_section: (row.sort_in_section == null ? null : row.sort_in_section),
      section_sort:    row.section_sort || {},
      diet:            row.diet || null,
      no_auto_select:  !!row.no_auto_select,
      alt_group:       row.alt_group || null
    });
  });
  return out.sort((a, b) => a.dish_name.localeCompare(b.dish_name));
}

function hasIngredients(dishName) {
  const rec = findRecipeForDish(dishName);
  if (rec?.ingredients?.items?.length > 0) return true;
  return !!RECIPE_INGREDIENTS[dishName];
}

// Returns package names that currently include this dish (sorted A→Z).
// Reads live MENU_PACKAGES — mutated in place by MenuPackagesView on save.
function packagesContainingDish(dishName) {
  if (!dishName) return [];
  const out = [];
  Object.keys(MENU_PACKAGES).forEach(pkg => {
    const list = MENU_PACKAGES[pkg] || [];
    if (list.indexOf(dishName) !== -1) out.push(pkg);
  });
  return out.sort();
}

// V63 ────────────────────────────────────────────────────────────
// Return structured sections for a package. Preference order:
//   1. Explicit sections hydrated from menu_packages.sections column
//   2. Derived on the fly from flat MENU_PACKAGES[pkg] using getSectionForDish
// Always returns a NEW array of NEW objects (safe for caller to mutate).
// Shape: [{ id, name, sop_category, dishes: [dishName, ...] }, ...]
function getSectionsForPackage(pkgName) {
  if (!pkgName) return [];
  const explicit = MENU_PACKAGE_SECTIONS[pkgName];
  if (Array.isArray(explicit) && explicit.length > 0) {
    return explicit.map(s => ({
      id: s.id || ('sec_' + Math.random().toString(36).slice(2, 8)),
      name: s.name || '',
      sop_category: s.sop_category || s.name || '',
      sales_dept: s.sales_dept || 'kit',
      dishes: Array.isArray(s.dishes) ? s.dishes.slice() : [],
      catalogue_section_id: s.catalogue_section_id || null,
      // V85 — one level of subsections (e.g. Main Course > Hyderabadi Cuisine).
      // V94 — a subsection can now also carry its own sales_dept/
      // catalogue_section_id, same as a top-level section — e.g. "Aerated
      // Drinks" under "Beverages" routing to the bev tab and pooling a
      // Dish Library catalogue section, independently of its parent.
      // sales_dept defaults to null (not 'kit' like a section) so an
      // unmapped subsection still falls back to its PARENT's sales_dept at
      // read time (see effectiveDeptForDish's dishNameToPkgDept build) —
      // 'kit' here would silently override an inherited non-kit parent dept.
      subsections: Array.isArray(s.subsections) ? s.subsections.map(sub => ({
        id: sub.id || ('sub_' + Math.random().toString(36).slice(2, 8)),
        name: sub.name || '',
        dishes: Array.isArray(sub.dishes) ? sub.dishes.slice() : [],
        sales_dept: sub.sales_dept || null,
        catalogue_section_id: sub.catalogue_section_id || null,
      })) : []
    }));
  }
  // Derive from flat dishes[]
  const flat = MENU_PACKAGES[pkgName] || [];
  const bySec = {};
  const order = [];
  flat.forEach(d => {
    const sec = getSectionForDish(d) || 'Other';
    if (!bySec[sec]) { bySec[sec] = []; order.push(sec); }
    bySec[sec].push(d);
  });
  return order.map((sec, i) => ({
    id: 'sec_' + i + '_' + sec.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    name: sec,
    sop_category: sec,
    dishes: bySec[sec]
  }));
}

// Flatten sections → dedup'd flat dish name array, preserving section+intra-section order.
// Used before every menu_packages save to keep the legacy dishes[] column in sync.
function flattenSectionsToDishes(sections) {
  const out = [];
  const seen = {};
  function addAll(list) {
    (list || []).forEach(d => {
      if (!d || seen[d]) return;
      seen[d] = true;
      out.push(d);
    });
  }
  (sections || []).forEach(s => {
    addAll(s.dishes);
    (s.subsections || []).forEach(sub => addAll(sub.dishes));
  });
  return out;
}

// Mutate both in-memory maps in place after a successful save. Matches the
// existing pattern (MENU_PACKAGES[pkg] = filtered) in MenuPackagesView.
// Caller is responsible for the actual supabase.update() call.
function setPackageSections(pkgName, sections, flatDishes) {
  if (!pkgName) return;
  MENU_PACKAGE_SECTIONS[pkgName] = sections || [];
  if (Array.isArray(flatDishes)) MENU_PACKAGES[pkgName] = flatDishes;
}

// V87 — shared "add a brand-new dish to the library" flow, used by every
// custom-dish-add entry point (Build Menu's MenuEditor, the Proposal Menu
// Builder, the Booked Functions menu editor) so a new dish always gets the
// same things: a dishes_master row (with its real catalogue section_id, if
// the caller has already resolved one via resolveOverrideToCatalogueSectionId
// — src/lib/catalogueSection.js — NEVER a raw, unresolved placement id), a
// category tag, and an empty SOP recipe stub to fill in later. Takes the
// caller's own supabase client (this module stays network-free otherwise).
// Never throws — upsert conflicts (23505) are expected/harmless — but DOES
// now return a {masterError, categoryError, recipeError, sectionIdWritten}
// status object instead of silently warning-and-moving-on, so a caller can
// actually tell the user something didn't fully save (a dish with no recipe
// row never reaches Kitchen later, and that used to be invisible).
async function createCustomDishInLibrary(supabase, name, catId, catalogueSectionId) {
  var result = { masterError: null, categoryError: null, recipeError: null, sectionIdWritten: null };
  // Only ever set section_id on a dish that's genuinely new (never seen in
  // DISH_MASTER yet) — this never overwrites an existing dish's section,
  // which stays the Dish Library Sections editor's job.
  var isNewLocally = !DISH_MASTER[name];
  var row = { dish_name: name, is_active: true };
  if (catalogueSectionId && isNewLocally) row.section_id = catalogueSectionId;
  var res = await supabase.from('dishes_master').upsert(row, { onConflict: 'dish_name', ignoreDuplicates: true });
  // dishes_master.section_id has a real FK to dish_catalogue_sections(id) —
  // a section deleted since the screen loaded (or any id that slipped past
  // the caller's own resolution) makes the WHOLE upsert fail, which would
  // otherwise leave this brand-new dish with no dishes_master row at all.
  // Retry once without section_id so the dish still gets created — same
  // outcome as if no section had been picked, not a lost dish.
  if (res.error && row.section_id && (res.error.code === '23503' || res.error.code === '22P02')) {
    console.warn('dishes_master section_id rejected, retrying without it:', res.error);
    delete row.section_id;
    res = await supabase.from('dishes_master').upsert(row, { onConflict: 'dish_name', ignoreDuplicates: true });
  }
  if (res.error && res.error.code !== '23505') { console.warn('dishes_master upsert warning:', res.error); result.masterError = res.error; }
  // Only claim the section was actually written when the upsert itself
  // didn't error — `row.section_id` being set just means we TRIED to write
  // it; a non-FK failure (RLS, network, ...) left it unsaved, and claiming
  // otherwise here would both mis-set `result.sectionIdWritten` and patch
  // the in-memory DISH_MASTER cache below with a section that was never
  // actually persisted.
  if (!res.error && row.section_id) result.sectionIdWritten = row.section_id;
  // Also record this as a real dish_section_links membership — that join
  // table, not dishes_master.section_id, is the source of truth every OTHER
  // reader (including this same file's own getAllDishes-equivalent builder
  // above) now derives section_id/section_ids from. No FK on this table
  // (same no-explicit-FK convention as the rest of this project's schema),
  // so a stale id just leaves a harmless orphaned row rather than failing
  // the whole dish creation — unlike the dishes_master.section_id write
  // above, this never needs its own retry-without-section_id fallback.
  if (result.sectionIdWritten) {
    var linkRes = await supabase.from('dish_section_links').insert({ dish_name: name, section_id: result.sectionIdWritten, sort_order: 0 });
    if (linkRes.error && linkRes.error.code !== '23505') console.warn('dish_section_links insert warning:', linkRes.error);
  }
  upsertDishMaster(name, result.sectionIdWritten
    ? { is_active: true, section_id: result.sectionIdWritten, section_ids: [result.sectionIdWritten] }
    : { is_active: true });
  // catId is optional — a dish added with none picked stays genuinely
  // uncategorized (no recipe stub, no silent catch-all bucket). It then shows
  // up in Kitchen Hub Planning's "Unmapped" list, which is the whole point:
  // the kitchen team needs to see "this dish has no SOP recipe" plainly, not
  // have it quietly folded into a normal-looking category tile where it's
  // easy to miss.
  if (!catId) return result;
  var catRes = await supabase.from('dish_categories').upsert({ dish_name: name, category_id: catId }, { onConflict: 'dish_name' });
  if (catRes.error) { console.warn('dish_categories upsert warning:', catRes.error); result.categoryError = catRes.error; }
  upsertDishCat(name, catId);
  var already = (RECIPE_DB.recipes[catId] || []).some(function(r) { return r.n === name; });
  if (!already) {
    var recRes = await supabase.from('recipes').insert({ dish_name: name, category_id: catId, sub: '', steps: [] });
    if (recRes.error && recRes.error.code !== '23505') { console.warn('recipes insert warning:', recRes.error); result.recipeError = recRes.error; }
    else {
      if (!RECIPE_DB.recipes[catId]) RECIPE_DB.recipes[catId] = [];
      RECIPE_DB.recipes[catId].push({ n: name, sub: '', steps: [] });
      var catObj = (RECIPE_DB.cats || []).find(function(c) { return c.id === catId; });
      if (catObj) catObj.count = (RECIPE_DB.recipes[catId] || []).length;
    }
  }
  return result;
}

export { guessSectionForDish, getSectionForDish, getCatIdForDish, getExplicitCatIdForDish, getCatForDish, catIdToSection, parseFruitSpec, isFruitSelectionDish, GENERIC_STEPS, RECIPE_INGREDIENTS, RECIPE_DB, DISH_NAME_MAP, DISH_HINDI_MAP, findRecipeForDish, findExplicitRecipeForDish, isDishNoSopMarked, getStepsForDish, fmtT, BEV_RE, getFullSteps, getDishImageUrl, hydrateRecipeData, subscribeRecipeRealtime, subscribeDishMetaRealtime, onDishDataChange, normDish, getIngrForDish, getIngrForYield, getBgDemandForDish, getBgDemandForYield, interpolatePax, hasIngredients, dishLabel, resolveDishHindi, setDishHindiMap, upsertDishHindi, upsertDishCat, DISH_MASTER, setDishMaster, upsertDishMaster, resolveDishDiet, deactivateDish, getAllDishes, packagesContainingDish, DISH_STORE_MAP, setDishStoreMap, upsertDishStoreMap, resolveDishStore, getSectionsForPackage, flattenSectionsToDishes, setPackageSections, createCustomDishInLibrary };
