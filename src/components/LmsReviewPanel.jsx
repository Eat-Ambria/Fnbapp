// Ambria FnB — LMS Sync Review Panel (Admin only)
// Surfaces lms-sync's own "needs a human" flags (lms_sync_review table) and
// the pre-existing lms_missing_since signal, so a sync anomaly actually
// reaches someone instead of sitting in Supabase Edge Function logs nobody
// watches -- exactly why the 2026-11-15 double-tombstone incident (contract
// 00589 and 25 siblings, see supabase/migrations/20261220000000_lms_sync_review.sql)
// went unnoticed for over a month despite already being logged the whole
// time. Opened from an amber banner/chip in BookedFunctionsView and
// Dashboard — see those files' own changes.
import React, { useState, useEffect, useCallback } from "react";
import { C } from '../data/constants.js';
import { T } from '../data/translations.js';
import { supabase } from '../lib/supabase.js';
import { dbSubscribe, dbUpdate } from '../lib/db.js';

function currentUserId(currentUser) {
  return (currentUser && (currentUser.staff_id || currentUser.id)) || null;
}

async function fetchChildCounts(ids) {
  // One pair of count queries per id rather than a single grouped query --
  // Supabase's JS client has no groupBy/count-per-key shorthand, and this
  // panel only ever deals with a handful of flagged ids at a time (a sync
  // anomaly is the exception, not the norm), so the simpler per-id shape is
  // fine here.
  var map = {};
  await Promise.all(ids.map(async function (id) {
    var [itemsRes, fpRes, eventRes] = await Promise.all([
      supabase.from('event_items').select('event_id', { count: 'exact', head: true }).eq('event_id', id),
      supabase.from('event_function_plans').select('event_id, locked, sent_to_kitchen').eq('event_id', id),
      supabase.from('events').select('id, guest, date, venue, pax, is_deleted').eq('id', id).maybeSingle(),
    ]);
    map[id] = {
      itemsCount: itemsRes.count || 0,
      fpCount: (fpRes.data || []).length,
      fpSent: (fpRes.data || []).some(function (r) { return r.sent_to_kitchen; }),
      event: eventRes.data || null,
    };
  }));
  return map;
}

