import { supabase } from './supabase.js'
import { enqueue } from './offlineQueue.js'

// Versioned cache key for staff busts old cached data on deploy. Bumped to
// v12 for the move to real Supabase Auth: staff.pin no longer exists as a
// column at all (the PIN lives in auth.users' password hash now, see the
// auth+RLS migration) and rows gained auth_user_id instead -- an offline
// boot falling back to an older cached shape should start clean rather than
// mixing an obsolete pin/pin_changed_at field into the merged staff list.
function cacheKey(table) {
  return table === 'staff' ? 'ambria_empdb_v12' : 'ambria_' + table;
}

// A write that fails because the device is offline is RETRYABLE -- queuing it
// for replay is correct, and the whole point of the offline queue. A write
// that fails because Supabase actually responded (a constraint violation, RLS
// denial, bad payload -- anything PostgREST returns a real error for) is NOT
// retryable by just waiting: it will fail the exact same way every single
// time it's replayed. Queuing those "forever" is what let the menu_package
// bug (and others like it) sit silently broken through six save attempts
// with nothing ever telling anyone. A PostgREST/Postgres error that actually
// reached the server carries a `.code` (e.g. '23502' not-null, '23505'
// unique, '42501' insufficient privilege); a genuine network failure never
// gets a response to carry one, so it has no `.code`.
export function isOfflineError(e) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (e && e.code) return false;
  return true;
}

// Shared by dbLoad's own boot-time kitchen_tracking fetch (below) and
// App.jsx's realtime-gap catch-up (see MEMORY.md §3.3d) — one copy of the
// 3-day window, not two that could silently drift apart.
export function kitchenTrackingWindowQuery() {
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 3);
  return supabase.from('kitchen_tracking').select('*').gte('updated_at', cutoff.toISOString()).order('updated_at', { ascending: false });
}

export async function dbLoad(table, fallback = []) {
  const key = cacheKey(table);
  if (!supabase) {
    try {
      const cached = localStorage.getItem(key);
      return cached ? JSON.parse(cached) : fallback;
    } catch(e) { return fallback; }
  }
  // A single .range(0, 49999) call here used to look like it asked for up
  // to 50,000 rows, but PostgREST enforces its own server-side max-rows cap
  // (1000 on this project) regardless of what the client's range requests —
  // it silently returns only the first page and stops, no error, no
  // indication anything was left behind. kitchen_tracking quietly grew past
  // that cap (6000+ rows) and this was truncating it to its first 1000 rows
  // on every single load: whichever dishes' tracking rows didn't happen to
  // be in that first page read back as if no progress had ever been
  // recorded, even though the data was sitting safely in Supabase the whole
  // time. fetchAllRows pages through with .range() in a loop until a page
  // comes back short, so every row actually reaches the app regardless of
  // how large the table has grown.
  try {
    let data;
    if (table === 'ingredient_usage_log') {
      // Date-scoping for this one high-growth, append-only log: newest
      // first, last 90 days. Older rows are fetched on demand elsewhere.
      const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 90);
      data = await fetchAllRows(() => supabase.from(table).select('*').gte('created_at', cutoff.toISOString()).order('created_at', { ascending: false }));
    } else if (table === 'kitchen_tracking') {
      // Same reasoning as ingredient_usage_log above: this table only ever
      // grows (every tick of every step, forever) and the boot-time screens
      // (Prep Day/Event Day/D2D continuation) never need anything older than
      // a couple of days. Scoping the boot load to the last 3 days by
      // updated_at keeps egress flat instead of growing forever. The one
      // screen that genuinely needs older rows — Kitchen Hub's Analytics tab,
      // which can look up any past event — fetches those on demand itself
      // (see KitchenHub.jsx's historicalKt) instead of relying on this load.
      // kitchenTrackingWindowQuery is shared with App.jsx's realtime-gap
      // catch-up (see MEMORY.md §3.3d) — one copy of this window, not two.
      data = await fetchAllRows(kitchenTrackingWindowQuery);
    } else {
      // An explicit .order() is required here, not optional: fetchAllRows
      // pages with .range(), and Postgres gives NO ordering guarantee across
      // two separate requests to an unordered query -- especially on a table
      // with concurrent writes (events, kept current by lms-sync every few
      // minutes). Once a table crosses one page (1000 rows), that lets the
      // page-2 boundary silently drop or duplicate rows on a totally ordinary
      // boot load, no error, exactly the fetchAllRows-without-order hazard
      // already known for event_item_placements (see fetchEventMenuRows).
      // events (910 non-deleted rows and growing) hasn't crossed that line
      // yet, so this is pre-emptive hardening, not a fix for an observed
      // drop -- but it's the exact same single-page-today, multi-page-
      // tomorrow table shape that already bit kitchen_tracking once (see the
      // comment above this function). Every table this generic branch is
      // called for (staff/events/transport_queue/vehicles/
      // transport_dispatch_assignments) has a stable, unique, NOT NULL
      // primary key column -- `id` for all but staff, which is keyed by
      // `staff_id` instead.
      const orderCol = table === 'staff' ? 'staff_id' : 'id';
      data = await fetchAllRows(() => supabase.from(table).select('*').order(orderCol, { ascending: true }));
    }
    try { localStorage.setItem(key, JSON.stringify(data)); } catch(e) {}
    return data;
  } catch (error) {
    try {
      const cached = localStorage.getItem(key);
      return cached ? JSON.parse(cached) : fallback;
    } catch(e) { return fallback; }
  }
}

