/**
 * AMBRIA FnB — Config Data Loader
 * 
 * Loads all previously-hardcoded data from Supabase tables.
 * Uses localStorage cache as offline fallback.
 * 
 * Place in: src/lib/dbConfig.js
 * 
 * Usage in App.jsx:
 *   import { loadAllConfig } from './lib/dbConfig.js';
 *   
 *   // Inside boot useEffect:
 *   const config = await loadAllConfig();
 *   setVehicles(config.vehicles);
 *   setColdItems(config.coldItems);
 *   setMenuPackages(config.menuPackages);
 *   setVendorList(config.vendors);
 *   setRecipeCategories(config.recipeCategories);
 *   setRecipes(config.recipes);
 *   setRecipeIngredients(config.recipeIngredients);
 *   setChecklists(config.checklists);
 *   setAllocRules(config.allocRules);
 *   setVendorCategories(config.vendorCategories);
 */

import { supabase } from './supabase.js';
import { fetchAllRows } from './db.js';
import { buildDishSectionsMap, primarySectionFor, sectionIdsFor, sectionSortMapFor } from './dishSections.js';

// ── Generic loader with localStorage fallback ──
async function loadTable(table, fallback = [], transform = null) {
  const cacheKey = 'ambria_cfg_' + table;

  if (!supabase) {
    try {
      const cached = localStorage.getItem(cacheKey);
      return cached ? JSON.parse(cached) : fallback;
    } catch { return fallback; }
  }

  try {
    // A plain .select('*') here used to silently truncate to PostgREST's
    // server-side max-rows cap (1000) the moment a table grew past it, with
    // no error — exactly the bug that made kitchen_tracking lose ~83% of its
    // rows on every load (see dbLoad in db.js). None of this loader's tables
    // have crossed that line yet, but recipes/recipe_ingredients/dishes_master
    // only grow as the menu does, so this is the same fix applied before it
    // has a chance to bite here too.
    const data = await fetchAllRows(() => supabase.from(table).select('*'));
    if (!data || data.length === 0) throw new Error('empty');
    const result = transform ? transform(data) : data;
    try { localStorage.setItem(cacheKey, JSON.stringify(result)); } catch {}
    return result;
  } catch (e) {
    // A silent fallback here means the app keeps running on a snapshot that
    // can be arbitrarily stale — e.g. missing a dish added since the cache
    // was last written — with zero visible sign anything is wrong. A hard
    // refresh doesn't clear this: it's app-level localStorage, not HTTP
    // cache, so the same stale snapshot just gets served again.
    console.error(`[dbConfig] loadTable('${table}') fell back to cached snapshot:`, e);
    try {
      const cached = localStorage.getItem(cacheKey);
      return cached ? JSON.parse(cached) : fallback;
    } catch { return fallback; }
  }
}

// ── Transform Supabase rows back to the shape components expect ──

function transformVehicles(rows) {
  // Components expect: {id, name, icon, type, note}
  return rows.filter(r => r.is_active !== false);
}

function transformColdItems(rows) {
  // Components expect: string[] of item names
  return rows.map(r => r.item_name);
}

export function transformMenuPackages(rows) {
  // Components expect: { "Multi-Cuisine Veg": ["dish1","dish2",...], ... }
  const pkg = {};
  rows.filter(r => r.is_active !== false)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
      .forEach(r => {
        try {
          pkg[r.name] = typeof r.dishes === 'string' ? JSON.parse(r.dishes) : r.dishes;
        } catch (e) {
          console.error(`[dbConfig] menu_packages row skipped (name=${r.name}):`, e);
        }
      });
  return pkg;
}

