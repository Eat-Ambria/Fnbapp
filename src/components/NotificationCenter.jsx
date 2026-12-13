// Ambria FnB — Kitchen notification bell (V92)
// In-app notifications (bell + loud chime, realtime via `notifications` table)
// and web push registration (so a closed/backgrounded tab still gets a
// system notification — see src/sw.js's `push` handler and the
// supabase/functions/send-push edge function that fans a row out to every
// subscribed device). Self-contained: renders nothing for a non-kitchen
// currentUser, so it's safe to drop into any header.
// Place in: src/components/NotificationCenter.jsx

import React, { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { K, tone } from '../utils/theme.js';
import { Icon } from './Icons.jsx';
import { supabase } from '../lib/supabase.js';
import { dbSubscribe, dbRpc } from '../lib/db.js';

// Gates the bell, the 'kitchen' notification match, and push-subscription
// registration — admin included (not just head_chef/section_*) so admin sees
// and gets pushed the same FP-released/changed alerts kitchen stations do.
// The send-push edge function (supabase/functions/send-push/index.ts) mirrors
// this same role set server-side for the actual push fan-out — keep both in
// sync by hand, there's no shared import across the client/edge-function boundary.
export function isKitchenRole(currentUser) {
  if (!currentUser || !currentUser.role) return false;
  return currentUser.role === 'head_chef' || currentUser.role === 'admin' || currentUser.role.startsWith('section_');
}
function staffIdOf(currentUser) {
  return (currentUser && (currentUser.staff_id || currentUser.staffListId || currentUser.id)) || null;
}

// Push subscriptions need the VAPID public key as a raw Uint8Array, not the
// base64url string web-push/the browser APIs exchange it as.
function urlBase64ToUint8Array(base64String) {
  var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  var raw = window.atob(base64);
  var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// One shared, lazily-created AudioContext (reused across chimes, same reason
// EventDayTab's overtime siren keeps a single module-level context) — a fresh
// AudioContext created outside a user gesture can start "suspended" in some
// browsers, while a context that's already running stays running.
var _chimeCtx = null;
function playChime() {
  try {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!_chimeCtx) _chimeCtx = new Ctx();
    if (_chimeCtx.state === 'suspended') _chimeCtx.resume();
    var ctx = _chimeCtx;
    // Bright two-note "ding-dong", loud enough to cut through a kitchen —
    // deliberately NOT a loop (that's the overtime siren's job elsewhere).
    [880, 1320].forEach(function (freq, i) {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      var start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.4, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(start); osc.stop(start + 0.55);
    });
  } catch (e) {}
}

// "FP released: VBG" -> kind "FP released", subject "VBG". A title with no
// short "kind: " prefix is shown whole as the subject. Display-only.
function splitTitle(t) {
  var s = String(t || '');
  var i = s.indexOf(': ');
  if (i > 0 && i <= 48) return { kind: s.slice(0, i), subject: s.slice(i + 2) };
  return { kind: null, subject: s };
}
function kindLook(kind, title) {
  var k = String(kind || title || '').toLowerCase();
  if (/chang|update|last-minute|edit/.test(k)) return { tone: 'warn', icon: 'alert' };
  if (/releas|sent|final/.test(k)) return { tone: 'brand', icon: 'fileText' };
  return { tone: 'idle', icon: 'bell' };
}

function timeAgo(iso) {
  if (!iso) return '';
  var ms = Date.now() - new Date(iso).getTime();
  var min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + 'm ago';
  var hr = Math.floor(min / 60);
  if (hr < 24) return hr + 'h ago';
  return Math.floor(hr / 24) + 'd ago';
}

export function NotificationCenter({ currentUser, T2 = function (s) { return s; }, onOpenEvent }) {
  var isKitchen = isKitchenRole(currentUser);
  var myId = staffIdOf(currentUser);
  var [items, setItems] = useState([]);
  var [open, setOpen] = useState(false);
  // Anchor coords for the portaled panel below — some headers this bell sits
  // in (the section-tablet plate) clip their own content with overflow:hidden
  // for a decorative border-radius, which silently clipped the dropdown to a
  // sliver when it rendered inline. Portaled to <body> and positioned fixed
  // instead, same escape-hatch KModal/KToast already use for this class of bug.
  var [panelPos, setPanelPos] = useState(null); // { top, right } in viewport px
  var btnRef = useRef(null);
  var panelRef = useRef(null);

  function matchesMe(row) {
    if (row.target_staff_id) return row.target_staff_id === myId;
    if (row.target_role === 'kitchen') return isKitchen;
    return false;
  }
  function isUnread(row) {
    return !(Array.isArray(row.read_by) && myId && row.read_by.indexOf(myId) >= 0);
  }

  // ── Web push registration. ──
  // 'needs-action': permission is still default and nothing has asked for it
  // via an actual click — most browsers silently swallow
  // Notification.requestPermission() when it isn't called from a direct user
  // gesture, so the boot-time effect below only auto-completes a subscription
  // that's already granted; anything short of that surfaces a button instead
  // of silently doing nothing.
  var [pushStatus, setPushStatus] = useState('idle'); // idle|subscribed|needs-action|denied|unsupported
  function ensurePushSubscription(fromClick) {
    if (!isKitchen || !currentUser) return Promise.resolve();
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { setPushStatus('unsupported'); return Promise.resolve(); }
    var vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
    if (!vapidKey) { setPushStatus('unsupported'); return Promise.resolve(); }
    return (async function () {
      try {
        if (Notification.permission === 'denied') { setPushStatus('denied'); return; }
        var reg = await navigator.serviceWorker.ready;
        var sub = await reg.pushManager.getSubscription();
        if (!sub) {
          if (!fromClick && Notification.permission !== 'granted') { setPushStatus('needs-action'); return; }
          var perm = await Notification.requestPermission();
          if (perm === 'denied') { setPushStatus('denied'); return; }
          if (perm !== 'granted') { setPushStatus('needs-action'); return; }
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          });
        }
        var json = sub.toJSON();
        await supabase.from('push_subscriptions').upsert({
          endpoint: json.endpoint,
          staff_id: myId,
          role: currentUser.role || null,
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
          user_agent: navigator.userAgent,
        }, { onConflict: 'endpoint' });
        setPushStatus('subscribed');
      } catch (e) {
        console.error('[NotificationCenter] push subscribe failed:', e);
        setPushStatus('needs-action');
      }
    })();
  }
  useEffect(function () {
    ensurePushSubscription(false);
    // eslint-disable-next-line
  }, [isKitchen, myId]);

  // ── Load recent + listen live. ──
  useEffect(function () {
    if (!isKitchen) return;
    var cancelled = false;
    (async function () {
      var res = await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(30);
      if (!cancelled && !res.error) setItems((res.data || []).filter(matchesMe));
    })();
    var unsub = dbSubscribe('notifications', function (payload) {
      if (payload.eventType === 'INSERT') {
        if (!matchesMe(payload.new)) return;
        setItems(function (prev) { return [payload.new].concat(prev).slice(0, 30); });
        playChime();
      } else if (payload.eventType === 'UPDATE') {
        setItems(function (prev) { return prev.map(function (x) { return x.id === payload.new.id ? payload.new : x; }); });
      }
    });
    return function () { cancelled = true; unsub(); };
    // eslint-disable-next-line
  }, [isKitchen, myId]);

  // ── Position the portaled panel against the bell, and close on outside
  //    click/scroll (fixed-position coords go stale the moment the page under
  //    it scrolls, same as any anchored popover). ──
  useEffect(function () {
    if (!open) return;
    function place() {
      if (!btnRef.current) return;
      var r = btnRef.current.getBoundingClientRect();
      var margin = 12;
      // A fixed 340px panel positioned by `right` alone (no clamp) ran its
      // left edge straight off a phone's screen — the bell sits near the
      // left on a narrow header, so `right` computed from it is huge.
      var width = Math.min(380, window.innerWidth - margin * 2);
      var right = window.innerWidth - r.right;
      var maxRight = window.innerWidth - width - margin;
      if (right > maxRight) right = maxRight;
      if (right < margin) right = margin;
      // The bell now also lives at the BOTTOM of the sidebar — opening
      // downward unconditionally (the only direction this ever supported)
      // pushed the panel off the bottom of the screen from there. Open
      // whichever side has more room, and cap height to what's actually
      // available so it's never cut off on the chosen side either.
      var spaceBelow = window.innerHeight - r.bottom - margin;
      var spaceAbove = r.top - margin;
      var openDown = spaceBelow >= Math.min(480, spaceAbove) || spaceBelow >= spaceAbove;
      var maxHeight = Math.min(480, openDown ? spaceBelow : spaceAbove);
      setPanelPos(openDown
        ? { top: r.bottom + 8, right: right, width: width, maxHeight: maxHeight }
        : { bottom: window.innerHeight - r.top + 8, right: right, width: width, maxHeight: maxHeight });
    }
    place();
    function onDown(e) {
      if (btnRef.current && btnRef.current.contains(e.target)) return;
      if (panelRef.current && panelRef.current.contains(e.target)) return;
      setOpen(false);
    }
    // Scrolling the panel's own notification list (it's overflowY:auto)
    // dispatches a capture-phase scroll event too — ignore it, only close
    // on a scroll of the page underneath.
    function onScroll(e) { if (panelRef.current && panelRef.current.contains(e.target)) return; setOpen(false); }
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return function () {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  if (!isKitchen) return null;

  var unread = items.filter(isUnread);

  // Both of these used to read_by.concat([myId]) client-side and write the
  // whole array back — two admins marking the same notification read close
  // together could have one's marker silently overwritten by the other's
  // write. notif_mark_read does the append AND the "already marked?" check
  // in one atomic UPDATE server-side, so there's no read-then-write gap for
  // a concurrent mark to land in. The local optimistic update below is just
  // for instant UI feedback — the realtime UPDATE subscription above
  // reconciles it with the server's authoritative value either way.
  async function markRead(row) {
    if (!myId || !isUnread(row)) return;
    setItems(function (prev) { return prev.map(function (x) { return x.id === row.id ? { ...x, read_by: (Array.isArray(x.read_by) ? x.read_by : []).concat([myId]) } : x; }); });
    try { await dbRpc('notif_mark_read', { p_ids: [row.id], p_staff_id: myId }); } catch (e) {
      console.error('[NotificationCenter] markRead failed:', e);
      // A non-retryable failure (dbRpc already queued a genuine offline one)
      // used to leave the bell showing "read" forever with no server write
      // behind it, and no way to tell short of a reload. Revert so the badge
      // count stays honest and the item is still tappable to retry.
      setItems(function (prev) { return prev.map(function (x) { return x.id === row.id ? row : x; }); });
    }
  }
  async function markAllRead() {
    var toMark = unread;
    if (!myId || toMark.length === 0) return;
    setItems(function (prev) { return prev.map(function (x) { return isUnread(x) ? { ...x, read_by: (Array.isArray(x.read_by) ? x.read_by : []).concat([myId]) } : x; }); });
    try { await dbRpc('notif_mark_read', { p_ids: toMark.map(function (row) { return row.id; }), p_staff_id: myId }); } catch (e) {
      console.error('[NotificationCenter] markAllRead failed:', e);
      var revertIds = {}; toMark.forEach(function (row) { revertIds[row.id] = row; });
      setItems(function (prev) { return prev.map(function (x) { return revertIds[x.id] ? revertIds[x.id] : x; }); });
    }
  }

  return (
    <div ref={btnRef} style={{ position: "relative", flexShrink: 0 }}>
      <button className="ash-iconbtn kh-rip" onClick={function () { setOpen(function (v) { return !v; }); }}
        title={unread.length > 0 ? (unread.length + ' ' + T2('unread notification(s)')) : T2('No new notifications')}
        style={{ position: "relative", width: 38, height: 38, borderRadius: 10, background: K.surface, border: "1px solid " + K.line, color: K.textMuted, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0 }}>
        <Icon name="bell" size={17} />
        {unread.length > 0 && (
          <span style={{ position: "absolute", top: 3, right: 3, minWidth: 15, height: 15, padding: "0 3px", borderRadius: 999, background: K.danger, color: "#fff", fontSize: 9.5, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", border: "2px solid " + K.surface }}>
            {unread.length > 9 ? '9+' : unread.length}
          </span>
        )}
      </button>

      {open && panelPos && createPortal(
        <div ref={panelRef} className="nc-panel" style={{ position: "fixed", top: panelPos.top, bottom: panelPos.bottom, right: panelPos.right, width: panelPos.width, maxHeight: panelPos.maxHeight, overflowY: "auto", background: K.surface, border: "1px solid " + K.line, borderRadius: 18, boxShadow: K.shadowLift, zIndex: 10002, fontFamily: K.fontBody }}>
          <style>{
            '.nc-row{transition:background .12s ease}' +
            '.nc-row:hover,.nc-row:focus-visible{background:' + K.brandSoft + ' !important;outline:none}' +
            '.nc-mark:hover{background:' + K.brandBg + ' !important}' +
            '.nc-panel{scrollbar-width:thin;scrollbar-color:' + K.lineStrong + ' transparent}'
          }</style>
          {/* Header — stays put while the list scrolls */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "14px 16px 13px", borderBottom: "1px solid " + K.line, position: "sticky", top: 0, zIndex: 1, background: K.surface }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              <span style={{ width: 32, height: 32, borderRadius: 10, background: K.brandBg, color: K.brand, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Icon name="bell" size={16} strokeWidth={1.9} />
              </span>
              <span style={{ fontSize: 15, fontWeight: 700, color: K.text }}>{T2("Notifications")}</span>
              {unread.length > 0 && (
                <span style={{ fontSize: 11.5, fontWeight: 800, padding: "2px 8px", borderRadius: 999, background: K.brand, color: "#fff", fontVariantNumeric: "tabular-nums" }}>{unread.length}</span>
              )}
            </div>
            {unread.length > 0 && (
              <button onClick={markAllRead} className="nc-mark"
                style={{ border: "1px solid " + K.brandBorder, background: K.brandSoft, color: K.brand, fontSize: 12, fontWeight: 700, cursor: "pointer", padding: "6px 11px", borderRadius: 999, display: "inline-flex", alignItems: "center", gap: 5, fontFamily: K.fontBody, flexShrink: 0 }}>
                <Icon name="check" size={13} strokeWidth={2.4} />{T2("Mark all read")}
              </button>
            )}
          </div>
          {(pushStatus === 'needs-action' || pushStatus === 'denied') && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "12px 12px 4px", padding: "10px 12px", borderRadius: 12, border: "1px solid " + K.brandBorder, background: K.brandSoft }}>
              <Icon name="bell" size={15} color={K.brand} />
              <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: K.textBody, lineHeight: 1.45 }}>
                {pushStatus === 'denied'
                  ? T2("Notifications are blocked for this site — enable them in your browser's site settings to get alerts when the app is closed.")
                  : T2("Get notified even when this tab is closed.")}
              </div>
              {pushStatus === 'needs-action' && (
                <button onClick={function () { ensurePushSubscription(true); }}
                  style={{ flexShrink: 0, border: "none", borderRadius: 999, background: K.brand, color: "#fff", fontSize: 12, fontWeight: 700, padding: "7px 13px", cursor: "pointer", fontFamily: K.fontBody }}>
                  {T2("Enable")}
                </button>
              )}
            </div>
          )}
          {unread.length === 0 ? (
            <div style={{ padding: "34px 16px 36px", textAlign: "center" }}>
              <div style={{ width: 46, height: 46, borderRadius: "50%", background: K.okBg, color: K.ok, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 10px" }}>
                <Icon name="check" size={22} strokeWidth={2.2} />
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: K.textBody }}>{T2("You're all caught up.")}</div>
            </div>
          ) : (
            // Read notifications drop off the list entirely rather than
            // sticking around greyed out — this panel is a to-do list of
            // what's new, not a permanent log.
            <div style={{ padding: "6px 0" }}>
              {unread.map(function (row) {
                var parts = splitTitle(row.title);
                var look = kindLook(parts.kind, row.title);
                var t = tone(look.tone);
                var opens = !!(row.event_id && onOpenEvent);
                return (
                  <div key={row.id} className="nc-row" role="button" tabIndex={0}
                    title={row.title}
                    onClick={function () {
                      markRead(row);
                      if (row.event_id && onOpenEvent) { onOpenEvent(row.event_id); setOpen(false); }
                    }}
                    onKeyDown={function (e) {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      markRead(row);
                      if (row.event_id && onOpenEvent) { onOpenEvent(row.event_id); setOpen(false); }
                    }}
                    style={{ padding: "11px 14px 11px 16px", cursor: "pointer", background: K.surface, display: "flex", gap: 12, alignItems: "flex-start", borderBottom: "1px solid " + K.lineSoft }}>
                    <span style={{ position: "relative", width: 36, height: 36, borderRadius: 11, background: t.bg, color: t.fg, border: "1px solid " + t.border, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <Icon name={look.icon} size={17} strokeWidth={1.9} />
                      <span style={{ position: "absolute", top: -3, right: -3, width: 9, height: 9, borderRadius: "50%", background: K.brand, border: "2px solid " + K.surface }} />
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 2 }}>
                        <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: "0.6px", textTransform: "uppercase", color: parts.kind ? t.fg : K.textFaint, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{parts.kind || T2("Notification")}</span>
                        <span style={{ fontSize: 11.5, color: K.textFaint, whiteSpace: "nowrap", flexShrink: 0 }}>{timeAgo(row.created_at)}</span>
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: K.text, lineHeight: 1.3, overflowWrap: "anywhere" }}>{parts.subject}</div>
                      {row.body && <div style={{ fontSize: 12.5, color: K.textMuted, marginTop: 2, lineHeight: 1.4 }}>{row.body}</div>}
                    </div>
                    {opens && (
                      <span style={{ color: K.textFaint, display: "flex", alignSelf: "center", flexShrink: 0 }}><Icon name="chevronR" size={16} strokeWidth={2} /></span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}

export default NotificationCenter;
