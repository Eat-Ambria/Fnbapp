// Ambria FnB — Pricing Config (V90)
// Admin-only backend for setting per-pax add-on pricing:
//   - Kitchen: a price per pax on each catalogue section, charged when a dish
//     from that section is added as an "extra" beyond the package.
//   - Every other dept (Beverage/Bakery/Fruits/Service/Crockery/Transport):
//     a price per pax on each config option (glassware, bartender ratio, ...),
//     charged when that option is picked over the base/free choice.
// Nothing else in the app reads these numbers yet — no quotation/billing
// feature exists — this is purely the data-entry backend for one.
// Place in: src/components/PricingConfigView.jsx

import React, { useState, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { T } from '../data/translations.js';
import { SALES_DEPTS, SALES_DEPT_MAP, DEPT_CONFIGS } from '../data/salesConfig.js';
import { supabase } from '../lib/supabase.js';
import { fetchAllRows } from '../lib/db.js';
import { K, type } from '../utils/theme.js';
import { Icon, KToast } from './KitchenUI.jsx';
import { useIsMobile } from '../utils/useIsMobile.js';
import PackageBudgetView from './PackageBudgetView.jsx';

const TYPE_ICONS = {
  options: 'layers', radio: 'listCheck', ratio: 'users',
  count: 'box', multi_count: 'listCheck', tags: 'tag',
};

// Dish/item depts (ITEM_HAVING_DEPTS in salesConfig.js) have their own dish
// catalogue sections to price per-add-on, same mechanism as Kitchen; the
// remaining depts (Service/Crockery/Transport) have no dish catalogue at all
// — only DEPT_CONFIGS options — so they stay on the config-option pricing UI.
var SECTION_DEPT_MAP = { kit: 'kitchen', bev: 'beverage', bak: 'bakery', frt: 'fruits' };

function PriceInput({ value, onSave, saving, disabled, mode }) {
  var [draft, setDraft] = useState(value == null ? '' : String(value));
  useEffect(function(){ setDraft(value == null ? '' : String(value)); }, [value]);
  var isZero = draft === '' || Number(draft) === 0;
  return (
    <span className={'pc-price' + (disabled ? ' is-off' : '')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
      <span className="pc-cur" style={{ fontSize: 13, fontWeight: 700, color: K.hdrMeta }}>₹</span>
      <input type="number" min="0" step="1" value={draft} disabled={disabled} className={'pc-in' + (isZero ? ' is-zero' : '')}
        onChange={function(e){ setDraft(e.target.value); }}
        onBlur={function(){
          var n = draft === '' ? 0 : Number(draft);
          if (!isFinite(n) || n < 0) n = 0;
          if (n !== (value || 0)) onSave(n);
          else setDraft(String(value || 0));
        }}
        style={{ width: 84, padding: '8px 10px', borderRadius: 10, border: '1px solid ' + K.line,
          fontSize: 13.5, fontWeight: 700, color: K.text, background: disabled ? K.surfaceAlt : '#FFFFFF',
          boxSizing: 'border-box', fontFamily: K.fontBody, outline: 'none',
          opacity: saving ? 0.5 : 1 }} />
      <span className="pc-unit" style={{ fontSize: 11.5, color: K.textFaint }}>{mode === 'flat' ? 'flat' : '/pax'}</span>
    </span>
  );
}

// A priced row's pricing basis — tap to flip between "charged per guest" and
// "one flat amount regardless of headcount" (Vehicles, Special Pieces, a
// staffing ratio's own rate...). Every row defaults to per_pax; this is the
// one place that default gets overridden, per row, by whoever sets the price.
function ModeToggle({ mode, onChange, saving }) {
  var isFlat = mode === 'flat';
  return (
    <button type="button" onClick={function(){ onChange(isFlat ? 'per_pax' : 'flat'); }}
      disabled={saving}
      title={isFlat ? 'Flat charge, regardless of guest count — click to switch to per-pax' : 'Charged per guest — click to switch to a flat amount'}
      className={'pc-mode' + (isFlat ? ' is-flat' : '')}
      style={{ padding: '4px 9px', borderRadius: 999, border: '1px solid ' + (isFlat ? K.warnBorder : K.line),
        background: isFlat ? K.warnBg : K.surfaceAlt, color: isFlat ? K.warn : K.textMuted,
        fontSize: 10, fontWeight: 700, letterSpacing: '.3px', cursor: saving ? 'wait' : 'pointer',
        whiteSpace: 'nowrap', flexShrink: 0, opacity: saving ? 0.6 : 1 }}>
      {isFlat ? 'FLAT' : '/PAX'}
    </button>
  );
}

// Config-only (never on a dish/catalogue section — food is never "free by
// default" the way standard crockery or a service setup is). Included means
// every package already covers it, so it should never be charged as an
// add-on regardless of which price is on file for it.
function IncludedToggle({ included, onChange, saving }) {
  return (
    <button type="button" onClick={function(){ onChange(!included); }}
      disabled={saving} className={'pc-inc' + (included ? ' is-on' : '')}
      title={included ? 'Included in every package — click to price it as an add-on instead' : 'Priced as an add-on — click to mark it included in every package'}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: 999,
        border: '1px solid ' + (included ? K.okBorder : K.line),
        background: included ? K.okBg : K.surfaceAlt, color: included ? K.ok : K.textMuted,
        fontSize: 10, fontWeight: 700, letterSpacing: '.3px', cursor: saving ? 'wait' : 'pointer',
        whiteSpace: 'nowrap', flexShrink: 0, opacity: saving ? 0.6 : 1 }}>
      {included ? <Icon name="tick" size={11} strokeWidth={2.6} /> : null}
      {included ? 'INCLUDED' : 'ADD-ON'}
    </button>
  );
}