// Shared by loadAllConfig() (the normal, authenticated boot load) and the
// public FP hub's preload path (PublicFPHub.jsx), which needs this exact
// shape for a small, event-scoped subset of dishes_master rows rather than
// the whole catalogue — see public-fp-view edge function's `detail` action.
// Shared by loadAllConfig() and the public FP hub's preload path — same
// sales_config_defs/sales_config_options -> DEPT_CONFIGS-shape nesting
// either way, so FunctionPlanPrintView's config-label lookups (DEPT_CONFIGS[d.id])
// resolve identically for a real staff session and the public preview.
export function buildDeptConfigs(defsRaw, optionsRaw) {
  const byDept = {};
  (defsRaw || [])
    .filter(function(d){ return d.is_active !== false; })
    .sort(function(a,b){ return (a.ordering||0) - (b.ordering||0); })
    .forEach(function(def){
      if (!byDept[def.dept_id]) byDept[def.dept_id] = [];
      const cfg = { key: def.config_key, label: def.label, icon: def.icon || '', type: def.type };
      const opts = (optionsRaw || [])
        .filter(function(o){ return o.dept_id === def.dept_id && o.config_key === def.config_key && o.is_active !== false; })
        .sort(function(a,b){ return (a.ordering||0) - (b.ordering||0); });
      if (def.type === 'ratio') {
        cfg.allowExtras = !!def.allow_extras;
        cfg.ratios = opts.map(function(o){
          return { id: o.option_id, num: o.ratio_num, den: o.ratio_den, label: o.ratio_label || o.name, price_per_pax: Number(o.price_per_pax) || 0, pricing_mode: o.pricing_mode || 'per_pax', is_included: !!o.is_included };
        });
      } else if (def.type === 'count') {
        cfg.min  = def.min_val != null ? def.min_val : 0;
        cfg.max  = def.max_val != null ? def.max_val : 999;
        cfg.step = def.step_val || 1;
        cfg.pricePerPax = Number(def.price_per_pax) || 0;
        cfg.pricingMode = def.pricing_mode || 'per_pax';
        cfg.isIncluded = !!def.is_included;
      } else {
        // options, radio, multi_count, tags
        cfg.options = opts.map(function(o){
          return { id: o.option_id, name: o.name, desc: o.description || '', icon: o.icon || '', price_per_pax: Number(o.price_per_pax) || 0, pricing_mode: o.pricing_mode || 'per_pax', is_included: !!o.is_included };
        });
      }
      byDept[def.dept_id].push(cfg);
    });
  return byDept;
}

// section_id/section_ids are now derived from dish_section_links (a real
// many-to-many join table), NOT from this row's own section_id column --
// that column is left in place as a safety net but is no longer the source
// of truth the moment a dish gets a second section via the Sections tab.
// section_id here is a deterministic tie-break (primarySectionFor: the
// EARLIEST-created membership), used only by the handful of things that
// must still resolve to one section (dept routing, printed Function Plan
// heading/sort) -- never a stored "primary". section_ids is the real,
// possibly-multi-valued set, for every catalogue-browsing consumer.
export function buildDishMasterMap(rows, linkRows) {
  // Loud, not silent: a caller that forgets this argument gets every dish
  // resolving to no catalogue section at all (section_id null, section_ids
  // []) with no error anywhere -- exactly how PublicFPHub.jsx's Public FP
  // Hub quietly drifted out of step with the authenticated in-app FP view
  // (2026-11-28; dept routing and "Extras" placement both depend on this).
  // An explicitly-passed [] (genuinely no memberships yet) stays silent --
  // only `undefined` means "the caller forgot", so only that warns.
  if (linkRows === undefined) {
    console.error('[buildDishMasterMap] called without linkRows (dish_section_links rows) -- every dish will resolve to no section/department. Pass [] explicitly if this dataset truly has none.');
  }
  const sectionsMap = buildDishSectionsMap(linkRows);
  const dishMaster = {};
  (rows || []).forEach(r => {
    if (r && r.dish_name) {
      dishMaster[r.dish_name] = {
        is_active:       r.is_active !== false,
        notes:           r.notes || '',
        image_url:       r.image_url || '',
        section_id:      primarySectionFor(r.dish_name, sectionsMap),
        section_ids:     sectionIdsFor(r.dish_name, sectionsMap),
        sort_in_section: (r.sort_in_section == null ? null : r.sort_in_section),
        section_sort:    sectionSortMapFor(r.dish_name, sectionsMap),
        diet:            r.diet || null,
        no_auto_select:  !!r.no_auto_select,
        alt_group:       r.alt_group || null
      };
    }
  });
  return dishMaster;
}