export function LmsReviewPanel({ lang = "en", currentUser = null, onClose }) {
  var T2 = function (s) { return T(s, lang); };
  var [reviewRows, setReviewRows] = useState([]);
  var [missingRows, setMissingRows] = useState([]);
  var [childData, setChildData] = useState({});
  var [loading, setLoading] = useState(true);
  // Only gates the initial full-panel "Loading…" placeholder — once the
  // first load lands, a background refresh (see the throttled
  // events/lms_sync_review subscription below) updates the rows in place
  // instead of blanking the whole list back to "Loading…" every time, which
  // is what made this panel visually unusable while an LMS sync run was
  // actively touching many event rows in quick succession.
  var [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  var [busyId, setBusyId] = useState(null); // event or review-row id currently being acted on
  var [collapsedMissing, setCollapsedMissing] = useState(true);

  var load = useCallback(async function () {
    setLoading(true);
    try {
      var [reviewRes, missingRes] = await Promise.all([
        supabase.from('lms_sync_review').select('*').eq('status', 'open').order('first_seen_at', { ascending: false }),
        supabase.from('events').select('id, guest, date, venue, pax, lms_missing_since')
          .or('is_deleted.is.null,is_deleted.eq.false').not('lms_missing_since', 'is', null)
          .order('lms_missing_since', { ascending: false }),
      ]);
      var rRows = reviewRes.data || [];
      var mRows = missingRes.data || [];
      setReviewRows(rRows);
      setMissingRows(mRows);
      var allIds = new Set();
      rRows.forEach(function (r) { (r.event_ids || []).forEach(function (id) { allIds.add(id); }); });
      mRows.forEach(function (r) { allIds.add(r.id); });
      setChildData(await fetchChildCounts(Array.from(allIds)));
    } catch (e) {
      console.error('[LmsReviewPanel] load failed:', e);
    } finally {
      setLoading(false);
      setHasLoadedOnce(true);
    }
  }, []);

  useEffect(function () { load(); }, [load]);
  useEffect(function () {
    // dbSubscribe('events', ...) has no row filter -- it fires for EVERY
    // insert/update/delete on the whole events table, not just the ones
    // this panel cares about. An active lms-sync run can touch dozens of
    // event rows within a second or two, so calling load() straight from
    // the callback reloaded (and, before the hasLoadedOnce change above,
    // visually blanked) this panel many times a second. Throttle to at
    // most one reload per second: the first trigger in a quiet period
    // runs immediately, any triggers that land during the cooldown
    // collapse into a single trailing reload instead of one each.
    var cooling = null;
    var pending = false;
    function throttledLoad() {
      if (cooling) { pending = true; return; }
      load();
      cooling = setTimeout(function () {
        cooling = null;
        if (pending) { pending = false; throttledLoad(); }
      }, 1000);
    }
    var u1 = dbSubscribe('lms_sync_review', throttledLoad);
    var u2 = dbSubscribe('events', throttledLoad);
    return function () { clearTimeout(cooling); u1(); u2(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function restore(eventId, reviewRowId, siblingIds) {
    // A tombstoned_target/live_in_lms_but_deleted flag's event_ids can hold
    // BOTH a still-active sibling (the one that actually kept the real
    // data, since migration was deliberately skipped) and a tombstoned one
    // (often an empty/fresh duplicate) -- restoring the wrong side creates
    // two simultaneously-active rows for the same real-world function
    // (duplicate in Booked Functions/Dashboard/Kitchen, double-counted
    // pax). The per-id item/FP counts above are the real signal; this is
    // just a last-chance guard against a careless click.
    var activeSibling = (siblingIds || []).filter(function (id) { return id !== eventId; })
      .find(function (id) { return childData[id] && childData[id].event && childData[id].event.is_deleted === false; });
    if (activeSibling && !window.confirm(
      T2("Another id for this same function (") + activeSibling + T2(") is already active. Restoring this one too will create a DUPLICATE entry — continue anyway?")
    )) return;
    setBusyId(eventId);
    try {
      await dbUpdate('events', { id: eventId, is_deleted: false });
      if (reviewRowId) {
        await dbUpdate('lms_sync_review', { id: reviewRowId, status: 'resolved', resolved_by: currentUserId(currentUser), resolved_at: new Date().toISOString() });
      }
      await load();
    } catch (e) {
      alert(T2("Couldn't restore this function: ") + (e.message || e));
    } finally {
      setBusyId(null);
    }
  }

  async function dismiss(reviewRowId) {
    setBusyId(reviewRowId);
    try {
      await dbUpdate('lms_sync_review', { id: reviewRowId, status: 'dismissed', resolved_by: currentUserId(currentUser), resolved_at: new Date().toISOString() });
      await load();
    } catch (e) {
      alert(T2("Couldn't dismiss this item: ") + (e.message || e));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmCancelled(eventId) {
    if (!window.confirm(T2("Mark this function as cancelled and remove it from Booked Functions?"))) return;
    setBusyId(eventId);
    try {
      await dbUpdate('events', { id: eventId, is_deleted: true, deleted_by: currentUserId(currentUser) });
      await load();
    } catch (e) {
      alert(T2("Couldn't delete this function: ") + (e.message || e));
    } finally {
      setBusyId(null);
    }
  }

  // The only other way this flag clears is lms-sync itself seeing the
  // function again in a later fetch (index.ts sets lms_missing_since back
  // to null the moment it reappears) -- fine for a transient truncation/
  // visibility blip, but a function genuinely outside the sync's own fetch
  // window (too far out, or whatever else keeps it from ever showing up
  // again) would otherwise sit here forever with no way to clear it short
  // of actually deleting it. This is the human's own "I checked, it's
  // real" call — the direct counterpart to tombstonedRows' "Keep deleted".
  async function confirmStillActive(eventId) {
    setBusyId(eventId);
    try {
      await dbUpdate('events', { id: eventId, lms_missing_since: null });
      await load();
    } catch (e) {
      alert(T2("Couldn't clear this flag: ") + (e.message || e));
    } finally {
      setBusyId(null);
    }
  }

  var tombstonedRows = reviewRows.filter(function (r) { return r.kind === 'tombstoned_target' || r.kind === 'live_in_lms_but_deleted'; });
  var infoRows = reviewRows.filter(function (r) { return r.kind === 'id_change_unmigrated' || r.kind === 'migration_incomplete'; });
  var totalCount = tombstonedRows.length + missingRows.length + infoRows.length;

  function Row({ children }) {
    return <div style={{ padding: "12px 14px", borderRadius: 10, border: "1px solid " + C.border, background: C.surface, marginBottom: 8 }}>{children}</div>;
  }
  function Pill({ label, color, bg, border }) {
    return <span style={{ fontSize: 10.5, fontWeight: 700, padding: "2px 8px", borderRadius: 999, color: color, background: bg, border: "1px solid " + border, marginRight: 6 }}>{label}</span>;
  }
  function ActionBtn({ label, onClick, danger, disabled }) {
    return (
      <button onClick={onClick} disabled={disabled}
        style={{ padding: "5px 11px", borderRadius: 7, fontSize: 11.5, fontWeight: 700, cursor: disabled ? "wait" : "pointer",
          background: danger ? C.redBg : C.greenBg, color: danger ? C.red : C.green, border: "1px solid " + (danger ? C.redBorder : C.greenBorder) }}>
        {label}
      </button>
    );
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 200, background: "rgba(17,28,51,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onClick={function (e) { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ width: "100%", maxWidth: 760, maxHeight: "85vh", display: "flex", flexDirection: "column",
        background: C.bg, borderRadius: 16, border: "1px solid " + C.border, boxShadow: "0 20px 60px rgba(17,28,51,.3)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "14px 18px", borderBottom: "1px solid " + C.border, background: C.surface }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: C.text }}>⚠ {T2("LMS sync — needs review")}</div>
            <div style={{ fontSize: 11.5, color: C.muted, marginTop: 2 }}>
              {T2("Functions the sync couldn't confidently handle on its own — your call, not an auto-fix.")}
            </div>
          </div>
          <button onClick={onClose} style={{ width: 32, height: 32, borderRadius: 8, border: "1px solid " + C.border, background: C.bg, cursor: "pointer", fontSize: 15, color: C.muted }}>✕</button>
        </div>

        <div style={{ overflowY: "auto", padding: 16 }}>
          {loading && !hasLoadedOnce && <div style={{ textAlign: "center", color: C.muted, fontSize: 13, padding: 20 }}>{T2("Loading…")}</div>}

          {hasLoadedOnce && totalCount === 0 && (
            <div style={{ textAlign: "center", color: C.muted, fontSize: 13, padding: 30 }}>
              ✓ {T2("Nothing needs review right now.")}
            </div>
          )}

          {hasLoadedOnce && tombstonedRows.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.text, marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.3 }}>
                {T2("Hidden: in LMS but deleted here")} ({tombstonedRows.length})
              </div>
              {tombstonedRows.map(function (r) {
                return (
                  <Row key={r.id}>
                    <div style={{ display: "flex", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                      <Pill label={r.lms_contract ? ("#" + r.lms_contract) : r.kind} color={C.amber} bg={C.amberBg} border={C.amberBorder} />
                      <span style={{ fontSize: 11, color: C.muted }}>
                        {T2("First seen")} {new Date(r.first_seen_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                      </span>
                    </div>
                    {(r.event_ids || []).map(function (id) {
                      var cd = childData[id];
                      var ev = cd && cd.event;
                      if (!ev) return null;
                      return (
                        <div key={id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0", fontSize: 12.5 }}>
                          <span style={{ flex: 1, color: C.text }}>
                            {ev.guest || id} · {ev.venue || '—'} · {ev.pax || 0} pax · {ev.date}
                            {ev.is_deleted
                              ? <span style={{ color: C.red, marginLeft: 6 }}>({T2("deleted")})</span>
                              : <span style={{ color: C.green, marginLeft: 6 }}>({T2("active")})</span>}
                          </span>
                          <span style={{ fontSize: 11, color: C.muted }}>
                            {cd.itemsCount} {T2("items")}{cd.fpCount > 0 ? (', FP' + (cd.fpSent ? ' sent' : '')) : ''}
                          </span>
                          {ev.is_deleted && (
                            <ActionBtn label={T2("Restore")} disabled={busyId === id} onClick={function () { restore(id, r.id, r.event_ids); }} />
                          )}
                        </div>
                      );
                    })}
                    <div style={{ marginTop: 6 }}>
                      <ActionBtn label={T2("Keep deleted")} danger disabled={busyId === r.id} onClick={function () { dismiss(r.id); }} />
                    </div>
                  </Row>
                );
              })}
            </div>
          )}

          {hasLoadedOnce && missingRows.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, cursor: "pointer" }}
                onClick={function () { setCollapsedMissing(function (c) { return !c; }); }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: C.text, textTransform: "uppercase", letterSpacing: 0.3 }}>
                  {T2("Possibly cancelled (missing from an LMS fetch)")} ({missingRows.length})
                </span>
                <span style={{ fontSize: 11, color: C.muted }}>{collapsedMissing ? T2("show") : T2("hide")}</span>
              </div>
              {!collapsedMissing && missingRows.map(function (ev) {
                var cd = childData[ev.id] || {};
                return (
                  <Row key={ev.id}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5 }}>
                      <span style={{ flex: 1, color: C.text }}>
                        {ev.guest || ev.id} · {ev.venue || '—'} · {ev.pax || 0} pax · {ev.date}
                        {cd.itemsCount > 0 && <Pill label={cd.itemsCount + " " + T2("items")} color={C.blue} bg={C.blueBg} border={C.blueBorder} />}
                      </span>
                      <span style={{ fontSize: 11, color: C.muted }}>
                        {T2("since")} {new Date(ev.lms_missing_since).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}
                      </span>
                      <ActionBtn label={T2("Still active, keep")} disabled={busyId === ev.id} onClick={function () { confirmStillActive(ev.id); }} />
                      <ActionBtn label={T2("Confirm cancelled, delete")} danger disabled={busyId === ev.id} onClick={function () { confirmCancelled(ev.id); }} />
                    </div>
                  </Row>
                );
              })}
            </div>
          )}

          {hasLoadedOnce && infoRows.length > 0 && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: C.text, marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.3 }}>
                {T2("Id changes not auto-migrated")} ({infoRows.length})
              </div>
              {infoRows.map(function (r) {
                return (
                  <Row key={r.id}>
                    <div style={{ fontSize: 12.5, color: C.text, marginBottom: 4 }}>
                      {r.kind === 'migration_incomplete' ? T2("Migration incomplete") : T2("Ambiguous id change")} — {T2("contract")} {r.lms_contract || '—'}
                    </div>
                    <div style={{ fontSize: 11, color: C.muted, marginBottom: 6 }}>
                      {JSON.stringify(r.details)}
                    </div>
                    <ActionBtn label={T2("Dismiss")} danger disabled={busyId === r.id} onClick={function () { dismiss(r.id); }} />
                  </Row>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