// Edits a ratio tier's own "1 : N" value (e.g. 1 staff per 25 guests) — the
// definition itself, not its price. num stays fixed at 1 (every ratio here
// reads "1 : N"); only the guest count per unit is ever adjusted.
function RatioInput({ value, onSave, saving }) {
  var [draft, setDraft] = useState(value == null ? '' : String(value));
  useEffect(function(){ setDraft(value == null ? '' : String(value)); }, [value]);
  return (
    <span className="pc-rat" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
      <span style={{ fontSize: 12.5, fontWeight: 700, color: K.hdrMeta }}>1 :</span>
      <input type="number" min="1" step="1" value={draft} className="pc-ratio"
        onChange={function(e){ setDraft(e.target.value); }}
        onBlur={function(){
          var n = draft === '' ? 1 : Number(draft);
          if (!isFinite(n) || n < 1) n = 1;
          if (n !== (value || 0)) onSave(n);
          else setDraft(String(value || 0));
        }}
        style={{ width: 54, padding: '8px 10px', borderRadius: 10, border: '1px solid ' + K.line,
          fontSize: 13.5, fontWeight: 700, color: K.text, background: '#FFFFFF',
          boxSizing: 'border-box', fontFamily: K.fontBody, outline: 'none', opacity: saving ? 0.5 : 1 }} />
      <span style={{ fontSize: 11.5, color: K.textFaint }}>{'guests'}</span>
    </span>
  );
}

// One priced section as a row (name left, price + basis right). Rows sit in a
// .pc-list panel whose hairlines come from the page <style> in PricingConfigView.
function Chip({ name, sub, value, onSave, saving, mode, onModeChange, modeSaving }) {
  return (
    <div className="pc-item" style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, minHeight: 54,
      padding: '8px 14px', boxSizing: 'border-box', background: '#FFFFFF' }}>
      <span style={{ minWidth: 0, flex: 1 }}>
        {sub && <span style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: K.textFaint,
          textTransform: 'uppercase', letterSpacing: '.3px', marginBottom: 1 }}>{sub}</span>}
        <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: K.hdrTitle,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={name}>{name}</span>
      </span>
      <span className="pc-ctl" style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <PriceInput value={value} saving={saving} onSave={onSave} mode={mode} />
        {onModeChange && <ModeToggle mode={mode} onChange={onModeChange} saving={modeSaving} />}
      </span>
    </div>
  );
}

// One config option as a row of a .pc-list panel: name + note left, the
// controls in a fixed-order cluster right (styled by .pc-orow in PC_CSS).
function Row({ icon, name, desc, children, muted }) {
  return (
    <div className={'pc-orow' + (muted ? ' is-inc' : '')}>
      {icon && <span style={{ color: K.sage, display: 'flex', flexShrink: 0 }}>
        <Icon name={icon} size={16} strokeWidth={1.8} /></span>}
      <span className="pc-oname" style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: K.hdrTitle }}>{name}</span>
        {desc && <span style={{ display: 'block', fontSize: 12, color: K.hdrMeta, marginTop: 2, lineHeight: 1.35 }}>{desc}</span>}
      </span>
      {children}
    </div>
  );
}

function CardShell({ icon, label, children, count, className }) {
  return (
    <section className={className} style={{ borderRadius: 20, backgroundColor: K.cardWarm,
      border: '1px solid ' + K.cardWarmLine, boxShadow: K.shadowCard, padding: '15px 16px 6px', marginBottom: 14 }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4, padding: '0 2px' }}>
        <span style={{ color: K.sage, display: 'flex', flexShrink: 0 }}><Icon name={icon} size={19} strokeWidth={1.8} /></span>
        <span style={{ ...type.sectionHead, fontSize: 17, letterSpacing: '.4px', color: K.hdrTitle }}>{label}</span>
        {count != null && <span className="pc-gcount">{count}</span>}
      </header>
      {children}
    </section>
  );
}