function transformVendors(rows) {
  // Components expect same shape — rows already match
  return rows.filter(r => r.is_active !== false);
}

function transformRecipeCategories(rows) {
  // Components expect: [{id, name, icon, count}]
  return rows.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
}

function transformRecipes(rows) {
  // Components expect RECIPE_DB shape:
  //   { cats: [...], recipes: { halwai: [{n, sub, steps}], ... } }
  // We rebuild this from flat rows + recipe_categories
  //
  // One row's malformed steps/ingredients/yield JSON used to throw out of the
  // whole forEach, aborting the ENTIRE table — every row not yet processed
  // (including any dish added after whatever row was actually broken) never
  // made it into byCat, and loadTable's catch then silently served the last
  // good cached RECIPE_DB from before that dish existed. A single bad row
  // must only cost that one row.
  const byCat = {};
  rows.forEach(r => {
    try {
      if (!byCat[r.category_id]) byCat[r.category_id] = [];
      byCat[r.category_id].push({
        id: r.id,
        n: r.dish_name,
        n_hi: r.dish_name_hi || '',
        sub: r.sub || '',
        steps: typeof r.steps === 'string' ? JSON.parse(r.steps) : r.steps,
        ingredients: r.ingredients && typeof r.ingredients === 'string' ? JSON.parse(r.ingredients) : (r.ingredients || null),
        yield: r.yield && typeof r.yield === 'string' ? JSON.parse(r.yield) : (r.yield || null),
        bg: !!r.bg,
      });
    } catch (e) {
      console.error(`[dbConfig] recipes row skipped (id=${r.id}, dish_name=${r.dish_name}):`, e);
    }
  });
  return byCat;
}

function transformRecipeIngredients(rows) {
  // Components expect: { "Paneer Tikka": [{n, h, q, u}], ... }
  const byDish = {};
  rows.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
      .forEach(r => {
        if (!byDish[r.dish_name]) byDish[r.dish_name] = [];
        byDish[r.dish_name].push({
          n: r.name,
          h: r.hindi_name || '',
          q: parseFloat(r.qty) || 0,
          u: r.unit || '',
        });
      });
  return byDish;
}

function transformChecklists(rows) {
  // Group by type: { service: [...], grooming: [...], repair_category: [...], ... }
  const grouped = {};
  rows.filter(r => r.is_active !== false)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
      .forEach(r => {
        if (!grouped[r.type]) grouped[r.type] = [];
        grouped[r.type].push(r);
      });
  return grouped;
}

function transformAllocRules(rows) {
  // Components expect: { "Magnum Veg": {ref:[...], per100, per50}, ... }
  const rules = {};
  rows.forEach(r => {
    try {
      const refData = typeof r.ref_data === 'string' ? JSON.parse(r.ref_data) : r.ref_data;
      rules[r.menu_package] = {
        ref: refData,
        per100: r.per_100,
        per50: r.per_50,
      };
    } catch (e) {
      console.error(`[dbConfig] alloc_rules row skipped (menu_package=${r.menu_package}):`, e);
    }
  });
  return rules;
}

function transformVendorCategories(rows) {
  // Components expect: string[]
  return rows.filter(r => r.is_active !== false)
             .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
             .map(r => r.name);
}