export async function dbUpsert(table, record, conflictKey = 'id') {
  try { localStorage.setItem('ambria_' + table + '_dirty', 'true'); } catch(e) {}
  if (!supabase) {
    await enqueue({ action: 'upsert', table, record, conflictKey });
    return;
  }
  try {
    const { error } = await supabase.from(table).upsert(record, { onConflict: conflictKey });
    if (error) throw error;
  } catch(e) {
    if (isOfflineError(e)) {
      console.warn('dbUpsert offline-queued:', table, e.message||e);
      await enqueue({ action: 'upsert', table, record, conflictKey });
      return;
    }
    console.error('dbUpsert failed (not retryable, not queued):', table, e.message||e);
    throw e;
  }
}

// Use this instead of dbUpsert whenever the row is already known to exist and
// `record` is only a PARTIAL patch (some columns, not all). Postgres validates
// NOT NULL/CHECK constraints against the full proposed row BEFORE it even
// looks at ON CONFLICT, so PostgREST's upsert(partialRecord) throws on any
// table with a NOT NULL column the patch doesn't happen to include -- found
// live via events: a patch of just {id, menu_package} 400'd with "null value
// in column guest violates not-null constraint" and silently queued offline
// forever, even though the row already existed and only menu_package needed
// to change. A real UPDATE only touches the columns named in the SET clause
// and never re-validates the columns it doesn't touch.
export async function dbUpdate(table, record, conflictKey = 'id') {
  try { localStorage.setItem('ambria_' + table + '_dirty', 'true'); } catch(e) {}
  if (!supabase) {
    await enqueue({ action: 'update', table, record, conflictKey });
    return;
  }
  try {
    const { error } = await supabase.from(table).update(record).eq(conflictKey, record[conflictKey]);
    if (error) throw error;
  } catch(e) {
    if (isOfflineError(e)) {
      console.warn('dbUpdate offline-queued:', table, e.message||e);
      await enqueue({ action: 'update', table, record, conflictKey });
      return;
    }
    console.error('dbUpdate failed (not retryable, not queued):', table, e.message||e);
    throw e;
  }
}

export async function dbDelete(table, key, value) {
  if (!supabase) {
    await enqueue({ action: 'delete', table, key, value });
    return;
  }
  try {
    const { error } = await supabase.from(table).delete().eq(key, value);
    if (error) throw error;
  } catch(e) {
    if (isOfflineError(e)) {
      console.warn('dbDelete offline-queued:', table, e.message||e);
      await enqueue({ action: 'delete', table, key, value });
      return;
    }
    console.error('dbDelete failed (not retryable, not queued):', table, e.message||e);
    throw e;
  }
}

