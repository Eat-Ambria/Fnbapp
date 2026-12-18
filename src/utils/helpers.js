// Ambria FnB — Utility functions & date helpers
// Extracted from App.jsx

function localDateStr(d){const y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,"0"),dd=String(d.getDate()).padStart(2,"0");return `${y}-${m}-${dd}`;}
const TODAY = localDateStr(new Date());
const TODAY_LABEL = new Date().toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Kolkata"});
const CUR_YEAR = new Date().getFullYear();
function relDate(daysFromToday){
  const d=new Date(); d.setDate(d.getDate()+daysFromToday);
  return localDateStr(d);
}
const TOMORROW = relDate(1);
const DAY_AFTER = relDate(2);

const LIVE_EVENTS_INIT = [];

function safeArr(v) { return Array.isArray(v) ? v : []; }
function safeObj(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
function safeStr(v) { return typeof v === "string" ? v : String(v || ""); }
function safeNum(v, fallback=0) { const n = Number(v); return isNaN(n) ? fallback : n; }
function safePct(num, den) { return den > 0 ? Math.round((num / den) * 100) : 0; }
function safeDivide(a, b, fallback=0) { return b !== 0 ? a / b : fallback; }
function safeJSON(str, fallback=null) { try { return JSON.parse(str); } catch(e) { return fallback; } }
function safeStorage(key, fallback=null) { return fallback; }
function safeStorageSet(key, val) { /* no-op in artifact */ }

function calcDispatch(time){
  if(!time) return "TBD";
  const parts=time.split(":");const h=parseInt(parts[0])||0;const m=parseInt(parts[1])||0;
  const dH=h-2;
  return `${String(dH<0?dH+24:dH).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
}


function fmtStamp(ts) {
  // Always format in IST explicitly — a device's own system timezone can be
  // misconfigured (seen on a kitchen tablet showing times ~12.5h off from
  // IST), and without an explicit timeZone, toLocaleString falls back to
  // whatever timezone the device THINKS it's in instead of actual IST.
  var d = ts ? new Date(ts) : new Date();
  return d.toLocaleDateString("en-IN",{day:"2-digit",month:"short",timeZone:"Asia/Kolkata"}) + ' ' +
         d.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"});
}

// Client-side JPEG compression via canvas. maxDim caps largest side; quality 0-1.
function compressImage(file, maxDim, quality) {
  return new Promise(function(resolve) {
    var img = new Image();
    img.onload = function() {
      var w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        var ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      canvas.toBlob(function(blob) { resolve(blob); }, 'image/jpeg', quality);
    };
    img.onerror = function() { resolve(null); };
    img.src = URL.createObjectURL(file);
  });
}

// Upload staff profile photo to Supabase Storage. Returns public URL or null on error.
async function uploadStaffPhoto(supabase, staffId, file) {
  if (!supabase || !file || !staffId) return null;
  try {
    var blob = await compressImage(file, 400, 0.8);
    if (!blob) return null;
    var path = String(staffId) + '.jpg';
    var { error: upErr } = await supabase.storage
      .from('staff-photos')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (upErr) { console.error('staff photo upload:', upErr); return null; }
    var { data } = supabase.storage.from('staff-photos').getPublicUrl(path);
    return data && data.publicUrl ? data.publicUrl + '?v=' + Date.now() : null;
  } catch (e) {
    console.error('staff photo upload:', e);
    return null;
  }
}

// Recipe photo upload. Same shape as uploadStaffPhoto - compress first, upsert
// under a deterministic path, return a cache-busted public URL - so there is
// one way photos get into storage in this app rather than two.
// `key` must be filesystem-safe: a dish name goes through slugRecipeKey first.
async function uploadRecipePhoto(supabase, key, file) {
  if (!supabase || !file || !key) return null;
  try {
    var blob = await compressImage(file, 600, 0.82);
    if (!blob) return null;
    var path = String(key) + ".jpg";
    var { error: upErr } = await supabase.storage
      .from("recipe-photos")
      .upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (upErr) { console.error("recipe photo upload:", upErr); return null; }
    var { data } = supabase.storage.from("recipe-photos").getPublicUrl(path);
    return data && data.publicUrl ? data.publicUrl + "?v=" + Date.now() : null;
  } catch (e) {
    console.error("recipe photo upload:", e);
    return null;
  }
}

// Menu artwork: the photograph that fills half the page on a section's sheet in
// the client menu, and the one on a dish. Same shape as the two helpers above —
// compress, upsert under a deterministic path, hand back a cache-busted public
// URL — so there stays one way photos reach storage in this app.
//
// `kind` is 'sections' or 'dishes' and becomes the path prefix, which is what
// lets both live in one bucket. 1100px, not the 400/600 used above: this one is
// printed across half of an A4 sheet, where 600px is visibly soft.
async function uploadMenuPhoto(supabase, kind, key, file) {
  if (!supabase || !file || !key) return null;
  try {
    var blob = await compressImage(file, 1100, 0.84);
    if (!blob) return null;
    var path = String(kind) + "/" + String(key) + ".jpg";
    var { error: upErr } = await supabase.storage
      .from("menu-photos")
      .upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (upErr) { console.error("menu photo upload:", upErr); throw upErr; }
    var { data } = supabase.storage.from("menu-photos").getPublicUrl(path);
    return data && data.publicUrl ? data.publicUrl + "?v=" + Date.now() : null;
  } catch (e) {
    console.error("menu photo upload:", e);
    // Rethrown, unlike the two helpers above: the caller shows the reason in a
    // toast, and "returned null" cannot say whether the bucket is missing or
    // the file was rejected.
    throw e;
  }
}

// Function Plan layout-information photo (floor plan / mandap sketch / decor
// reference attached to an event's FP). One photo per event, same
// compress-and-upsert shape as uploadMenuPhoto above, including the rethrow —
// the FP form shows the real reason (e.g. a missing bucket) rather than a
// generic "upload failed".
async function uploadFPLayoutPhoto(supabase, eventId, file) {
  if (!supabase || !file || !eventId) return null;
  try {
    var blob = await compressImage(file, 1400, 0.85);
    if (!blob) return null;
    var path = String(eventId) + ".jpg";
    var { error: upErr } = await supabase.storage
      .from("fp-layout-photos")
      .upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (upErr) { console.error("FP layout photo upload:", upErr); throw upErr; }
    var { data } = supabase.storage.from("fp-layout-photos").getPublicUrl(path);
    return data && data.publicUrl ? data.publicUrl + "?v=" + Date.now() : null;
  } catch (e) {
    console.error("FP layout photo upload:", e);
    throw e;
  }
}

// A dish name is not a safe storage path: it can carry spaces, slashes and
// Devanagari. Lower-cased alphanumerics joined by dashes keeps the path stable
// for the same dish so a re-upload overwrites rather than piling up files.
function slugRecipeKey(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "recipe";
}

// ── Roman → Devanagari transliteration for Indian names ──
// Uses ITRANS scheme, best fit for common English spellings ("Gopal" → गोपाल).
let _sanscript = null;
(async function _loadSanscript(){
  try {
    const mod = await import('@indic-transliteration/sanscript');
    _sanscript = mod.default || mod;
  } catch(e) {
    console.warn('Sanscript load failed:', e);
  }
})();

// Recipe display name — returns Hindi if lang=hi and available, else English.
function recipeNameOf(r, lang){
  if (!r) return '';
  if (lang === 'hi' && r.n_hi) return r.n_hi;
  return r.n || '';
}

// V71 — auto-detect a menu package's diet from its name
// "Bliss Non-Veg" → 'nonveg', "Bliss Veg" → 'veg', "Deluxe Feast" → null
// The separator between "non" and "veg" is `*`, not `?` — a name like
// "Sapphire Non – Veg" (space, en-dash, space) has THREE separator
// characters, not the single hyphen/space the old `?` only tolerated, so
// the non-veg match silently failed and fell through to the plain /veg/
// check below, tagging a real non-veg package as veg. Reported against a
// real event ("Sakshi", package "Sapphire Non – Veg").
function detectPackageDiet(name){
  const s = (name || "").toLowerCase();
  if (/non[\s\-–—]*veg/.test(s)) return 'nonveg';
  if (/\bveg\b/.test(s)) return 'veg';
  return null;
}

// Sanscript's itrans->devanagari transliteration also converts plain ASCII
// digits into Devanagari numerals (e.g. "10" -> "१०"), which is wrong for
// dish names like "10 Indian & 10 Imported Fruits" — menu/count numbers
// should stay as English digits in the Hindi name. Map any Devanagari digit
// in the transliterated output back to its ASCII equivalent.
const _DEVANAGARI_DIGITS = '०१२३४५६७८९';
function transliterateName(txt){
  if (!txt || typeof txt !== 'string' || !_sanscript) return '';
  try {
    return txt.trim().split(/\s+/).map(function(w){
      return _sanscript.t(w.toLowerCase(), 'itrans', 'devanagari');
    }).join(' ').replace(/[०-९]/g, function(d){ return String(_DEVANAGARI_DIGITS.indexOf(d)); });
  } catch(e) { return ''; }
}

// V72 — normalize a {q, u} quantity for display. Case-insensitive on units.
// Weight family (g/kg/kilo/gram/…): downgrades <1kg → g, upgrades ≥1000g → kg.
// Volume family (ml/l/ltr/litre/…): downgrades <1L → ml, upgrades ≥1000ml → L.
// Never renders "0 <unit>" for a positive value — floors to "<1 g" / "<1 ml".
function fmtQty(input, maybeU) {
  const raw = Number(input && typeof input === 'object' ? input.q : input);
  const unitIn = String((input && typeof input === 'object' ? input.u : maybeU) || '').toLowerCase().trim();
  if (!isFinite(raw)) return "";
  const isG   = /^(g|gm|gms|gram|grams)$/.test(unitIn);
  const isKg  = /^(kg|kgs|kilo|kilos|kilogram|kilograms)$/.test(unitIn);
  const isMl  = /^(ml|mls|millilitre|milliliter|millilitres|milliliters)$/.test(unitIn);
  const isL   = /^(l|lt|ltr|litre|liter|litres|liters)$/.test(unitIn);
  const isPcs = /^(pcs|pc|nos|no|piece|pieces|count)$/.test(unitIn);
  if (isG || isKg) {
    const grams = isKg ? raw * 1000 : raw;
    if (grams === 0) return "0 g";
    if (grams < 0) return Math.round(grams) + " g";
    if (grams >= 1000) { const kg = grams / 1000; return (kg >= 10 ? Math.round(kg) : kg.toFixed(1).replace(/\.0$/, "")) + " kg"; }
    if (grams < 1) return "<1 g";
    return Math.round(grams) + " g";
  }
  if (isMl || isL) {
    const ml = isL ? raw * 1000 : raw;
    if (ml === 0) return "0 ml";
    if (ml < 0) return Math.round(ml) + " ml";
    if (ml >= 1000) { const L = ml / 1000; return (L >= 10 ? Math.round(L) : L.toFixed(1).replace(/\.0$/, "")) + " L"; }
    if (ml < 1) return "<1 ml";
    return Math.round(ml) + " ml";
  }
  if (isPcs) return Math.ceil(raw) + " pcs";
  return Math.round(raw) + " " + unitIn;
}

// Same weight/volume synonym sets as fmtQty above, exposed standalone so
// anything merging ingredients across dishes (kg<->gm, L<->ml) can bucket by
// the real unit FAMILY instead of the raw unit string. Recipe data is
// hand-entered and the same unit shows up as "ml"/"ML"/"gm"/"GMS"/"gms" across
// different dishes — a bucket key built from the raw string (or an exact-case
// lookup table) treats each spelling as a different ingredient, so "Milk"
// used by three shakes silently becomes three separate rows instead of one
// merged total. Always normalize through these two before bucketing.
const _WEIGHT_RE = /^(g|gm|gms|gram|grams|kg|kgs|kilo|kilos|kilogram|kilograms)$/;
const _KG_RE     = /^(kg|kgs|kilo|kilos|kilogram|kilograms)$/;
const _VOLUME_RE = /^(ml|mls|millilitre|milliliter|millilitres|milliliters|l|lt|ltr|litre|liter|litres|liters)$/;
const _L_RE      = /^(l|lt|ltr|litre|liter|litres|liters)$/;
function unitFamily(u) {
  const s = String(u || '').toLowerCase().trim();
  if (_WEIGHT_RE.test(s)) return 'w';
  if (_VOLUME_RE.test(s)) return 'v';
  return s;
}
function unitToBase(q, u) {
  const s = String(u || '').toLowerCase().trim();
  const n = Number(q) || 0;
  if (_KG_RE.test(s)) return n * 1000;
  if (_L_RE.test(s)) return n * 1000;
  return n;
}

// V74 — Heuristic ingredient → category classifier for the Collect from store view.
// First-hit-wins: order matters. Collapsed to these 4 buckets (Vegetable &
// Fruit / Dairy / Butchery / Grocery) to match the OPs app's own inventory
// categories — everything that isn't produce, dairy or meat/seafood (grains,
// spices, oils, sauces, liquids, packaged goods...) is Grocery, so there's no
// separate 'Other' bucket left to fall into.
const INGR_CAT_RULES = [
  { cat: 'Butchery',          re: /\b(chicken|mutton|lamb|goat|fish|prawn|shrimp|crab|beef|pork|ham|bacon|sausage|kheema|keema|mince)\b/ },
  { cat: 'Dairy',             re: /\b(paneer|cream|butter|ghee|curd|dahi|yogurt|yoghurt|cheese|khoya|mawa|malai|egg|eggs|milk)\b/ },
  { cat: 'Vegetable & Fruit', re: /\b(onion|garlic|ginger|tomato|potato|carrot|cabbage|cauliflower|beetroot|beet|radish|mooli|capsicum|corn|beans|peas|matar|palak|spinach|okra|bhindi|lettuce|celery|coriander|dhaniya|mint|pudina|lemon|lime|cucumber|kheera|pumpkin|kaddu|brinjal|baingan|drumstick|leek|shallot|scallion|leaf|leaves|mushroom|kale|broccoli|asparagus|zucchini|banana|apple|fruit|vegetable|veg|avacado|avocado|basil|dill)\b/ },
];
function categorizeIngredient(name) {
  const s = (name || '').toLowerCase();
  for (var i = 0; i < INGR_CAT_RULES.length; i++) if (INGR_CAT_RULES[i].re.test(s)) return INGR_CAT_RULES[i].cat;
  return 'Grocery';
}
// Display order (matches the OPs app's inventory categories)
const INGR_CATEGORY_ORDER = ['Vegetable & Fruit', 'Dairy', 'Butchery', 'Grocery'];

// ingredient_item_map.ingredient_name often carries the Hindi name appended
// (e.g. "Chaat Masala चाट मसाला"), while a recipe's own ingredient name is
// English-only ("Chaat Masala") — an exact-string match between the two
// would miss almost every row. Strip Devanagari (U+0900–U+097F) and
// collapse whitespace/case before comparing either side.
function normIngName(s) {
  return (s || '').replace(/[ऀ-ॿ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// categorizeIngredient() is a pure heuristic (regex over the name) with no
// way to be corrected — an ingredient it misreads as "Other" stays "Other"
// forever. ingrCatOverrides is a { normIngName(name): category } map,
// hydrated from ingredient_item_map.category_override (see KitchenHub's
// Ordering Sheet and Store's Ingredient Map, both of which let someone set
// it); this wraps categorizeIngredient to check that override first.
function categorizeIngredientWithOverride(name, overrides) {
  const ov = overrides && overrides[normIngName(name)];
  if (ov && INGR_CATEGORY_ORDER.indexOf(ov) >= 0) return ov;
  return categorizeIngredient(name);
}

// ── Dish-tracking merge ────────────────────────────────────────────────────
// Step state lives in nested maps keyed by step: manual, manualAt, starts,
// doneElapsed, stepTm. Every "Done" handler builds its update by spreading the
// copy of that map it captured at render time:
//
//     setDs(..., { manual: { ...d2d.manual, [stepKey]: true } })
//
// A plain shallow merge then REPLACES the live map with that snapshot. Tap two
// steps in quick succession — or tap one while a Supabase sync re-render is in
// flight — and the second handler is still holding the pre-first-tap snapshot,
// so the first tap is erased. That is the "I press Done and it undoes itself"
// bug: nothing undid it, the write was overwritten by a stale copy.
//
// Merging these maps one level deep makes a stale snapshot harmless: the keys
// it does not know about survive, and the key it does carry still wins (so an
// explicit false from Undo still applies).
// items_done belongs here too: the collect-from-store list is the same shape
// (a map keyed by item) written the same way, and it had the same bug — tick an
// ingredient, and a slightly older snapshot from the next write or from a
// realtime echo put the tick straight back.
const DISH_STEP_MAPS = ['manual', 'manualAt', 'starts', 'doneElapsed', 'stepTm', 'items_done'];

function mergeDishState(prev, upd) {
  // Not every tracked value is a dish-state object. The same store also holds
  // booleans and strings (__dispatch_ready, __dispatch_time); spreading those
  // silently turns them into {}, so hand them straight back instead.
  const isPlain = v => v && typeof v === 'object' && !Array.isArray(v);
  if (!isPlain(upd)) return upd;
  const base = isPlain(prev) ? prev : {};
  const next = { ...base, ...upd };
  for (var i = 0; i < DISH_STEP_MAPS.length; i++) {
    var k = DISH_STEP_MAPS[i];
    var incoming = upd ? upd[k] : undefined;
    if (incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
      var existing = base[k] && typeof base[k] === 'object' ? base[k] : {};
      next[k] = { ...existing, ...incoming };
    }
  }
  return next;
}

// Builds the smallest patch that turns `prev` into `next`, for sending to
// kt_set_paths (the server-side per-path kitchen_tracking writer, see
// App.jsx's sync effect). This used to not exist at all: the sync effect
// sent the WHOLE next value on every write, which meant a tap on step 3
// re-asserted this tablet's entire local manual/starts maps — including a
// stale `false` left over from an earlier undo of step 2 — with a brand-new
// timestamp, silently reverting a genuine redo another tablet had made to
// step 2 in between. Only sending what actually changed removes the
// possibility of re-asserting a value this action never meant to touch.
// A non-object `next` (the __dispatch_ready/__dispatch_time meta rows,
// which hold a plain boolean/string, not a dish-state object) can't be
// diffed key-by-key — it's wrapped as a __whole replacement instead, which
// kt_set_paths recognizes and applies as a straight value swap.
function diffDishState(prev, next) {
  const isPlain = v => v && typeof v === 'object' && !Array.isArray(v);
  if (!isPlain(next)) return { __whole: next };
  const base = isPlain(prev) ? prev : {};
  const patch = {};
  Object.keys(next).forEach(function (k) {
    const nv = next[k];
    if (DISH_STEP_MAPS.indexOf(k) >= 0 && isPlain(nv)) {
      const bv = isPlain(base[k]) ? base[k] : {};
      const subPatch = {};
      let changed = false;
      Object.keys(nv).forEach(function (sk) {
        if (JSON.stringify(nv[sk]) !== JSON.stringify(bv[sk])) { subPatch[sk] = nv[sk]; changed = true; }
      });
      if (changed) patch[k] = subPatch;
    } else if (JSON.stringify(nv) !== JSON.stringify(base[k])) {
      patch[k] = nv;
    }
  });
  return patch;
}

// Is step `si` of a dish done, given its kitchen_tracking state `d`? Checks
// three manual-key shapes (`manual[si]`, the legacy `manual['step_'+si]`,
// and `manual[String(si)]` — different app versions have written each one,
// see EventDayTab.jsx's own original comment on this), falls back to
// mesaDone for the first two (D-1 prep) steps, and — when `stepObj` is
// passed and carries its own `.subs` — requires every substep done instead
// of the step's own (never-written) key. Moved here from EventDayTab.jsx so
// DeptView.jsx's own per-dish progress readers can share this exact
// definition instead of reinventing a simpler, substep/legacy-shape-blind
// version that would silently under-count a dish's real progress.
function stepDone(d, si, stepObj) {
  if (stepObj && Array.isArray(stepObj.subs) && stepObj.subs.length > 0) {
    return stepObj.subs.every((_, sbi) => !!(d.manual && d.manual['step_' + si + '_sub_' + sbi]));
  }
  if (d.manual?.[si] || d.manual?.['step_' + si] || d.manual?.[String(si)]) return true;
  if (d.mesaDone && si <= 1) return true;
  return false;
}

// Lists the exact dotted "key_ts path" string(s) a diffDishState patch
// touches — e.g. {manual:{s1:true}} -> ["manual.s1"], {__whole:false} ->
// ["__whole"]. Mirrors exactly how kt_set_paths (the matching server-side
// RPC) iterates p_patch, so App.jsx's sync effect can reconcile ONLY the
// paths a given RPC call actually sent, instead of overwriting a dish's
// whole local state with the server's full current value and losing a
// sibling path edited locally while that call was in flight.
function ktPatchPaths(patch) {
  if (patch.__whole !== undefined) return ['__whole'];
  const paths = [];
  Object.keys(patch).forEach(function (k) {
    const v = patch[k];
    if (DISH_STEP_MAPS.indexOf(k) >= 0 && v && typeof v === 'object' && !Array.isArray(v)) {
      Object.keys(v).forEach(function (sk) { paths.push(k + '.' + sk); });
    } else {
      paths.push(k);
    }
  });
  return paths;
}

// Turns offlineQueue.js's replayQueue() result ({ results, pending }) into
// the kt_set_paths reconciliation jobs App.jsx should run after a replay. A
// replayed tick's own server response must go through the SAME
// reconciliation a live write does (App.jsx's ktReconcileOwnWrite), or a
// path the server rejected in favor of a newer write stays on this
// tablet's stale optimistic value forever — see MEMORY.md §3.3c.
//
// One replay-only twist, not present in the live path: a path that a
// STILL-QUEUED entry (one that didn't replay yet, still in `pending`) will
// write again is skipped here, since that later entry owns the path and
// will reconcile itself once IT replays. Without this skip, a replay run
// that stops partway through the queue would revert the screen from the
// user's latest (still-queued) tap back to an earlier one for as long as
// the tablet stays offline/queued.
function ktReplayReconcileJobs(results, pending) {
  function isKt(e) {
    return !!(e && e.action === 'rpc' && e.fn === 'kt_set_paths' && e.args && e.args.p_patch && typeof e.args.p_patch === 'object');
  }
  const pendingKeys = new Set();
  (pending || []).forEach(function (e) {
    if (!isKt(e)) return;
    ktPatchPaths(e.args.p_patch).forEach(function (pk) {
      pendingKeys.add(e.args.p_ev_id + '|' + e.args.p_dish_key + '|' + pk);
    });
  });
  const jobs = [];
  (results || []).forEach(function (r) {
    const e = r && r.entry;
    if (!isKt(e) || !r.data) return;
    const evId = e.args.p_ev_id, dishKey = e.args.p_dish_key;
    const patchPaths = ktPatchPaths(e.args.p_patch).filter(function (pk) { return !pendingKeys.has(evId + '|' + dishKey + '|' + pk); });
    if (patchPaths.length) jobs.push({ entry: e, evId: evId, dishKey: dishKey, patchPaths: patchPaths, result: r.data });
  });
  return jobs;
}

// kitchen_tracking realtime-catch-up state machine (see MEMORY.md §3.3d).
// Supabase Realtime does NOT replay missed postgres_changes events to a
// client that reconnects after a connection gap — these decide, from one
// subscribe()-status update at a time, whether THIS 'SUBSCRIBED' is a
// genuine reconnect (fire a catch-up fetch) or just the channel's first
// ever connect (do nothing).
const KT_CATCHUP_INITIAL = { everSubscribed: false, live: false, gapGen: 0 };
const KT_CATCHUP_MIN_INTERVAL_MS = 15000;
const KT_CATCHUP_MAX_FAILURES = 3;

// Any 'SUBSCRIBED' AFTER the first one is a reconnect — Phoenix only resends
// the channel join (which is what re-fires 'SUBSCRIBED') on an underlying
// socket reconnect, so a repeat 'SUBSCRIBED' means the server created a
// FRESH postgres_changes subscription and anything that changed between the
// old one and the new one may have been missed. `fire` tells the caller to
// run a catch-up fetch now; `markOwed` tells it a catch-up is now owed (see
// ktApplyServerRow's own-echo guard) — both only ever true once this channel
// has reached 'SUBSCRIBED' at least once before. `gapGen` increments on
// every drop and every re-join, so an in-flight catch-up fetch can tell
// whether a NEW gap opened while it was still running.
function ktCatchUpOnStatus(state, status) {
  const s = state || KT_CATCHUP_INITIAL;
  if (status === 'SUBSCRIBED') {
    const fire = s.everSubscribed;
    return { next: { everSubscribed: true, live: true, gapGen: fire ? s.gapGen + 1 : s.gapGen }, fire: fire, markOwed: fire };
  }
  // CHANNEL_ERROR / TIMED_OUT / CLOSED / anything unrecognized — not live.
  const drop = s.everSubscribed && s.live;
  return { next: { everSubscribed: s.everSubscribed, live: false, gapGen: drop ? s.gapGen + 1 : s.gapGen }, fire: false, markOwed: s.everSubscribed };
}

// How long (ms) to wait before another catch-up fetch may start, given when
// the last one started — the throttle a flapping connection needs so a
// reconnect storm can't fire dozens of fetches a minute.
function ktCatchUpWaitMs(now, lastStartAt, minIntervalMs) {
  return lastStartAt ? Math.max(0, lastStartAt + minIntervalMs - now) : 0;
}

// Identifies one row of a collect-from-store list inside `items_done`.
// Keyed by (name, unit family) rather than by index or by the display unit, so a
// kg<->gm flip caused by rescaling does not orphan an already-collected tick.
// Shared because Event Day and Prep Day both write the same map — if the two
// ever key it differently, ticks made on one screen vanish on the other.
function storeItemKey(i) {
  return ((i && i.n) || "").toLowerCase().trim() + "|" + ((i && (i.fam || i.u)) || "");
}

// Every row of a collect list marked collected, as one delta for mergeDishState.
// Used by the "Done" button: finishing the collection run means everything in it
// was collected, so the list and the progress bar must say so.
function markAllCollected(items) {
  const delta = {};
  (items || []).forEach(function (it) { delta[storeItemKey(it)] = true; });
  return delta;
}

// A kitchen_tracking write (kt_set_paths) rejected because of THIS device's
// own session — an expired/invalid JWT, or a lapsed session that fell back
// to anon and got denied by RLS — is recoverable just by logging in again,
// unlike a genuine bad payload or constraint error. db.js's own
// isOfflineError() already treats ANY error carrying a `.code` as "reached
// the server, not retryable" and throws instead of queuing it — which was
// exactly backwards for this one error class: the sync effect's own catch
// block then had nowhere durable to put a tick that failed only because the
// session had expired, and it was simply lost once that tablet reloaded.
// PGRST301/302/303 are PostgREST's own JWT-expired/invalid/malformed codes;
// 42501 is Postgres' "insufficient privilege" (what a lapsed-to-anon session
// gets back under this app's RLS). A false positive here is harmless — the
// entry just gets queued and, once actually replayed, fails again with the
// same real error and is correctly dropped by replayQueue's own existing
// permanent-failure handling.
const KT_SESSION_AUTH_CODES = ['PGRST301', 'PGRST302', 'PGRST303', '42501'];
function isSessionAuthError(e) {
  if (!e) return false;
  if (e.code && KT_SESSION_AUTH_CODES.indexOf(String(e.code)) >= 0) return true;
  if (e.status === 401) return true;
  return /jwt/i.test(String(e.message || ''));
}

// iOS silently does nothing when window.print() is called while the app is
// running in "standalone" display mode (added to the Home Screen) — there is
// no Safari browser chrome left to host the print sheet. This is a
// long-standing, unfixed WebKit limitation with no reliable JS workaround
// for window.print() itself (see src/utils/pdfExport.js for the PDF-download
// fallback this gates). Scoped to iOS specifically — an installed PWA on
// Android/desktop goes through a real print pipeline and must not be caught
// by this. iPadOS reports navigator.platform as "MacIntel", so it's told
// apart from a real Mac by maxTouchPoints > 1.
function isIOSPrintBlocked() {
  if (typeof navigator === 'undefined') return false;
  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIOS) return false;
  var standalone = navigator.standalone === true ||
    (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  return !!standalone;
}

// Android's print hand-off goes through the OS's own Print Service
// Framework once a printer is actually picked -- unlike isIOSPrintBlocked's
// case, window.print() does still work here, but on an installed/standalone
// PWA that handoff has been observed (kitchen tablets) to ignore this
// screen's `@page { size: A4 landscape }` and fall back to portrait, leaving
// the user to flip it by hand every time. Only used by a print view that
// actually requests landscape (ManpowerPlanPrint today) -- every other
// print view in this app prints portrait, which is already the OS default,
// so they never hit this.
function isLandscapePrintUnreliable() {
  if (isIOSPrintBlocked()) return true;
  if (typeof navigator === 'undefined') return false;
  if (!/Android/.test(navigator.userAgent || '')) return false;
  var standalone = navigator.standalone === true ||
    (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  return !!standalone;
}

// Display-only: a guest name stored ALL CAPS or all lowercase (LMS imports)
// shown in Title Case; mixed-case names are left exactly as typed.
function niceGuest(g){ g=String(g||""); return (g===g.toUpperCase()||g===g.toLowerCase())
  ? g.toLowerCase().replace(/(^|[\s/(.-])([a-z])/g,(m,a,b)=>a+b.toUpperCase()) : g; }
// Display-only: "14:00" -> "2:00 PM"; anything else (already "7:00 PM", "TBD") unchanged.
function time12(t){ const s=String(t||"").trim(); const m=/^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  return m ? `${(+m[1])%12||12}:${m[2]} ${+m[1]>=12?"PM":"AM"}` : s; }
export { niceGuest, time12 };
export { localDateStr, TODAY, TODAY_LABEL, CUR_YEAR, relDate, TOMORROW, DAY_AFTER, LIVE_EVENTS_INIT, safeArr, safeObj, safeStr, safeNum, safePct, safeDivide, safeJSON, safeStorage, safeStorageSet, calcDispatch, fmtStamp, compressImage, uploadStaffPhoto, transliterateName, recipeNameOf, detectPackageDiet, fmtQty, unitFamily, unitToBase, categorizeIngredient, INGR_CATEGORY_ORDER, normIngName, categorizeIngredientWithOverride, mergeDishState, diffDishState, DISH_STEP_MAPS, stepDone, ktPatchPaths, ktReplayReconcileJobs, ktCatchUpOnStatus, ktCatchUpWaitMs, KT_CATCHUP_INITIAL, KT_CATCHUP_MIN_INTERVAL_MS, KT_CATCHUP_MAX_FAILURES, storeItemKey, markAllCollected, uploadRecipePhoto, slugRecipeKey, uploadMenuPhoto, uploadFPLayoutPhoto, isSessionAuthError, isIOSPrintBlocked, isLandscapePrintUnreliable };