// ── Master loader — call once on boot ──
export async function loadAllConfig() {
  const [
    vehicles,
    coldItems,
    menuPackagesRaw,
    vendors,
    recipeCategories,
    recipesRaw,
    recipeIngredientsRaw,
    checklistsRaw,
    allocRulesRaw,
    vendorCategoriesRaw,
    dishCategoriesRaw,
    dishNameMapRaw,
    dishHindiMapRaw,
    dishMasterRaw,
    dishSectionLinksRaw,
    dishStoreMapRaw,
    teamDeptsRaw,
    teamSectionsRaw,
    salesConfigDefsRaw,
    salesConfigOptionsRaw,
    homeVenuesRaw,
    roleDefinitionsRaw,
    screenDefinitionsRaw,
    appSettingsRaw,
  ] = await Promise.all([
    loadTable('vehicles',              [], transformVehicles),
    loadTable('cold_chain_items',      [], transformColdItems),
    loadTable('menu_packages',         [], null),
    loadTable('vendors',               [], transformVendors),
    loadTable('recipe_categories',     [], transformRecipeCategories),
    loadTable('recipes',               [], null),
    loadTable('recipe_ingredients',    [], null),
    loadTable('checklists',            [], null),
    loadTable('staff_allocation_rules',[], null),
    loadTable('vendor_categories',     [], null),
    loadTable('dish_categories',       [], null),
    loadTable('dish_name_map',         [], null),
    loadTable('dish_hindi_map',        [], null),
    loadTable('dishes_master',         [], null),
    loadTable('dish_section_links',    [], null),
    loadTable('dish_store_map',        [], null),
    loadTable('team_departments',      [], null),
    loadTable('team_sections',         [], null),
    loadTable('sales_config_defs',     [], null),
    loadTable('sales_config_options',  [], null),
    loadTable('home_venues',           [], null),
    loadTable('role_definitions',      [], null),
    loadTable('screen_definitions',    [], null),
    loadTable('app_settings',          [], null),
  ]);

  // Venue master — one list behind both the staff "Home Venue" picker (short
  // names, is_staff_home) and the event-venue dropdowns (full names,
  // is_event_venue) — editable in Access Manager instead of hardcoded per screen.
  const homeVenues = (homeVenuesRaw || [])
    .filter(v => v.is_active !== false)
    .sort((a,b) => (a.sort_order||0) - (b.sort_order||0))
    .map(v => ({
      id: v.id, name: v.name, sort_order: v.sort_order||0,
      fullName: v.full_name || v.name, code: v.code || "",
      isEventVenue: v.is_event_venue !== false, isStaffHome: v.is_staff_home !== false,
    }));

  // Join team_departments + team_sections into [{id,label,icon,sections:[names]}]
  const teamDepts = (teamDeptsRaw || [])
    .filter(d => d.is_active !== false)
    .sort((a,b) => (a.sort_order||0) - (b.sort_order||0))
    .map(d => ({
      id: d.id, label: d.label, icon: d.icon,
      sections: (teamSectionsRaw || [])
        .filter(s => s.dept_id === d.id && s.is_active !== false)
        .sort((a,b) => (a.sort_order||0) - (b.sort_order||0))
        .map(s => s.name)
    }));


  // Build dish→category lookup from dish_categories table
  const dishCatMap = {};
  (dishCategoriesRaw || []).forEach(r => { dishCatMap[r.dish_name] = r.category_id; });

  // Build LMS name → SOP recipe name lookup
  const dishNameMap = {};
  (dishNameMapRaw || []).forEach(r => { dishNameMap[r.lms_name] = r.recipe_dish_name; });

  // Build dish → Hindi override lookup (Menu Packages)
  const dishHindiMap = {};
  (dishHindiMapRaw || []).forEach(r => { if (r.dish_name && r.hi) dishHindiMap[r.dish_name] = r.hi; });

  // Build dish master catalogue lookup
  const dishMaster = buildDishMasterMap(dishMasterRaw, dishSectionLinksRaw);

  // V62: Build dish → Ops store item lookup
  // V64: added ops_inventory_id (stable prefix key — CS-/FLO-/PRBR-) that survives Ops inventory rebuilds; ops_item_id kept for back-compat
  const dishStoreMap = {};
  (dishStoreMapRaw || []).forEach(r => {
    if (r && r.dish_name && r.ops_item_id) {
      dishStoreMap[r.dish_name] = {
        ops_item_id:      r.ops_item_id,
        ops_inventory_id: r.ops_inventory_id || null,
        ops_item_name:    r.ops_item_name || '',
        ops_item_hindi:   r.ops_item_hindi || '',
        ops_item_unit:    r.ops_item_unit || '',
        qty_per_cover:    Number(r.qty_per_cover) || 1
      };
    }
  });

  // V70 Phase 5B follow-up: nest sales_config_options under their defs, shape into DEPT_CONFIGS
  const salesConfigs = buildDeptConfigs(salesConfigDefsRaw, salesConfigOptionsRaw);

  return {
    vehicles,
    coldItems,
    salesConfigs,
    menuPackages:       transformMenuPackages(menuPackagesRaw),
    menuPackageNames:   Object.keys(transformMenuPackages(menuPackagesRaw)),
    dishGroups:         (function() { var g = {}; (menuPackagesRaw||[]).filter(function(r){return r.is_active!==false;}).forEach(function(r){ g[r.name] = typeof r.dish_groups === 'string' ? JSON.parse(r.dish_groups||'{}') : (r.dish_groups||{}); }); return g; })(),
    menuSections:       (function() { var s = {}; (menuPackagesRaw||[]).filter(function(r){return r.is_active!==false;}).forEach(function(r){ var raw = r.sections; if (raw == null) return; try { s[r.name] = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch(e) { console.warn('[menu_packages] sections parse failed for', r.name, e); } }); return s; })(),
    menuNoAutoOverrides: (function() { var o = {}; (menuPackagesRaw||[]).filter(function(r){return r.is_active!==false;}).forEach(function(r){ var raw = r.no_auto_select_overrides; if (raw == null) return; try { o[r.name] = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch(e) { console.warn('[menu_packages] no_auto_select_overrides parse failed for', r.name, e); } }); return o; })(),
    menuAltGroupOverrides: (function() { var o = {}; (menuPackagesRaw||[]).filter(function(r){return r.is_active!==false;}).forEach(function(r){ var raw = r.alt_group_overrides; if (raw == null) return; try { o[r.name] = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch(e) { console.warn('[menu_packages] alt_group_overrides parse failed for', r.name, e); } }); return o; })(),
    menuPackageLocks:   (function() { var o = {}; (menuPackagesRaw||[]).filter(function(r){return r.is_active!==false;}).forEach(function(r){ o[r.name] = { locked: !!r.locked, locked_by: r.locked_by || null, locked_at: r.locked_at || null }; }); return o; })(),
    vendors,
    recipeCategories,
    recipes:            transformRecipes(recipesRaw),
    recipeIngredients:  transformRecipeIngredients(recipeIngredientsRaw),
    checklists:         transformChecklists(checklistsRaw),
    allocRules:         transformAllocRules(allocRulesRaw),
    vendorCategories:   transformVendorCategories(vendorCategoriesRaw),
    dishCategories:     dishCatMap,
    dishNameMap,
    dishHindiMap,
    dishMaster,
    // Raw rows, not the derived map -- recipeData.js's realtime handler
    // keeps its OWN running copy of these (seeded from this at boot) so it
    // can recompute one dish's section_id/section_ids after a single-row
    // postgres_changes event without needing every row re-sent.
    dishSectionLinks: dishSectionLinksRaw || [],
    dishStoreMap,
    teamDepts,
    homeVenues,
    roleDefinitions: roleDefinitionsRaw || [],
    screenDefinitions: screenDefinitionsRaw || [],
    appSettings: appSettingsRaw || [],
  };
}