export async function dbInsert(table, record) {
  if (!supabase) {
    await enqueue({ action: 'insert', table, record });
    return;
  }
  try {
    const { error } = await supabase.from(table).insert(record);
    if (error) throw error;
  } catch(e) {
    if (isOfflineError(e)) {
      console.warn('dbInsert offline-queued:', table, e.message||e);
      await enqueue({ action: 'insert', table, record });
      return;
    }
    console.error('dbInsert failed (not retryable, not queued):', table, e.message||e);
    throw e;
  }
}

// For a Postgres function that does something a plain insert/update/upsert
// can't express atomically at the row level — e.g. an increment that must
// never lose a concurrent write from another device the way a client-side
// read-then-write would. Returns the RPC's own result on success (unlike
// the other db* helpers here, which return nothing) since callers of an RPC
// generally need the server-computed value back, not just a success/fail.
// `args` should carry its own idempotency key (e.g. a client-generated
// op id) when offline queuing is a possibility, since a queued call can be
// replayed after it already succeeded (an ambiguous timeout, not just a
// clean failure) — the RPC itself is responsible for being a safe no-op on
// a repeated id, this helper has no way to know.
export async function dbRpc(fn, args) {
  if (!supabase) {
    await enqueue({ action: 'rpc', fn, args });
    return null;
  }
  try {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw error;
    return data;
  } catch(e) {
    if (isOfflineError(e)) {
      console.warn('dbRpc offline-queued:', fn, e.message||e);
      await enqueue({ action: 'rpc', fn, args });
      return null;
    }
    console.error('dbRpc failed (not retryable, not queued):', fn, e.message||e);
    throw e;
  }
}

/**
 * Paginate a Supabase select through PostgREST's 1000-row cap.
 * Pass a builder function that returns a fresh query each call
 * (helper appends .range() per page). Throws on error.
 *
 *   const rows = await fetchAllRows(() =>
 *     supabase.from('events').select('*').gte('date', s).lte('date', e).order('date')
 *   );
 */
export async function fetchAllRows(builder, opts = {}) {
  const pageSize = opts.pageSize || 1000;
  const maxRows  = opts.maxRows  || 100000;
  const all = [];
  let from = 0;
  while (true) {
    const { data, error } = await builder().range(from, from + pageSize - 1);
    if (error) throw error;
    const batch = data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
    if (all.length >= maxRows) {
      console.warn('[fetchAllRows] maxRows cap hit at', maxRows, '— increase opts.maxRows if intentional');
      break;
    }
  }
  return all;
}

let dbSubscribeSeq = 0;
// onStatus (optional): (status, err) => void, passed straight through to
// realtime-js's own subscribe() callback — status is one of realtime-js's
// REALTIME_SUBSCRIBE_STATES ('SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' |
// 'CLOSED'). Phoenix re-sends the channel join on every underlying socket
// reconnect, so subscribe()'s callback fires 'SUBSCRIBED' again on EVERY
// rejoin, not just the first — letting a caller tell "just reconnected
// after a drop" apart from "first ever connect" (see App.jsx's kitchen_
// tracking catch-up, MEMORY.md §3.3d). Omitted (every other caller today) →
// .subscribe() is called with no callback, exactly as before this change.
export function dbSubscribe(table, callback, onStatus) {
  if (!supabase) return () => {};
  // Channel name used to be just `${table}-rt` — fine as long as only ONE
  // caller ever subscribed to a given table. BookedFunctionsView.jsx adding
  // its own `dbSubscribe('events', ...)` alongside App.jsx's existing one
  // broke that assumption: the second `.channel('events-rt')` call reused
  // the same topic name, and adding postgres_changes callbacks to it after
  // the first subscribe() had already gone through threw "cannot add
  // postgres_changes callbacks... after subscribe()". Each call now gets its
  // own topic so independent subscribers never collide.
  const statusCb = typeof onStatus === 'function'
    ? (status, err) => { try { onStatus(status, err); } catch (e) { console.error('[dbSubscribe] onStatus threw:', table, e); } }
    : undefined;
  const channel = supabase
    .channel(table + '-rt-' + (dbSubscribeSeq++))
    .on('postgres_changes', { event: '*', schema: 'public', table: table }, callback)
    .subscribe(statusCb);
  return () => { supabase.removeChannel(channel); };
}