function Placeholder({ icon, title, body, compact }) {
  // compact: a one-line notice, used when other cards (dept configs) follow
  // it, so an empty catalogue does not push them half a screen down
  if (compact) return (
    <div className="pc-note" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', marginBottom: 14,
      borderRadius: 14, background: K.cardWarm, border: '1px dashed ' + K.cardWarmLine }}>
      <span style={{ width: 32, height: 32, borderRadius: 10, background: K.sageBg, border: '1px solid ' + K.sageBorder, color: K.sage,
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon name={icon} size={16} strokeWidth={1.8} />
      </span>
      <span style={{ minWidth: 0 }}>
        {title && <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: K.hdrTitle }}>{title}</span>}
        <span style={{ display: 'block', fontSize: 12, color: K.hdrMeta, marginTop: 1 }}>{body}</span>
      </span>
    </div>
  );
  return (
    <div style={{ padding: '56px 24px', textAlign: 'center', borderRadius: 20, backgroundColor: K.cardWarm,
      border: '1px solid ' + K.cardWarmLine, boxShadow: K.shadowCard }}>
      <span style={{ width: 54, height: 54, borderRadius: 17, margin: '0 auto 14px', background: K.sageBg,
        border: '1px solid ' + K.sageBorder, color: K.sage,
        display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={23} strokeWidth={1.7} />
      </span>
      {title && <div style={{ ...type.cardTitle, fontSize: 16, color: K.hdrTitle, marginBottom: 5 }}>{title}</div>}
      <div style={{ ...type.meta, color: K.hdrMeta }}>{body}</div>
    </div>
  );
}

// Page-local layout for the add-on price sheet. Display only: every input,
// toggle and handler is the same element it always was.
var PC_CSS =
  // price box: rupee sign inside one bordered field, number right after it
  '.pc-price{gap:0 !important;height:36px;box-sizing:border-box;border:1px solid ' + K.line + ';border-radius:10px;background:#FFFFFF;padding:0 0 0 11px;transition:border-color .15s,box-shadow .15s}' +
  '.pc-price:focus-within{border-color:' + K.brand + ';box-shadow:0 0 0 3px rgba(28,61,43,.12)}' +
  '.pc-price.is-off{background:' + K.surfaceAlt + '}' +
  '.pc-price .pc-cur{font-size:12.5px !important;color:' + K.textMuted + ' !important}' +
  '.pc-price .pc-in{width:70px !important;height:34px;border:0 !important;background:transparent !important;padding:0 10px 0 5px !important;text-align:left;font-variant-numeric:tabular-nums;-moz-appearance:textfield}' +
  '.pc-price .pc-in::-webkit-outer-spin-button,.pc-price .pc-in::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}' +
  '.pc-price .pc-in.is-zero{color:' + K.textFaint + ' !important;font-weight:600 !important}' +
  // the /pax or flat word repeats what the basis toggle beside it already says
  '.pc-unit{display:none !important}' +
  '.pc-ratio{width:64px !important;height:36px;-moz-appearance:textfield;font-variant-numeric:tabular-nums}' +
  '.pc-ratio::-webkit-outer-spin-button,.pc-ratio::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}' +
  '.pc-ratio:focus{border-color:' + K.brand + ' !important;box-shadow:0 0 0 3px rgba(28,61,43,.12)}' +
  '.pc-mode{min-width:50px;height:26px;padding:0 9px !important;font-size:10.5px !important;display:inline-flex;align-items:center;justify-content:center}' +
  // one white panel per block, rows divided by hairlines (negative margin
  //    hides the outer edges of the first row and first column)
  '.pc-list{background:#FFFFFF;border:1px solid ' + K.line + ';border-radius:14px;overflow:hidden}' +
  '.pc-list-in{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,360px),1fr));margin:-1px 0 0 -1px}' +
  '.pc-list-in > .pc-item{border-top:1px solid ' + K.lineSoft + ';border-left:1px solid ' + K.lineSoft + '}' +
  '@media (hover:hover){.pc-list-in > .pc-item:hover{background:' + K.brandSoft + ' !important}}' +
  // group header bar
  '.pc-ghead{padding:9px 14px;min-height:54px;box-sizing:border-box;background:' + K.surfaceAlt + '}' +
  '.pc-group.is-open > .pc-ghead{border-bottom:1px solid ' + K.line + '}' +
  '.pc-ghead > span:first-of-type{font-size:14px !important}' +
  // phone: group name gets the full first line, its price sits under it
  '@media (max-width:640px){' +
  '.pc-ghead{flex-wrap:wrap;row-gap:8px;padding:10px 12px}' +
  '.pc-ghead > span:first-of-type{flex:1 1 calc(100% - 46px) !important;white-space:normal !important}' +
  '.pc-ghead > .pc-price{margin-left:auto}' +
  '.pc-item{padding:8px 12px !important}' +
  '}' +
  // dept config cards (Glassware, Bartender Ratio...): side by side when
  //    there is room, each a white list of option rows with the controls in
  //    one aligned cluster
  //    (CSS columns = masonry: a short card no longer leaves a hole beside a
  //    tall one; one column below ~1150px of content width)
  '.pc-cfgs{column-width:560px;column-count:2;column-gap:14px}' +
  '.pc-cfgs > .pc-cfg{break-inside:avoid;display:block}' +
  '.pc-list-in.is-col{grid-template-columns:1fr}' +
  '.pc-cfg{padding:15px 16px 16px !important}' +
  '.pc-cfg > header{margin-bottom:12px !important}' +
  '.pc-orow{display:flex;align-items:center;gap:14px;min-height:58px;padding:9px 14px;box-sizing:border-box;background:#FFFFFF;transition:background .12s}' +
  '.pc-orow + .pc-orow{border-top:1px solid ' + K.lineSoft + '}' +
  '@media (hover:hover){.pc-orow:hover{background:' + K.brandSoft + '}}' +
  '.pc-octl{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-shrink:0}' +
  '.pc-inc{min-width:94px;height:26px;justify-content:center}' +
  '.pc-rat > span:last-child{width:42px}' +
  // phone: two lines per option - name + Included/Add-on on top, then the
  //    ratio / price / basis under it (::after is the line break; the control
  //    cluster dissolves so its children can sit on either line)
  '@media (max-width:640px){' +
  '.pc-orow{flex-wrap:wrap;column-gap:10px;row-gap:0;padding:11px 12px}' +
  '.pc-orow > .pc-oname{flex:1 1 0 !important}' +
  '.pc-octl{display:contents}' +
  '.pc-orow::after{content:"";order:1;flex-basis:100%;height:0}' +
  '.pc-orow .pc-rat,.pc-orow .pc-price,.pc-orow .pc-mode{order:2;margin-top:9px}' +
  '.pc-orow .pc-price{margin-left:auto}' +
  '.pc-inc{min-width:100px}' +
  '.pc-cfg{padding:13px 12px 12px !important}' +
  '}' +
  // phone: the 7 dept tabs are one swipeable strip (bleeding to the screen
  //    edge so a cut-off tab shows there is more) instead of three wrapped rows
  '@media (max-width:640px){' +
  '.pc-depts{flex-wrap:nowrap !important;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;margin:0 -12px 12px !important;padding:2px 12px 4px;scroll-padding:0 12px;gap:6px !important}' +
  '.pc-depts::-webkit-scrollbar{display:none}' +
  '.pc-depts > button{flex-shrink:0;padding:8px 13px !important;font-size:12.5px !important;gap:6px !important;white-space:nowrap}' +
  '}' +
  '.pc-gcount{display:inline-block;padding:2px 8px;border-radius:999px;background:#FFFFFF;border:1px solid ' + K.line + ';font-size:11px !important;color:' + K.textMuted + ' !important;vertical-align:1px}' +
  '';

function PricingConfigView({ lang = 'en', currentUser = null, editOverride = undefined }) {
  var T2 = function(s) { return T(s, lang); };
  // See DishLibrary.jsx's own editOverride comment — undefined (the
  // default) means "no override, use the plain role check".
  var isAdmin = editOverride!==undefined ? editOverride : (currentUser && (currentUser.role === 'admin' || currentUser.role === 'head_chef'));
  var [mode, setMode] = useState('addons'); // 'addons' | 'budgets'
  var [activeDept, setActiveDept] = useState('kit');
  var [sections, setSections] = useState([]);
  var [loadingSections, setLoadingSections] = useState(false);
  var [savingKey, setSavingKey] = useState(null);
  var [toast, setToast] = useState(null);
  // Laptop only (>1024px): the Add-on pricing / Package budgets toggle goes to
  // the right end of the Menu tab row via MenuPackagesView's #mp-tabs-end slot
  // (same as Dish library's All dishes / Sections toggle), so both are one line.
  var isTabletDown = useIsMobile();
  var [menuTabsSlot, setMenuTabsSlot] = useState(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads a DOM node the parent has just committed; same pattern as DishLibrary
  useLayoutEffect(function(){ setMenuTabsSlot(document.getElementById('mp-tabs-end')); }, []);
  var [loadError, setLoadError] = useState(null);
  var [, forceTick] = useState(0);
  var [collapsedGroups, setCollapsedGroups] = useState(function(){ return new Set(); });
  function toggleGroup(id) {
    setCollapsedGroups(function(prev){
      var next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  var sectionDept = SECTION_DEPT_MAP[activeDept];
  function loadSections() {
    if (!sectionDept) return function(){};
    var cancelled = false;
    setLoadingSections(true);
    fetchAllRows(function(){
      return supabase.from('dish_catalogue_sections')
        .select('id,name,parent_section_id,sort_order,addon_price_per_pax,pricing_mode')
        .eq('dept', sectionDept).order('sort_order', { ascending: true });
    }).then(function(rows){ if (!cancelled) { setSections(rows || []); setLoadError(null); } })
      .catch(function(e){
        console.error('[PricingConfig] load sections failed:', e);
        if (!cancelled) { setSections([]); setLoadError('Could not load catalogue sections: ' + (e.message || e)); }
      })
      .finally(function(){ if (!cancelled) setLoadingSections(false); });
    return function(){ cancelled = true; };
  }
  useEffect(function(){
    return loadSections();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionDept]);

  async function saveSectionPrice(sectionId, price) {
    var key = 'sec:' + sectionId;
    setSavingKey(key);
    try {
      var res = await supabase.from('dish_catalogue_sections').update({ addon_price_per_pax: price }).eq('id', sectionId);
      if (res.error) throw res.error;
      setSections(function(prev){ return prev.map(function(s){ return s.id === sectionId ? { ...s, addon_price_per_pax: price } : s; }); });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  async function saveSectionMode(sectionId, mode) {
    var key = 'secmode:' + sectionId;
    setSavingKey(key);
    try {
      var res = await supabase.from('dish_catalogue_sections').update({ pricing_mode: mode }).eq('id', sectionId);
      if (res.error) throw res.error;
      setSections(function(prev){ return prev.map(function(s){ return s.id === sectionId ? { ...s, pricing_mode: mode } : s; }); });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  async function saveRatioDen(deptId, configKey, optionId, den) {
    var key = 'ratioden:' + deptId + ':' + configKey + ':' + optionId;
    setSavingKey(key);
    try {
      var res = await supabase.from('sales_config_options').update({ ratio_den: den })
        .eq('dept_id', deptId).eq('config_key', configKey).eq('option_id', optionId);
      if (res.error) throw res.error;
      var cfg = (DEPT_CONFIGS[deptId] || []).find(function(c){ return c.key === configKey; });
      if (cfg && cfg.ratios) {
        var row = cfg.ratios.find(function(o){ return o.id === optionId; });
        if (row) row.den = den;
      }
      forceTick(function(t){ return t + 1; });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  async function saveOptionPrice(deptId, configKey, optionId, price) {
    var key = 'opt:' + deptId + ':' + configKey + ':' + optionId;
    setSavingKey(key);
    try {
      var res = await supabase.from('sales_config_options').update({ price_per_pax: price })
        .eq('dept_id', deptId).eq('config_key', configKey).eq('option_id', optionId);
      if (res.error) throw res.error;
      var cfg = (DEPT_CONFIGS[deptId] || []).find(function(c){ return c.key === configKey; });
      if (cfg) {
        var list = cfg.type === 'ratio' ? cfg.ratios : cfg.options;
        var row = (list || []).find(function(o){ return o.id === optionId; });
        if (row) row.price_per_pax = price;
      }
      forceTick(function(t){ return t + 1; });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  async function saveDefPrice(deptId, configKey, price) {
    var key = 'def:' + deptId + ':' + configKey;
    setSavingKey(key);
    try {
      var res = await supabase.from('sales_config_defs').update({ price_per_pax: price })
        .eq('dept_id', deptId).eq('config_key', configKey);
      if (res.error) throw res.error;
      var cfg = (DEPT_CONFIGS[deptId] || []).find(function(c){ return c.key === configKey; });
      if (cfg) cfg.pricePerPax = price;
      forceTick(function(t){ return t + 1; });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  // ── Pricing mode (V95): flat vs per-pax, per priced row ──
  async function saveOptionMode(deptId, configKey, optionId, mode) {
    var key = 'optmode:' + deptId + ':' + configKey + ':' + optionId;
    setSavingKey(key);
    try {
      var res = await supabase.from('sales_config_options').update({ pricing_mode: mode })
        .eq('dept_id', deptId).eq('config_key', configKey).eq('option_id', optionId);
      if (res.error) throw res.error;
      var cfg = (DEPT_CONFIGS[deptId] || []).find(function(c){ return c.key === configKey; });
      if (cfg) {
        var list = cfg.type === 'ratio' ? cfg.ratios : cfg.options;
        var row = (list || []).find(function(o){ return o.id === optionId; });
        if (row) row.pricing_mode = mode;
      }
      forceTick(function(t){ return t + 1; });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  async function saveDefMode(deptId, configKey, mode) {
    var key = 'defmode:' + deptId + ':' + configKey;
    setSavingKey(key);
    try {
      var res = await supabase.from('sales_config_defs').update({ pricing_mode: mode })
        .eq('dept_id', deptId).eq('config_key', configKey);
      if (res.error) throw res.error;
      var cfg = (DEPT_CONFIGS[deptId] || []).find(function(c){ return c.key === configKey; });
      if (cfg) cfg.pricingMode = mode;
      forceTick(function(t){ return t + 1; });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  // ── Included-in-every-package (V95 follow-up) — config items only ──
  async function saveOptionIncluded(deptId, configKey, optionId, included) {
    var key = 'optinc:' + deptId + ':' + configKey + ':' + optionId;
    setSavingKey(key);
    try {
      var res = await supabase.from('sales_config_options').update({ is_included: included })
        .eq('dept_id', deptId).eq('config_key', configKey).eq('option_id', optionId);
      if (res.error) throw res.error;
      var cfg = (DEPT_CONFIGS[deptId] || []).find(function(c){ return c.key === configKey; });
      if (cfg) {
        var list = cfg.type === 'ratio' ? cfg.ratios : cfg.options;
        var row = (list || []).find(function(o){ return o.id === optionId; });
        if (row) row.is_included = included;
      }
      forceTick(function(t){ return t + 1; });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  async function saveDefIncluded(deptId, configKey, included) {
    var key = 'definc:' + deptId + ':' + configKey;
    setSavingKey(key);
    try {
      var res = await supabase.from('sales_config_defs').update({ is_included: included })
        .eq('dept_id', deptId).eq('config_key', configKey);
      if (res.error) throw res.error;
      var cfg = (DEPT_CONFIGS[deptId] || []).find(function(c){ return c.key === configKey; });
      if (cfg) cfg.isIncluded = included;
      forceTick(function(t){ return t + 1; });
    } catch (e) {
      setToast({ tone: 'danger', title: T2('Could not save'), body: String((e && e.message) || e) });
    } finally { setSavingKey(null); }
  }

  if (!isAdmin) {
    return <Placeholder icon="lock" title={T2('Admin only')}
      body={T2('Pricing configuration is restricted to admins.')} />;
  }

  // ── Kitchen: section tree (top-level + one level of subsections) ──
  var topSections = sections.filter(function(s){ return !s.parent_section_id; });
  var childrenOf = {};
  sections.forEach(function(s){ if (s.parent_section_id) { (childrenOf[s.parent_section_id] = childrenOf[s.parent_section_id] || []).push(s); } });

  // A dept with only a handful of plain sections (no subsections) and its own
  // configs: its section card joins the config cards' masonry at half width
  // instead of a full-width panel that is mostly empty.
  var smallSec = !!sectionDept && !loadingSections && topSections.length > 0 && topSections.length <= 4
    && topSections.every(function(sec){ return (childrenOf[sec.id] || []).length === 0; })
    && (DEPT_CONFIGS[activeDept] || []).length > 0;

  return (
    <div className="pc-root">
      <style>{PC_CSS}</style>
      {(function(){ var inTabRow = menuTabsSlot && !isTabletDown; var modeTabs = (
      <div style={{ display: 'inline-flex', borderRadius: 999, border: '1px solid ' + K.cardWarmLine, background: '#FFFFFF', padding: 3, gap: 2, marginBottom: inTabRow ? 0 : 16 }}>
        {[['addons', 'Add-on pricing'], ['budgets', 'Package budgets']].map(function(m){
          var on = mode === m[0];
          return (
            <button key={m[0]} onClick={function(){ setMode(m[0]); }}
              style={{ padding: '9px 16px', borderRadius: 999, border: 'none', cursor: 'pointer',
                fontFamily: K.fontBody, fontSize: 13, fontWeight: on ? 700 : 600,
                background: on ? K.brand : 'transparent', color: on ? '#FFFFFF' : K.textBody }}>
              {T2(m[1])}
            </button>
          );
        })}
      </div>
      ); return inTabRow ? createPortal(modeTabs, menuTabsSlot) : modeTabs; })()}

      {mode === 'budgets' ? (
        <PackageBudgetView lang={lang} currentUser={currentUser} editOverride={editOverride} />
      ) : (<>
      <div className="pc-depts" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {SALES_DEPTS.map(function(d){
          var on = activeDept === d.id;
          return (
            <button key={d.id} aria-pressed={on} onClick={function(e){
              setActiveDept(d.id);
              // phone strip scrolls sideways: bring the picked tab fully into view
              var el = e.currentTarget;
              if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
            }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '9px 16px', borderRadius: 999,
                fontFamily: K.fontBody, fontSize: 13, fontWeight: on ? 700 : 600, cursor: 'pointer',
                background: on ? K.brand : '#FFFFFF', color: on ? '#FFFFFF' : K.textBody,
                border: '1px solid ' + (on ? K.brand : K.cardWarmLine) }}>
              <Icon name={d.glyph} size={14} strokeWidth={1.9} />{T2(d.name)}
            </button>
          );
        })}
      </div>

      {loadError && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: K.dangerBg, border: '1px solid ' + K.dangerBorder, borderRadius: 14, padding: '10px 14px', marginBottom: 14, fontSize: 12.5, color: K.danger }}>
          <span style={{ flex: 1 }}>⚠ {T2(loadError)}</span>
          <button onClick={loadSections}
            style={{ padding: '6px 14px', borderRadius: 10, background: K.danger, border: 'none', color: '#fff', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            {T2('Retry')}
          </button>
        </div>
      )}

      {sectionDept && !smallSec && (
        loadingSections ? (
          <Placeholder icon="listCheck" title={T2('Loading…')} body={T2('Fetching catalogue sections.')} />
        ) : topSections.length === 0 ? (
          <Placeholder icon="listCheck" title={T2('No sections yet')} compact={(DEPT_CONFIGS[activeDept] || []).length > 0}
            body={T2('Add sections in Dish Library → Sections first, then set add-on pricing here.')} />
        ) : (
          <CardShell icon="listCheck" label={T2(SALES_DEPT_MAP[activeDept].name) + ' — ' + T2('add-on price per section')}>
            <div aria-hidden="true" style={{ height: 8 }} />
            {(function(){
              // Sections with subsections get their own row-block (header +
              // a mini-grid of just their children) so a group never shares a
              // row with an unrelated section — plain leaf sections still
              // pack 4-up together, but only with their own kind.
              var blocks = [];
              var leafBuffer = [];
              topSections.forEach(function(sec){
                var kids = childrenOf[sec.id] || [];
                if (kids.length === 0) { leafBuffer.push(sec); return; }
                if (leafBuffer.length) { blocks.push({ type: 'leaves', items: leafBuffer }); leafBuffer = []; }
                blocks.push({ type: 'group', parent: sec, kids: kids });
              });
              if (leafBuffer.length) blocks.push({ type: 'leaves', items: leafBuffer });

              return blocks.map(function(b, bi){
                if (b.type === 'leaves') {
                  return (
                    <div key={'l' + bi} className="pc-list" style={{ marginBottom: 12 }}><div className="pc-list-in">
                      {b.items.map(function(sec){
                        return <Chip key={sec.id} name={sec.name} value={sec.addon_price_per_pax} mode={sec.pricing_mode}
                          saving={savingKey === 'sec:' + sec.id} onSave={function(v){ saveSectionPrice(sec.id, v); }}
                          modeSaving={savingKey === 'secmode:' + sec.id} onModeChange={function(m){ saveSectionMode(sec.id, m); }} />;
                      })}
                    </div></div>
                  );
                }
                var collapsed = collapsedGroups.has(b.parent.id);
                return (
                  <div key={'g' + bi} className={'pc-list pc-group' + (collapsed ? '' : ' is-open')} style={{ marginBottom: 12 }}>
                    <div className="pc-ghead" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button onClick={function(){ toggleGroup(b.parent.id); }} title={collapsed ? T2('Expand') : T2('Collapse')}
                        style={{ width: 26, height: 26, borderRadius: 8, border: '1px solid ' + K.line, background: '#FFFFFF',
                          color: K.textMuted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}>
                        <Icon name={collapsed ? 'chevronR' : 'chevronD'} size={13} strokeWidth={2.2} />
                      </button>
                      <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, color: K.hdrTitle,
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={b.parent.name}>
                        {b.parent.name}
                        <span className="pc-gcount" style={{ marginLeft: 7, fontSize: 11, fontWeight: 600, color: K.textFaint }}>({b.kids.length})</span>
                      </span>
                      <PriceInput value={b.parent.addon_price_per_pax} saving={savingKey === 'sec:' + b.parent.id}
                        onSave={function(v){ saveSectionPrice(b.parent.id, v); }} mode={b.parent.pricing_mode} />
                      <ModeToggle mode={b.parent.pricing_mode} saving={savingKey === 'secmode:' + b.parent.id}
                        onChange={function(m){ saveSectionMode(b.parent.id, m); }} />
                    </div>
                    {!collapsed && (
                      <div className="pc-list-in">
                        {b.kids.map(function(k){
                          return <Chip key={k.id} name={k.name} value={k.addon_price_per_pax} mode={k.pricing_mode}
                            saving={savingKey === 'sec:' + k.id} onSave={function(v){ saveSectionPrice(k.id, v); }}
                            modeSaving={savingKey === 'secmode:' + k.id} onModeChange={function(m){ saveSectionMode(k.id, m); }} />;
                        })}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </CardShell>
        )
      )}

      {/* Every dept's own configs (Fruit Display, Glassware, Chef Ratio...)
          used to be hidden entirely for Kitchen/Beverage/Bakery/Fruits — this
          branch only ever ran for Service/Crockery/Transport, which have no
          dish catalogue of their own. They're real, already-populated configs,
          so show them alongside the catalogue-section pricing above rather
          than instead of it. */}
      {(function(){
        var configs = DEPT_CONFIGS[activeDept] || [];
        var deptMeta = SALES_DEPT_MAP[activeDept];
        if (configs.length === 0) {
          if (sectionDept) return null; // catalogue-section pricing above already covers this dept
          return <Placeholder icon="sliders" title={(deptMeta && T2(deptMeta.name)) + ' — ' + T2('no configs yet')}
            body={T2('This department has no configs set up to price.')} />;
        }
        return <div className="pc-cfgs">{smallSec && (
          <CardShell key="__sections" icon="listCheck" className="pc-cfg" count={topSections.length}
            label={T2(SALES_DEPT_MAP[activeDept].name) + ' — ' + T2('add-on price per section')}>
            <div className="pc-list"><div className="pc-list-in is-col">
              {topSections.map(function(sec){
                return <Chip key={sec.id} name={sec.name} value={sec.addon_price_per_pax} mode={sec.pricing_mode}
                  saving={savingKey === 'sec:' + sec.id} onSave={function(v){ saveSectionPrice(sec.id, v); }}
                  modeSaving={savingKey === 'secmode:' + sec.id} onModeChange={function(m){ saveSectionMode(sec.id, m); }} />;
              })}
            </div></div>
          </CardShell>
        )}{configs.map(function(cfg){
          var icon = TYPE_ICONS[cfg.type] || 'sliders';
          if (cfg.type === 'count') {
            return (
              <CardShell key={cfg.key} icon={icon} label={cfg.label} className="pc-cfg">
                <div className="pc-list">
                <Row name={T2('Per unit')} desc={T2('Extra charge for each unit above the base count.')} muted={!!cfg.isIncluded}>
                  <span className="pc-octl">
                    <IncludedToggle included={!!cfg.isIncluded} saving={savingKey === 'definc:' + activeDept + ':' + cfg.key}
                      onChange={function(v){ saveDefIncluded(activeDept, cfg.key, v); }} />
                    <PriceInput value={cfg.pricePerPax} saving={savingKey === 'def:' + activeDept + ':' + cfg.key}
                      disabled={!!cfg.isIncluded}
                      onSave={function(v){ saveDefPrice(activeDept, cfg.key, v); }} mode={cfg.pricingMode} />
                    <ModeToggle mode={cfg.pricingMode} saving={savingKey === 'defmode:' + activeDept + ':' + cfg.key}
                      onChange={function(m){ saveDefMode(activeDept, cfg.key, m); }} />
                  </span>
                </Row>
                </div>
              </CardShell>
            );
          }
          var list = cfg.type === 'ratio' ? (cfg.ratios || []) : (cfg.options || []);
          return (
            <CardShell key={cfg.key} icon={icon} label={cfg.label} className="pc-cfg" count={list.length || null}>
              {list.length === 0 ? (
                <div style={{ fontSize: 12.5, color: K.textFaint, padding: '4px 2px 10px' }}>{T2('No options set up yet.')}</div>
              ) : <div className="pc-list">{list.map(function(opt){
                var name = cfg.type === 'ratio' ? opt.label : opt.name;
                var desc = cfg.type === 'ratio' ? null : opt.desc;
                return (
                  <Row key={opt.id} name={name} desc={desc} muted={!!opt.is_included}>
                    <span className="pc-octl">
                      <IncludedToggle included={!!opt.is_included} saving={savingKey === 'optinc:' + activeDept + ':' + cfg.key + ':' + opt.id}
                        onChange={function(v){ saveOptionIncluded(activeDept, cfg.key, opt.id, v); }} />
                      {cfg.type === 'ratio' && (
                        <RatioInput value={opt.den} saving={savingKey === 'ratioden:' + activeDept + ':' + cfg.key + ':' + opt.id}
                          onSave={function(v){ saveRatioDen(activeDept, cfg.key, opt.id, v); }} />
                      )}
                      <PriceInput value={opt.price_per_pax} saving={savingKey === 'opt:' + activeDept + ':' + cfg.key + ':' + opt.id}
                        disabled={!!opt.is_included}
                        onSave={function(v){ saveOptionPrice(activeDept, cfg.key, opt.id, v); }} mode={opt.pricing_mode} />
                      <ModeToggle mode={opt.pricing_mode} saving={savingKey === 'optmode:' + activeDept + ':' + cfg.key + ':' + opt.id}
                        onChange={function(m){ saveOptionMode(activeDept, cfg.key, opt.id, m); }} />
                    </span>
                  </Row>
                );
              })}</div>}
            </CardShell>
          );
        })}</div>;
      })()}

      <KToast open={!!toast} toneName={toast && toast.tone} title={toast && toast.title}
        body={toast && toast.body} onClose={function(){ setToast(null); }} />
      </>)}
    </div>
  );
}

export default PricingConfigView;
export { PricingConfigView };
