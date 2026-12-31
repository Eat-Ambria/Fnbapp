# MEMORY.md — Change log and reasoning

**Purpose.** A durable record of what was changed in this codebase, and *why*, so a
future session has the reasoning even if the chat history is gone. Read this
alongside `CLAUDE.md`. `CLAUDE.md` holds the project's standing rules; this file
holds decisions, root causes, and traps discovered while working.

**Convention.** When you change something non-obvious, add it here. Record the
*reasoning*, not just the diff — the diff is in git, the reasoning is not.

---

## 1. Design system

### Where things live

| File | Role |
|---|---|
| `src/utils/theme.js` | `K` tokens, `type` scale, `TONES`/`tone()`, and `KITCHEN_CSS` (the injected stylesheet). Single source of truth. |
| `src/components/KitchenUI.jsx` | Presentational primitives — `KTabs`, `KButton`, `KPanel`, `KStat`, `KPill`, `KProgress`, `KBanner`, `KContextBar`, `KColHead`, `KModal`, `KToast`. No state, no data fetching. |
| `src/components/Icons.jsx` | Inline stroke SVGs in a `PATHS` map + `Icon` component. |
| `src/utils/ripple.js` | Shared click-ripple handler. |
| `src/data/constants.js` | Legacy `C` palette. Screens not yet migrated still use it. |

### Colour system — two distinct roles

There are **two** accent families and they mean different things:

- **`K.accent` (blue `#2563EB`)** — the *data* accent. Charts, progress, links,
  informational emphasis.
- **`K.brand` (deep green `#1C3D2B`)** — the *brand plate*. Sidebar active pill,
  header badge, active tab, **dialogs**, primary confirm buttons.

Chrome belongs to the brand plate. Data belongs to the accent. Dialogs were
originally blue and looked foreign; they are brand green now.

`K.ok` (mint `#129A6C`) is a **status** tone, not a brand colour. Use it for small
success indicators. Do **not** use it to fill a large surface — flooding a card
with `K.okBg` washes the text out and a column of such cards reads as one flat
slab. The pattern for a "done" surface is: white body + solid 4px brand rail +
a tint that fades out to the right.

Hover shades are tokens (`brandHover`, `brandBgHover`, `dangerHover`) rather than
literals in the stylesheet, so a palette change cannot leave hovers behind.

### `.kh-scope`

Screens opt into the design system by wrapping their root in
`<div className="kh-scope">`. Most helper CSS is scoped to it.

**Exception:** anything rendered through a portal (`KModal`, `KToast`) sits
outside `.kh-scope` on `document.body`, so its CSS must be **unscoped**. This is
why `.kh-pickrow`, `.kh-maprow`, `.kh-modal-x`, `.kh-toast`, `.kh-rip` and the
`.kh-btn-*` hovers have no `.kh-scope` prefix.

---

## 2. Traps — read before editing

These each cost real debugging time. They will bite again.

### 2.1 `KITCHEN_CSS` is a JS template literal — no backticks inside

`KITCHEN_CSS` in `theme.js` is a backtick-delimited string. A backtick anywhere
inside it — **including in a CSS comment** — terminates the literal and breaks the
build with a confusing "Expected a semicolon" error pointing at the comment text.

This broke the build **three separate times** in one session. Write CSS comments
without backticks. Never write `` `position` `` in a comment there.

### 2.2 JSX comments in JavaScript slots

`{/* … */}` is only valid where JSX **children** go. It is invalid:

- inside a prop's expression slot — `right={ {/* … */} <div/> }` parses as an
  object literal and fails
- as a sibling inside a `.map()` callback that returns one element — the callback
  then returns two nodes without a fragment

Use `//` comments in both cases.

### 2.3 Inline styles beat CSS classes

Almost everything in this codebase styles inline. A plain class rule loses to an
inline style, so hover/focus rules that repaint need `!important`.

**But** be surgical about which property gets `!important` — see 2.4.

### 2.4 `.kh-rip` must not force `position`

The ripple needs `position: relative` + `overflow: hidden` on its host. The first
version used `position: relative !important`, which **overrode the inline
`position: absolute`** on modal close buttons and dropped them out of their
corner into normal flow.

`.kh-rip` now sets `overflow: hidden !important` but `position: relative` *without*
`!important`. A host that is already positioned keeps its own value; a host with
no inline position picks up `relative` from the class.

Do **not** put `.kh-rip` on anything that must overflow (a row containing a
dropdown, a card with a floating badge) — `overflow: hidden` will clip it.

### 2.5 `background` shorthand erases `background-image`

`.kh-cardart` / `.kh-cardart-sm` supply decorative artwork via `background-image`.
A host using the **shorthand** `background: <colour>` resets `background-image` and
silently erases the artwork. Hosts must use `backgroundColor`.

This is why `KPanel`, `Card`, `KStat` and the dish cards all use `backgroundColor`.

Related: an element's `background-image` always paints **beneath its own
descendants**. An earlier `.kh-cardart > * { position: relative }` rule was added
"to keep content above the artwork" — it was unnecessary and only risked
re-anchoring somebody's absolutely-positioned descendant across all 36 `<Card>`
usages. It was removed.

### 2.6 Container queries cannot query themselves

`@container` resolves against the nearest **ancestor** container. An element
cannot be both `container-type: inline-size` and the thing being queried.

Both grids use a wrapper/child split:

- `.kh-dishwrap` (container) > `.kh-dishgrid` (queried)
- `.kh-dispatchwrap` (container) > `.kh-dispatchgrid` (queried)

Container queries are used deliberately instead of viewport media queries: these
grids live inside panels whose width depends on the sidebar state, so a viewport
breakpoint would put three cramped columns in a half-width panel.

### 2.7 Never key a CSS selector on user-visible text

An attribute selector like `[title="Reset current"]` breaks the moment the label
is translated, and fails silently. Use a class. `KButton` accepts a `className`
prop for exactly this.

### 2.8 PowerShell `Set-Content -Encoding utf8` writes a BOM

Writing `package.json` this way produced a BOM that made every tool fail with
`Unexpected token '﻿'`. Use Node (`fs.writeFileSync`) for JSON files.

### 2.9 Vite dev-server staleness

HMR repeatedly served stale modules after edits — most visibly when a **new
export** was added (`mergeDishState is not defined` even though the export was
correct and the production build passed). If the browser disagrees with the
source, hard-refresh, then restart the dev server. Verify with:

```
curl -s "http://localhost:5173/Fnbapp/src/utils/helpers.js" | grep <symbol>
```

Note the `/Fnbapp/` prefix — `vite.config.js` sets `base: '/Fnbapp/'`.

---

## 3. Critical bugs fixed — root causes

### 3.1 "I press Done and it un-marks itself"

Reported as flaky and intermittent. **Three independent causes.**

**(a) Stale snapshot overwriting a live map.** Every handler built its update by
spreading the copy of a nested map it captured at render time:

```js
setDs(..., { manual: { ...d2d.manual, [stepKey]: true } })
```

`setDs` then *replaced* the whole `manual` map with that snapshot. Tap two steps
in quick succession — or tap one while a Supabase sync re-render is in flight —
and the second handler is still holding the pre-first-tap snapshot, erasing the
first tap. Nothing "undid" it; the write was overwritten.

**(b) Realtime echo replacing local state.** The Supabase `kitchen_tracking`
subscription replaced the local row wholesale. An echo carrying a snapshot older
than what the chef had just tapped erased that tap.

**(c) The collect-from-store list** had the identical pattern in *two* places —
`ssWrite` (Event Day) and `ssWriteD1` (Prep Day). The Prep Day one was missed on
the first pass and found later during an audit.

**Fix:** `mergeDishState(prev, upd)` in `src/utils/helpers.js`. It merges the
known step maps one level deep instead of replacing them:

```js
const DISH_STEP_MAPS = ['manual','manualAt','starts','doneElapsed','stepTm','items_done'];
```

A stale snapshot is now harmless — keys it does not know about survive, and the
key it does carry still wins, so an explicit `false` from Undo still applies.
Handlers were also changed to send **only the keys that changed**.

`mergeDishState` passes **non-object values straight through**. The same store
holds `__dispatch_ready` (boolean) and `__dispatch_time` (string); spreading
those would turn them into `{}`, which is truthy — an un-dispatched function
would have read as dispatched.

Covered by tests in `src/utils/helpers.test.js`.

### 3.2 "Undo puts it straight back to Done"

Different cause from 3.1, and simpler: **Done and Undo wrote different keys.**

```js
markManual → manual[3]        = true    // numeric index
Undo       → manual["step_3"] = false   // prefixed
```

`stepDone()` checks **three shapes** for one step — `manual[si]`,
`manual["step_"+si]`, `manual[String(si)]` — because different versions wrote
different ones. Undo cleared `step_3` while `manual[3]` stayed `true`, so the
step re-marked itself on the next render.

**Fix:** `clearManual(evId, idx, si, dishInfo)` — a proper inverse of
`markManual` that clears **all three** shapes plus `manualAt`, `doneElapsed` and
`starts`. `StepRow` now takes an `onUndo` prop (mirroring `onDone`) so the parent
owns the key shape. The old `setDsFn` path remains as a fallback.

**Known limitation:** `stepDone` also returns true for `d.mesaDone && si <= 1`.
Undo on steps 0–1 will therefore appear to do nothing when D-1 prep is marked
done. This is pre-existing and may be intentional — confirm before changing.

### 3.3 Collect-from-store ticks lost on refresh

**Two causes, both had to be fixed.**

**(a) The Supabase sync skipped them.** The sync effect had:

```js
if (dishKey.startsWith("__")) return; // skip meta keys
```

But those keys hold real state:

| Key | Holds |
|---|---|
| `__sec_<catId>` | the collect-from-store list (`items_done`) |
| `__dispatch_ready` | whether a function has gone out |
| `__dispatch_time` | when it went out |

None of it was ever written to Supabase. The guard was removed — the `data`
column is JSON and holds objects, booleans and strings alike.

**(b) There was no local copy at all.** `kitchenTracking` lived only in memory and
in Supabase, unlike `transportQueue` which already mirrored to localStorage. A
failed or in-flight write meant a refresh discarded everything.

**Fix:** `kitchenTracking` is seeded from `localStorage` (`ambria_kt_state_v2`)
in the `useState` initializer and written back on every change. The Supabase boot
load now **merges over** the local seed instead of replacing it, so unsynced work
is not clobbered.

**Correction (2026-11-16): the line above about "local-only keys are detected as
a diff and pushed up" was never actually true, and is NOT what fixes a failed
sync — see the next section for what actually recovers a failed tick, and why
re-deriving "pushed up" from `ktSyncedRef` is the wrong place to fix it at all.**

Also: the load path uses `row.data ?? {}`, not `|| {}` — a stored `false` would
otherwise become `{}`, which is truthy.

### 3.3b A failed kitchen_tracking write (session expired mid-shift) was silently lost forever (fixed 2026-11-16)

`ktSyncedRef` (the "what has this tablet already confirmed as synced" baseline
the sync effect diffs against) is seeded `useRef(kitchenTracking)` — i.e. to
whatever `kitchenTracking` already is, which itself comes straight from
`localStorage` at mount. The sync effect ALSO sets `ktSyncedRef.current = next`
synchronously, before the `kt_set_paths` RPC it's about to fire has even been
sent, let alone confirmed. **Both of these are correct and must stay as they
are** — an Opus-drafted plan initially proposed changing them (seed to `{}`,
or have the boot-load merge only mark server-confirmed keys as synced) and an
adversarial-style investigation during planning found that would make things
WORSE, not better: every key restored from localStorage (weeks of tick
history, since this table is never pruned) would get re-sent with a FRESH
`Date.now()` as its write timestamp on every single page load forever, and
since `kt_set_paths` applies each path only if the incoming timestamp is `>=`
the server's, a stale locally-cached value with a fresh timestamp would beat
and silently revert a genuinely newer write from another tablet. This was
already confirmed as a real production incident once before (a tablet idle
since 6pm, reopened the next morning, overwrote another tablet's 11pm work) —
do not reintroduce it by "fixing" the seeding or the boot merge.

**The real bug was narrower**: `dbRpc` (`src/lib/db.js`) classifies any error
carrying a `.code` as "reached the server, not retryable" and throws instead
of queuing it — correct for a real constraint/payload error, but wrong for
exactly one class: an expired or lapsed-to-anon session (`PGRST301`/`302`/`303`,
or `42501` under this app's RLS), which IS recoverable, just not by retrying
immediately — it needs the user to log in again first. The sync effect's own
`.catch` had nowhere durable to put a tick that failed only for this reason,
so it just logged+alerted once per session and the tick was gone the moment
the tab reloaded (since `ktSyncedRef` was already marked past it, correctly,
per the explanation above — nothing was differentiating "this specific write
never reached the server" from "this is just what we have locally").

**Fix**: `isSessionAuthError()` (`src/utils/helpers.js`) classifies this one
error class; the sync effect's `.catch` (`src/App.jsx`) now enqueues the
EXACT original RPC call (same `p_ts`/`p_client_id` — never regenerated) into
the existing offline-write queue (`src/lib/offlineQueue.js`) when it fires,
instead of just logging it. **The queue is the ONLY retry path for this
tick — not the sync effect, during this session or after a reload.** The
effect sets `ktSyncedRef.current = next` at its own top, synchronously,
BEFORE the RPC is even sent — so by the time `.catch` runs, this exact tick
already reads as "synced" to every later diff, and the sync effect will
never see it as changed again on its own (confirmed by adversarial review —
an earlier draft of this note wrongly claimed the effect would "pick it up
and re-attempt" too; it does not, and never will unless that seeding/timing
is also changed, which §3.3b's first paragraph explains is NOT safe to do).
The queued entry is the sole mechanism that survives both the rest of this
session and a reload.
- **A second bug was required to make this safe**: `replayQueue` deletes any
  queued entry whose replay fails with a `.code`-bearing error (correct for a
  genuinely permanent failure). Without a guard, replaying a session-expired
  tick's queue entry WHILE STILL LOGGED OUT (e.g. the automatic 2-minute ping
  firing before a human re-logs-in) would get back `42501` from RLS — which
  has a `.code` — and the entry would be deleted forever on that very first
  attempt. `replayQueue` now checks `supabase.auth.getSession()` first and
  returns immediately if there's no session, before ever touching the queue.
- `offlineQueue.js`'s own `isOfflineError` (now exported) deliberately
  diverges from `db.js`'s copy of the same name: it treats `PGRST301/302/303`
  as retryable (so a queued entry survives a replay attempt against an
  already-expired-but-not-yet-refreshed token instead of being dropped), but
  NOT `42501` (a real RLS denial with a valid session IS permanent and must
  not block the queue forever). `db.js`'s copy governs whether a FRESH write
  gets queued at all and was left unchanged on purpose — changing it would
  make every table's writes silently queue forever on any session hiccup,
  a much broader behavior change than this fix's actual scope.

**Found but out of scope for this fix (low severity, none block correctness or cause data loss):**
- Replay only runs on the 2-minute `ping()` interval or an `online` event — nothing triggers it immediately on a `SIGNED_IN` auth event, so a queued tick can take up to 2 minutes to actually leave the device after logging back in, even though the alert says to watch the counter go to 0.
- ~~`replayQueue` discards the RPC result...~~ **Fixed 2026-11-16, see §3.3c below** — `replayQueue` now surfaces every replayed call's own return value, and a replayed `kt_set_paths` call is reconciled the same way a live one already is.
- `isSessionAuthError` also fires for a logged-in but DEACTIVATED staff account (`is_active_staff()` RLS check also returns `42501`) — bounded (queued once, dropped as permanently-failing on the next replay, no loop), but the alert text wrongly says "session expired" for that case.
- A device with a behind clock can make `getSession()` think a token is still valid when the server has already expired it — the IndexedDB replay loop then stops at the queue head every attempt instead of dropping it. Blocking is strictly better than the pre-fix behavior (silent permanent loss), just not optimal.

### 3.4 Blank black screen

**Three compounding problems.**

1. **Network I/O inside a React state updater.** `setKitchenTracking` ran
   `dbUpsert` inside the updater function. Updaters run during render and may run
   more than once per update, so this fired duplicate writes and put a network
   call on the render path — where a throw escapes every error boundary. Moved to
   a `useEffect` with a try/catch.
2. **`ErrorBoundary` only wrapped the active screen.** A throw in `App`'s own
   render escaped it entirely. The boundary now wraps `<App>` in `main.jsx`.
3. **`body { background: #0A0908 }`** in `index.html` — a leftover from the old
   dark theme. Any failed render therefore presented as a dead black page with no
   clue. Changed to the light shell colour.

### 3.5 Other fixes

- **Dispatch list showed blank dish names.** `byDish` is keyed *by* dish name and
  its entries carry no `name` property; the code read `dd.name` (undefined). Use
  `Object.entries(byDish)` and read the key.
- **Dispatch panel never appeared in Combined view.** The gate required
  `allDishesReady` — *every* dish of the day — while single-function view showed
  it at the first ready dish. Now both use `readyDishes > 0`, and readiness is
  judged **per function** by the button inside each card.
- **No way to sign a dish off.** The gate required the "Go Collect" timer to be
  stopped even when every ingredient was ticked, leaving no route to finish and
  nothing on screen explaining why. `secStoreDone` now also accepts "all items
  ticked" or "station has no ingredient list", and an explanatory panel appears
  when steps are done but collection is not.
- **Ingredient sections were discarded.** `getIngrForDish` emitted section rows as
  ordinary zero-quantity ingredients without the `_isSection` flag its sibling
  `getIngrForYield` sets, so every consumer filtering on `q > 0` threw them away.
  A five-part golgappa recipe read as one flat list with "Water" in it five times.
- **Three pre-existing crashes** (not introduced by this work, found by lint):
  `KitchenHub` not imported in `DeptView.jsx`; `setAttStep` called in
  `StaffView.jsx` but the state had been removed in an earlier refactor;
  `SectionHeader` not imported in `StaffView.jsx`. All three took down a whole
  screen.

---

## 4. Features added

### 4.1 Dispatch load list

Dispatch cards state **what** goes on the van and **how much** of each.

The yield captured at sign-off previously went only to Supabase
(`ingredient_usage_log`) and could not be read back on screen. It now also
persists on the dish as `madeQty` / `madeUnit`, threaded back through
`onBeforeDishDone`'s `onConfirm(extra)`.

Quantity is ranked, and the UI is honest about which it is showing:

| Shown | Source |
|---|---|
| `8.5 kg` (brand green, bold) | weighed by the chef at sign-off |
| `~6.2 kg` (muted, tilde) | derived from the recipe's `base_yield`, scaled to pax |
| `—` (faint) | neither available |

Never print a per-dish pax count as a quantity — it repeats the same number down
the whole list and says nothing about what to load. Quantified dishes sort first.

### 4.2 Send to transport

When a station's ingredients are all collected, a **Send to transport** button
appears beside "Go Collect". It opens a **matrix**: guests across the top,
dishes down the side, an editable quantity in each cell.

Design decisions worth keeping:

- **Dishes, not ingredients.** What goes on the van is cooked food.
- **Grouped by function.** A transport row carries a guest, venue and pax.
  Sending a Combined batch as one nameless lot lost the very thing the driver
  needs. Each filled cell becomes one queue row with *its own* function's details.
- **The quantity is the selection.** No separate checkbox — a blank or zero cell
  is simply not sent. A tick plus a number can disagree with each other; one
  control cannot. The Send count is derived with `useMemo` so the count, the
  disabled state and the queued rows can never drift apart.
- **Cells rebalance.** Typing into one cell adjusts the others so the row still
  totals what was cooked — the remainder for two functions, split by pax for
  three or more, with the last cell absorbing the rounding. Skipped when the
  batch size is unknown, or when a field is *cleared* (clearing is how you remove
  a function, not a cue to reshuffle).
- **A `Made` column** shows the total batch with a live `N left` / `N over`
  counter — the number the chef is actually working against.
- **Uncooked dishes are listed but disabled**, so the station reads complete but
  raw food cannot be dispatched.

Rows are pushed in the shape `TransportDispatch` **already** renders — no parallel
data structure:

```js
{ id, dishName, event, pax, venue, eventDate, preparedBy, markedAt, status:"Ready", fromVenue, station }
```

`dishName` carries the quantity (`"Bruschetta — 8.4 kg"`) because that is the
field the transport screen shows as the row title.

### 4.2b When "Send to transport" appears

Gated on `secAllDone` — **every** dish in the station cooked. A station travels
as one lot, so a partial load is not offered.

Two earlier gates were wrong and should not come back:

- `secStoreAll` (every ingredient ticked off the store list) put the button at
  the wrong end of the workflow entirely — collecting raw material is the stage
  *before* cooking, so it was offering to load uncooked ingredients onto the van.
  The two stages are tracked separately; see the note above `secPct`.
- `secReady > 0` (first dish ready) invited half-empty loads.

### 4.3 Toasts vs modals

`KToast` was added. The rule:

> A dialog that **asks a question** stays a `KModal`. A dialog that only
> **reports a result** (its one button says "Done") becomes a toast.

Implemented by branching on whether `onConfirm` exists, so every existing call
site was routed correctly **without being touched**.

`KToast` holds `onClose` in a ref and keys its timer on the message content.
Depending on `onClose` directly meant the effect re-ran on every render — and
this screen re-renders every second to drive step timers — so the toast never
survived long enough to dismiss itself.

---

### 4.4 "Done" on a collect run ticks the whole list

`Done` on a Collect-from-store card used to write only `{ end: Date.now() }`. The
run was over but the list underneath still read *"0 of 26 collected — 0%"*, which
also made the station row above it report `0/26 collected` next to a cooked-dish
bar at 0% — two separate stages both looking stalled. It now writes
`{ end, items_done: markAllCollected(agg.items) }`, on **both** Event Day
(`EventDayTab.jsx`) and Prep Day (`KitchenHub.jsx`). `mergeDishState` merges the
delta, so rows ticked by hand beforehand stay ticked.

The key rule for `items_done` lived as **four copy-pasted inline copies**. One
drifting copy would have silently orphaned every tick on a screen. It is now a
single `storeItemKey()` in `utils/helpers.js`, used everywhere, with tests
covering the case-insensitivity and the kg↔gm family rule.

---

## 5. Section-tablet shell

The `section_tablet` role has its own shell (an early return in `App.jsx`). It
was running older styling and looked like a different product. It now matches the
admin shell: same `K.sbWidth`, same logo and artwork, same collapse control
pattern, same brand plate, same user chip and sign-out menu, same content padding
and scroll fade.

Two behaviour changes worth remembering:

- **The chrome no longer tints per station.** It used to take its colour from the
  tablet's first assigned category, so two tablets looked like two apps. Category
  colour now appears only where it denotes data — station rows, dish cards.
- **Navigating no longer closes the sidebar**, and the sidebar **starts open**.
  Both were holdovers from when it was a full-screen overlay with no collapse
  control of its own.

---

## 5b. Fixed page chrome — why the tab strip is NOT sticky

The page header plate and the Kitchen Hub tab strip must stay put while only the
content below them moves. Five attempts to do this with `position: sticky` on the
strip were all rejected, and the reason is geometric, not cosmetic: **a pinned
card narrower than the content column always lets the page slide past in the
margins beside it.** Hiding that needs either an opaque band behind the card or a
full-bleed bar — both were explicitly rejected, as was the bare overlap.

The working shape has no trade-off, because nothing scrolls behind the strip at
all:

- `KTabs` (`KitchenUI.jsx`) does **no positioning**. It is a plain strip with a
  bottom margin. Do not reintroduce a `sticky` prop.
- `KitchenHub`'s root is `display:flex; flexDirection:column; height:100%`. The
  banners and the tab strip are fixed children of that column; **everything below
  the strip lives in its own `flex:1; minHeight:0; overflowY:auto` box.** The
  shell's outer scroller therefore never scrolls on this screen.
- `height:100%` resolves because the shell's content box is a flex item with
  `flex:1; minHeight:0` (a definite height). Where it is not — `DeptView`'s ODC
  embed — it falls back to `auto` and the page scrolls as one, the old behaviour.
- **That scroll box carries `borderRadius: K.rXl`.** Cards scrolling out at its
  top edge are clipped by it, and a square clip reads as a hard white bar across
  the page. Radius is safe to add; mask and filter are not (see next point).
- **No `mask-image` or `filter` on that scroll box.** Either would make it the
  containing block for the `position: fixed` modals nested inside it and trap
  them inside the scroll area. This is why there is no top fade any more; the
  dead `topFade` / `onContentScroll` state in `App.jsx` was removed with it.

Same rule for the header plate: it sits **outside** the scroll container in both
shells. If a header element starts scrolling away, check that it has not been
moved back inside the `overflowY:auto` div.

**Do not cap the column width.** The header plate and the content below it must
be exactly the same width — both are `padding: "10px 32px 0"` / `"18px 32px
32px"` with no `max-width`, in both shells. Two attempts at a `MAX_COL` cap were
rejected: capping everything left dead margins down both sides of the page, and
capping the plate alone made it visibly narrower than the tab strip under it.
If the long gap between the title and the status chips needs closing, change the
plate's internal layout, not its width.

---

## 6. Testing

Vitest is configured. Scripts: `npm test`, `npm run test:watch`, `npm run test:ui`.

17 tests in two files, each written against a specific defect:

- `src/utils/helpers.test.js` — `mergeDishState`. The important cases are the
  stale-snapshot scenario, the stale realtime echo, explicit `false` from Undo
  still applying, and non-object values passing through.
- `src/data/recipeData.test.js` — ingredient section handling. Note the fixture
  must be registered in `RECIPE_DB.cats` / `RECIPE_DB.recipes`, **not** in
  `RECIPE_INGREDIENTS`, or `findRecipeForDish` will not resolve it and the legacy
  path returns a raw object instead of a list.

**Run the suite after touching `mergeDishState` or the recipe helpers.**

---

## 7. Open items

| Item | Detail |
|---|---|
| **Dish Map modal is unreachable** | Its only entry point (a toolbar button) was removed on request. ~270 lines sit behind `showDishMap`, which can no longer be set true. Delete it or add a new entry point. |
| **~54 mojibake `?` characters** | In `KitchenHub.jsx` — the SOP editor and Prep Day step rows. Arrows, checkmarks and similar glyphs were mangled to literal `?` at some point. Only the screens raised during the session were corrected. Prefer `<Icon>` over unicode glyphs when fixing. |
| **~135 `alert()` / `confirm()` calls** | Concentrated in `MenuPackagesView`, `DishSectionsEditor`, `DishLibrary`, `DishMappingModal`. Convert to `KModal` / `KToast` per the rule in 4.3. |
| **`KitchenHub.jsx`'s `markReady`/ready-modal path is dead** | Nothing calls `markReady` anywhere in `src/` — `readyModal` can never be set, so the whole modal + its `setDs(...,{ready:true,...},readyModal)` call (line ~2711) never runs. Found 2026-11-22. `EventDayTab.jsx`'s own sign-off button is the one live `ready`-writer. Either wire a real entry point to this modal or delete the dead path. |
| **Per-dish pickup tracking (`dispatchReady`/`dispatchAt`) has no writer** | `DeptView.jsx`'s Kitchen Pickup/ODC tabs read a per-DISH `dispatchReady`/`dispatchAt` (distinct from the real, written whole-event `__dispatch_ready`) that nothing anywhere ever sets — confirmed via grep, reads only. Found 2026-11-22 while fixing the `ready`-key bug (see that section above). A human should decide: build a real "mark this dish picked up" control, or remove the "🚛 Picked Up" badge that can currently only ever be reached via the whole-event flag folded in as a stand-in. |
| **`kitchenTracking` localStorage has no prune** | It grows every day. On quota exhaustion the write fails silently (it is caught) and persistence quietly stops. `transportQueue` already prunes by date; this should too. |
| **`ProposalsView.jsx`'s `doConvertToBooking` builds its own `dishNameToPkgDept`** | (~line 290-305) Skips subsection dishes and ignores `menu_section_overrides` entirely when filtering the newly-converted event's initial Kitchen menu — a proposal dish tagged to a non-kitchen subsection/section could land in the Kitchen menu at conversion time. Found during item 10's adversarial review (2026-11-17), not caused by it. Unknown whether boot-time `syncAllKitchenMenuMirrors` later corrects it — needs its own investigation. |
| **`mesaDone` forces steps 0–1 done** | See 3.2. Confirm whether intended before changing. |

## Planning/Closing/Analytics layout pass
- Planning, Closing and Analytics share the grid classes .kh-an / .kh-an-row / .kh-an-cal / .kh-an-rail / .kh-an-below (theme.js). Cards under the calendar go in .kh-an-below so they match its width; do not give the rail a flex-basis (it is a column on narrow panels).
- Trap: src/components/KitchenHub.jsx has CRLF line endings. Node/sed scripts that match multi-line strings need 
; the Edit tool handles it.

## src/data/translations.js — HI dict is one flat, non-namespaced object
- `T(key, lang)` does a plain `HI[key]` lookup with no scoping by feature/screen. If the exact same English string is used as a key in two unrelated places in the file (e.g. a Dish Library section name and a Recipe SOPs category name both happening to be "Indian Main Course"), whichever literal `"key":"value"` pair appears LATER in the file wins for both call sites — a JS object literal silently drops the earlier duplicate, no warning, no error.
- Trap this actually caused (2026-11-16, Print Menu Hindi expansion): a ~160-entry block of dish_catalogue_sections/venue/session/package-tier Hindi translations was added, but two of those keys ("Indian Main Course", "Indian Desserts") already existed later in the file as an untranslated identity placeholder for Recipe SOPs' category list (`RECIPE_DB.cats` in recipeData.js) — that later entry was winning and silently keeping the Print Menu's section headers in English despite a correct translation existing earlier in the file. Fixed by removing the two colliding keys from the Recipe SOPs identity block (same words, same correct Hindi applies to both, so no regression there).
- Before adding a new key to HI, grep the whole file for that exact string first. Don't assume a key is "yours" just because you're only editing one feature.

## EventMenuBuilderView.jsx — package section id vs. catalogue section id are two different id spaces
- A package section's own `id` (`MENU_PACKAGE_SECTIONS[pkg][i].id`, `sec_…`/`sub_…` — `genSecId()`/`genSubId()` in MenuPackagesView.jsx) can NEVER equal a `dish_catalogue_sections.id`. A dish tag (`sectionOverrides[dishName]` / `events.menu_section_overrides`) is always a catalogue id, never a package-local one.
- Trap this actually caused (2026-11-16): the FP print view's "ad hoc new section" check (`newSectionsByDept` in EventMenuBuilderView.jsx) compared a dish's catalogue-id tag against a Set of package-local ids (`pkgSectionIds`). That comparison could never match, so EVERY catalogue-tagged, non-baseline dish printed as "Kitchen (New <section>)" on the FP — even when added to a long-established catalogue section that was genuinely linked to the current package. Fixed by resolving each package section's real catalogue link (`sec.catalogue_section_id` / a subsection's own, or an exact name match for an unlinked top-level section only) into `pkgCatalogueSectionIds`, expanded to that seed's catalogue DESCENDANTS only.
- Two widenings were tried and DISPROVEN by an adversarial review against real production package data before landing on "descendants only": (1) also including the seed's catalogue ANCESTORS — wrong, because the builder's own "is this dish already part of the package" check (`useMenuItemGrouping.js`'s override-matching pass, ~line 748-766, used to decide whether a tagged dish joins an existing package group or becomes its own ad-hoc 📚 pill) has no such fallback; a dish tagged to the bare parent of a linked child still shows as its own ad-hoc pill on screen. (2) widening to the seed's whole TOP-LEVEL ancestor subtree (reasoning that `pillTree`/`catalogueTree.resolveTop` visually merge sibling sections into one display pill) — also wrong: that merge is purely a DISPLAY clustering of separate child pills, not a "same group" determination; each sibling still renders as its own ad-hoc pill inside the merged visual container. Against real packages (e.g. Double Magnum Veg 2027 linking "Pre Dining Live"'s Dimsum/Galouti children but not its Sushi Counter sibling), this widening would have silently suppressed genuine "(New X)" labels for a real ad-hoc addition.
- If this needs touching again: the authoritative "is this tag already part of the package" answer lives in `useMenuItemGrouping.js`'s override pass (~line 748-766) and `resolveOwnDishes` (~line 581-594) — verify any change against THAT code, not against the visual pill grouping (`pillTree`/`catalogueTree`), which answers a different question (how many tabs to show), not this one.

## A new custom dish never got dishes_master.section_id written (fixed 2026-11-16)
- No "add a new dish" path anywhere persisted the shared `dishes_master.section_id` — only a per-event/per-proposal override (`menu_section_overrides`) was saved. Load-bearing fallout: Dish Library's Sections tab showed it "Unassigned" forever, add-on pricing (`deptAddonTotal`, reads `section_id` only, ignores overrides) silently charged ₹0 for it, and it fell to Extras/`DEFAULT_DEPT` on every subsequent event/package that didn't re-pick a section. Found by a Fable audit, this session.
- `dishes_master.section_id` is a real FK to `dish_catalogue_sections(id)` (confirmed via `information_schema`) — a wrong id doesn't silently corrupt the column, it makes the WHOLE upsert fail. `createCustomDishInLibrary` (recipeData.js) now retries once without `section_id` on an FK-violation code (23503/22P02) so the dish is still created rather than lost, and never overwrites an EXISTING dish's section (`isNewLocally = !DISH_MASTER[name]` guard — safe even if that cache is stale, since the upsert itself uses `ignoreDuplicates: true`/ON CONFLICT DO NOTHING).
- The id a user picks in the Add-dish modal is NOT always a catalogue id — it can be a package-local section id, a package subsection id, an `<id>__unplaced` id, a SOP-category id, or `'__extras__'`. `src/lib/catalogueSection.js`'s `resolveOverrideToCatalogueSectionId` is the one shared translation to a verified real catalogue id (or null) — it MUST stay identical to `EventMenuBuilderView.jsx`'s `effectiveSectionIdByDish` override-resolution branch (what already decides a dish's displayed/printed section everywhere else). Neither one resolves a NESTED package subsection (one living in `pkgSection.subsections[]`, not flattened to the top level) — a known, consistent gap in all three add-dish entry points, not something to silently "fix" in only one of them.
- Three real, independent entry points needed this (there is no single choke point): `EventMenuBuilderView.jsx`'s `addCustomDish` (Booked Functions), `MenuBuilderView.jsx`'s own `addCustomDish` (Proposals), and `MenuEditor.jsx`'s `confirmCustom` (Build Menu) — the last one had its OWN independent inline duplicate of the three dishes_master/dish_categories/recipes writes, not calling the shared helper at all, and has no catalogue-sections list loaded (unlike the other two), so it verifies just its one candidate id with a targeted single-row query instead.
- A brand-new dish's Kitchen-mirror check (`isKitchenTrackedDish`/`mirrorKitchenMenu` in `EventMenuBuilderView.jsx`) can't run synchronously inside the same handler that just created it — `allDishesByName` predates the `dishLibBump` re-render that makes the new dish resolvable at all, and `effectiveDeptForDish` predates the `sectionOverrides` tag just saved. Deferred via a `pendingKitchenMirror` state + `useEffect` (fresh object each add, so it re-fires every time) — same self-heal shape as the existing V79 effect, just per-add instead of per-load.

## getAllDishes's hasRecipe was stricter than findRecipeForDish (fixed 2026-11-16)
- `getAllDishes()` (recipeData.js) computed `hasRecipe` as a STRICT, case/whitespace-SENSITIVE exact-string match — stricter than `findRecipeForDish`, the function actually used everywhere a recipe's steps get displayed, which also accepts a case/whitespace-insensitive exact match (its Tier 1) and a case/whitespace-insensitive `DISH_NAME_MAP` lookup (its Tier 0). `hasRecipe` gates `isKitchenTrackedDish`/`syncAllKitchenMenuMirrors`/`getEventItemsByDept` — a `false` here means the dish NEVER enters `events.menu`, so it's invisible to Kitchen Hub (Prep Day, Event Day, kitchen_tracking) with no error, and not even caught by Planning's "Unmapped" list (that list is itself built FROM `events.menu`, so a dish never mirrored in can't appear there either). A dish whose `dishes_master` name differed from its `recipes.dish_name` by case/whitespace ONLY silently vanished from Kitchen while printing fine everywhere else. Found by a Fable audit; a production-data simulation (881 dishes, 423 recipes, 262 map rows) confirmed exactly 26 real dishes were affected, all genuine correct matches.
- Fixed by adding `findRecipeForDish`'s Tier 0 (`DISH_NAME_MAP`, case/whitespace-insensitive) and Tier 1 (exact name, case/whitespace-insensitive) to `hasRecipe` too, via lookup tables built ONCE per call (not cached at module scope — `RECIPE_DB`/`DISH_NAME_MAP` are live-patched by realtime/`hydrateRecipeData`, and not per-dish either — this function iterates hundreds of dishes).
- Tier 2 (substring) and Tier 3 (normalized) were deliberately NOT added here, even though `findRecipeForDish` itself uses them for display — `findRecipeForDish`'s own comment warns Tier 2 "can false-match short names as substrings of unrelated recipes" (e.g. "Tea" ⊂ "S-tea-med Chicken Dimsum"), which is an acceptable risk for showing a plausible-if-imperfect recipe's steps but NOT for gating whether a dish enters Kitchen's live production pipeline — a false positive here would sweep a dish with no real intended recipe into Prep Day/Event Day under someone else's steps. The simulation confirmed this: Tier 2/3 would additionally "match" 115 dishes, many clearly wrong (e.g. "Mineral Water 200ml" → "Water").
- A known, deliberately-preserved quirk: a couple of real dishes have BOTH an exact-name recipe match AND an explicit `__none__` `DISH_NAME_MAP` entry — `recipeNameSet.has(name)` (the original exact check) is left unguarded by the `__none__` check on purpose, matching pre-fix behavior; changing that would be a separate, out-of-scope behavior change.
- Kitchen tracking is NOT at risk from the resulting `events.menu` reordering/insertions this fix causes on next sync — verified directly (not just assumed) that the real, live Prep Day/Event Day tick state is keyed by dish NAME (`dk(evId, dishName)` in both `KitchenHub.jsx` and `EventDayTab.jsx`), not list position. A `d_${idx}` position-keyed read pattern exists in `DeptView.jsx` (Transport & Dispatch's ready/dispatched counts), but has zero writers anywhere in the codebase — confirmed by grep — so it's permanently empty/dead, unaffected either way.

## EventMenuBuilderView.jsx — a dish-tag change can flip kitchen-tracked status for dishes already on the menu, with nothing to re-mirror it (fixed 2026-11-16)
- `isKitchenTrackedDish` depends on `effectiveDeptForDish`, which reads `sectionOverrides` — so ANY action that retags a dish's section can change whether it belongs in Kitchen's `events.menu` mirror, not just a brand-new add (`addCustomDish`, already fixed earlier this session with a deferred `pendingKitchenMirror` effect). Three more call sites had the same gap, found by re-checking every `sectionOverrides` writer in this file after that first fix, not just the one originally reported:
  - `addExistingDish` — identical synchronous-stale-check bug as the original `addCustomDish` bug (ran the kitchen check before the tag it just saved had taken effect).
  - `removeAdHocSection` — clears a tag from potentially MANY dishes at once (every dish pointing at the removed ad-hoc section or its subsections) and never re-mirrored at all.
  - `addSectionFromLibrary` — its own comment says "nothing is auto-picked," which is only true for SELECTION; it still unconditionally retags `sectionOverrides` for every active dish in the chosen catalogue section via `menuItemOps.js`'s own `.in('section_id', ids)` query, with NO exclusion for a dish already selected from earlier for an unrelated reason. Confirmed via direct read of `menuItemOps.addSectionFromLibrary` — not assumed from the function's own "nothing auto-picked" comment, which doesn't cover this case.
- `pendingKitchenMirror`'s shape was widened from always `{ name }` (single dish, gates the re-mirror on whether THAT dish is itself kitchen-tracked — skips a pointless write for e.g. a plain beverage add) to also accept `{ all: true }` (always re-mirrors, used by the three bulk/multi-dish cases above, since there's no single dish to gate on).
- `addSectionFromLibrary` was NOT the only remaining instance checked — `toggleDish`'s own existing mirror call was confirmed fine (the override it reads was already saved by a PRIOR, separate action, not concurrently in the same handler, so no staleness). Don't assume every `sectionOverrides` writer needs this pattern without checking whether it's genuinely racing its own tag write.

## kitchen_tracking has THREE dish_key shapes, and a dish rename has to know all three (fixed 2026-11-16)
- `kitchen_tracking` rows are keyed `(ev_id, dish_key)` — a real PRIMARY KEY, confirmed via `pg_indexes` (`information_schema.table_constraints` came back empty on this table for some reason — don't trust that view here, use `pg_indexes`/`pg_trigger` instead; confirmed zero triggers too). Three `dish_key` shapes exist, built by the kitchen screens themselves, not stored as a schema-enforced format:
  - **Per-event** (live, rename-sensitive): `ev_id = <eventId>`, `dish_key = <eventId> + "|" + <dishName>` — `dk()` in `EventDayTab.jsx`/`KitchenHub.jsx`.
  - **Combined-day bucket** (live, rename-sensitive): `ev_id = "__combined_" + YYYY-MM-DD`, `dish_key = "dish|" + <dishName>` — `ck()` in the same two files. Every per-event write is ALSO mirrored here.
  - **Legacy, position-based** (dead for rename purposes): `dish_key = <eventId> + "|" + <index>` — name-independent, `dkLegacy()`. This is why a dish-rename skips any source/target name that's purely digits (`/^\d+$/`) — a digit-named dish's key would be indistinguishable from this legacy shape.
- `DishLibrary.jsx`'s rename/merge (`applyRenameToBookings`) used to rename a dish across `event_items`/`proposal_items`/`events.menu` but left `events.menu_section_overrides`, `proposals.menu_section_overrides`, `events.outsourced_dishes`, AND every `kitchen_tracking` row for that dish permanently orphaned under the old name — including, for kitchen_tracking, any chef's real recorded prep/done progress, now unreachable since the event's menu shows a name with no tracking row at all. Fixed by extending `applyRenameToBookings` with three new steps using a new pure-helper module `src/lib/dishRenameOps.js` (kept separate so the conflict-decision logic is unit-testable without Supabase).
- **The conflict rule, everywhere in this fix**: when BOTH the source and target names already have independent state for the same event (two different section tags, two different kitchen_tracking rows), NEVER auto-merge or auto-pick a winner — leave both alone and record a warning for manual review. Exception: when only ONE side has state and the OTHER has none, that one wins (no real ambiguity). This mirrors `applyRenameToBookings`'s own pre-existing precedent for `event_items`/`proposal_items` (a parent that already has the target dish selected keeps that row, the source duplicate is just dropped) and this repo's LMS-sync "never guess on ambiguity" rule (`LMS_SYNC_SAFETY_PATTERNS.md`).
- **kitchen_tracking moves are INSERT-new-row + guarded-DELETE-old-row, NEVER an in-place `UPDATE ... SET dish_key = ...`.** The realtime handler already deployed on every tablet (`App.jsx`) only knows how to apply an INSERT/UPDATE under the row's EXISTING key or a DELETE of it — an UPDATE that silently changes the primary key would apply the row under its new key everywhere but never remove the stale entry at the old key on an already-open tablet, leaving a ghost. INSERT+DELETE is already handled correctly by that same existing code, so no tablet needs a new app bundle for this to work right.
- **Never copy `client_id` from the source row into the new target-keyed row.** The tablet that originally wrote the source row treats a realtime echo bearing its OWN `client_id` as itself and skips applying it — so copying the real `client_id` would make that exact tablet silently fail to see its own dish's progress reappear under the new name until a reload. Use a distinct sentinel (`'dish-merge'`).
- **The guarded delete matters.** `kt_set_paths` (the RPC every real tap goes through) stamps `client_write_ts` on every change it applies. Deleting the source row conditioned on `client_write_ts` still matching what was just read means a chef's tap landing in the exact window between the read and the delete makes the delete silently match zero rows (reported as `kt-source-changed`, both copies kept) instead of racing away a real tap.
- **Step order inside `applyRenameToBookings` matters and was corrected by adversarial review**: kitchen_tracking (Step C) must run as soon as possible after `events.menu` is rewritten — NOT after the unrelated `menu_section_overrides`/`outsourced_dishes` scans (Steps A/B), which only widen the window where a stale-menu tablet could tap under the old name while Kitchen already shows the new one. A does-this-affect-Kitchen check is the deciding factor for where a new step belongs in this sequence, not just "does it also touch dish names."
- Running an actual merge/rename should still happen outside active kitchen service — not because the code can corrupt anything (every move is idempotent and safe to re-run; a genuine conflict is reported, never silently resolved), but because many sequential per-row kitchen_tracking moves each send their own realtime INSERT+DELETE to every open tablet, and a tablet with stale menu state tapping mid-merge just produces an orphaned row and a review warning rather than lost data.

## kt_set_paths clamps a client's clock to server time + 10s (fixed 2026-11-16, DB migration — not deployed via git push)
- Every per-path write in `kt_set_paths` was guarded by `p_ts >= key_ts[path]`, where `p_ts` is the CLIENT's own `Date.now()` with NO server-side correction at all. A tablet whose clock ran fast (confirmed: minutes, not just seconds — this is a real device-misconfiguration failure mode, not theoretical) could stamp a path with a timestamp in the future and permanently out-rank every later, correctly-timed write from another tablet to that exact path — the losing tablet's RPC still returned success, and the existing sync-effect reconciliation (added earlier this session) just silently reverted its tap with no error shown anywhere.
- **Fix** (`supabase/migrations/20261116000000_kt_set_paths_clamp_client_ts.sql`): the timestamp actually compared AND stored per path is `eff_ts := least(p_ts, floor(extract(epoch from clock_timestamp())*1000)::bigint + 10000)`, computed once per call, right after the row lock (`clock_timestamp()`, not `now()`, which is frozen at transaction start). A fast clock can now bank at most 10 seconds of unearned advantage, and since `key_ts` only ever stores `eff_ts`, the skew cannot persist forward — the next correctly-timed write from anyone else wins once real time passes that 10s window.
- **`client_write_ts` deliberately keeps the RAW, unclamped `p_ts`** — it plays no ordering role anywhere (the dish-rename fix's guarded-delete only ever tests it for equality, never for ordering) and keeping it raw preserves after-the-fact evidence of a skewed device: compare a row's `client_write_ts` against its own `key_ts` — a large gap means that tablet's clock is wrong.
- **This does NOT disturb the offline-replay/session-expiry-queue guarantee** (see the section above and "A kitchen_tracking write lost to session expiry") for a CORRECTLY-clocked device: a replayed tap's `p_ts` is always in the past by replay time, so `least()` returns it completely unchanged, however long the replay was delayed. The one case this does NOT fully cover: a queued replay from a device that was ALSO clock-skewed — its `p_ts` can still be in the future at replay time and gets clamped to roughly replay-time + 10s, which could still beat a genuinely newer write made in the meantime. This is strictly better than before (previously unbounded), just not the same "exactly as before" guarantee a correctly-clocked replay gets — don't claim otherwise in a future comment without re-checking this.
- **Known, accepted limits, not fixed here:** a SLOW-clock tablet is still unaffected by this fix (its genuinely-real taps can still lose to an already-written later timestamp from a correctly-clocked tablet) — this can't be fixed by clamping from below without breaking legitimate old offline replays, which also look like "an old p_ts." A device running more than 10s fast also gets its own back-to-back same-path RPCs (the sync effect doesn't wait for one to finish before sending the next) ordered by arrival-at-server instead of by its own tap order, which could rarely leave a quick tick-then-undo on the same path in the wrong final state — a minor trade-off against the much larger original bug, not a regression.
- **Deployment is NOT part of the normal `git push` flow for this repo** — confirmed `.github/workflows/deploy.yml` only runs `npm ci`/`npm run build`/the GitHub Pages upload, nothing touches the database. This migration was applied directly via `npx supabase db query --remote -f <file> --yes` against the live project, with explicit user sign-off first, and verified with a self-rolling-back `DO $$ ... RAISE EXCEPTION 'ZZTEST PASS...' $$` test block (everything inside it rolls back automatically, so no `ZZTEST-` cleanup was needed) run both against a `pg_temp` copy of the new body AND against the real function after deploying, plus a read-only check that zero existing `key_ts` values were already stored in the future (there weren't, so no one-off data cleanup was needed either).
- **Do NOT run `supabase db push` in this repo** — confirmed the remote `supabase_migrations.schema_migrations` tracking table is stuck at an old migration (`20261024000000`); roughly 29 later migration files, including the original `kt_set_paths` migration itself, were all applied by hand and never recorded there. Running `db push` would try to re-apply all of them. Reconciling that history is separate housekeeping, not something to do incidentally while shipping an unrelated fix.

## §3.3c — a replayed kt_set_paths tick never reconciled its own server response (fixed 2026-11-16, client-only, no DB change)
- The LIVE write path already reconciles a `kt_set_paths` call's own returned `{data, key_ts}` back into state — because the RPC can REJECT one or more paths in a patch (a genuinely newer write already landed for that exact path server-side), and a rejected path runs no UPDATE and triggers NO realtime broadcast, so that response is the only signal a tablet ever gets that its own optimistic guess for that path is wrong.
- `offlineQueue.js`'s `replayQueue` never did this for a REPLAYED call — it called `supabase.rpc(entry.fn, entry.args)` and only checked `{error}`, discarding `data` entirely. A tick made offline (or queued via the session-expiry path, §3.3b) that LOST to a newer write while the device was offline/logged-out still had its queue entry correctly deleted as "replayed successfully" (the RPC call itself didn't error, it just silently rejected that one path) — but the tablet's local state kept showing its own stale, now-wrong value for that path, with nothing to correct it short of a reload or an unrelated future write to the same path.
- **Fix, no duplicated logic**: the live path's own reconciliation was extracted verbatim into `ktReconcileOwnWrite(evId, dishKey, patchPaths, result)` inside `App.jsx` (shared by both callers — a fix applied to only one would silently drift from the other, the exact class of bug this codebase has been bitten by before). `replayQueue` now returns `{ replayed, results, pending }` instead of a bare count — `results` is one `{entry, data}` per successfully-replayed entry (ANY action/table, kept fully generic — `data` is `null` for a plain table write, since none of those call `.select()`), `pending` is every entry still left in the queue after this run. A new pure, unit-tested helper (`ktReplayReconcileJobs` in `helpers.js`) picks out the `kt_set_paths` entries from `results` and turns each into a reconciliation job for `App.jsx`'s `ping()` to run through `ktReconcileOwnWrite`.
- **The one replay-only difference from the live path**: a path that a STILL-PENDING entry (one that didn't replay this run, still queued) will write again is skipped — that later entry owns the path and will reconcile itself once it replays. Without this, a replay run that stops partway through the queue (e.g. hits an offline/retryable entry and `break`s) would revert the screen from the user's LATEST still-queued tap back to an earlier already-replayed one, for as long as the device stays offline.
- **A rejected "skip if the local value already differs from this write" alternative**: after a reload, the boot-load's server snapshot can legitimately differ from what a since-accepted replayed write sent, if the replay's own realtime echo hasn't arrived yet — that guard would wrongly leave the screen stuck on the pre-replay boot snapshot in that window. The pending-path-skip approach above has no such failure mode; don't reintroduce the local-value-diff guard without re-checking this.
- **No staleness risk from replay timing**: `kt_set_paths` always reads the row fresh (under its own row lock) at the END of the function, so `result.key_ts` reflects the row as of THIS call's own commit, not anything captured earlier — the exact same per-path `ts < knownTs → skip` guard the live path already uses handles every arrival order (a foreign write that committed before vs. after the replay, its echo arriving before vs. after this response) correctly, with no special-casing needed for "this was queued a while ago."
- This does not change or contradict §3.3b (session-expiry queuing) or the clock-skew clamp migration — `ktSyncedRef`'s own seeding/update timing is untouched, the queue is still the only retry path for a session-auth failure, and a past `p_ts` still passes through the server's clamp unchanged on replay.

## §3.3d — a dropped realtime connection never backfilled what it missed (fixed 2026-11-16, client-only, no DB change)
- Supabase Realtime (Phoenix websocket under `postgres_changes`) does NOT replay missed events after a reconnect. A tablet whose websocket drops for any reason (backgrounded tab, flaky wifi, a laptop lid closed) and later reconnects had NO mechanism to notice anything was missed — it just silently resumed receiving NEW broadcasts, with whatever other devices wrote during the gap never arriving at all, no error, no stale-indicator, nothing short of a manual reload (which re-runs the boot-time `dbLoad('kitchen_tracking', ...)` fetch and gets everything correctly).
- **Fix has three pieces, all client-side:**
  1. `src/lib/db.js` — `kitchenTrackingWindowQuery()` is the SAME 3-day-window query `dbLoad`'s own boot fetch already used, now exported and shared so the catch-up fetch below can reuse it without the two silently drifting apart. `dbSubscribe(table, callback, onStatus)` gained an optional 3rd param passed straight to realtime-js's own `.subscribe(statusCb)` — Phoenix re-fires `'SUBSCRIBED'` on EVERY rejoin, not just the first ever connect, which is exactly the signal needed to tell "just reconnected after a drop" apart from "first ever connect." Every other existing caller is unaffected (the param is optional, `undefined` behaves exactly as before).
  2. `src/utils/helpers.js` — two new PURE, unit-tested functions carry all the actual decision logic, kept out of `App.jsx` on purpose (same reasoning as `ktReplayReconcileJobs` in §3.3c — a bug in pure, tested logic is far cheaper to catch than one buried in a `useEffect` closure). `ktCatchUpOnStatus(state, status)` is a tiny state machine (`{everSubscribed, live, gapGen}`) that returns `{next, fire, markOwed}` — `fire` is true ONLY on a `'SUBSCRIBED'` that follows at least one prior `'SUBSCRIBED'` (a genuine reconnect, not the first connect); `markOwed` is set as soon as a drop is first detected (not deferred to the reconnect) so the own-echo problem below (piece 3) is guarded from the moment the gap actually starts, not just once it ends. `ktCatchUpWaitMs(now, lastStartAt, minIntervalMs)` throttles repeated reconnects (a flapping connection re-triggering `'SUBSCRIBED'` over and over) to at most one fetch per `KT_CATCHUP_MIN_INTERVAL_MS` (15s).
  3. `src/App.jsx` — the kitchen_tracking realtime handler's own INSERT/UPDATE body (previously inline in the `dbSubscribe('kitchen_tracking', ...)` callback) was extracted VERBATIM into a new component-scope function, `ktApplyServerRow(row, opts)`, so there is exactly ONE copy of the per-path merge/strict-newer-than logic for BOTH the live realtime callback and the new catch-up fetch to call — a fix to one path could otherwise silently drift from the other, the same class of bug §3.3c's `ktReconcileOwnWrite` extraction already guards against. `onKtStatus` (passed as `dbSubscribe`'s new 3rd arg) runs every status through `ktCatchUpOnStatus` and, on `fire`, calls `ktRequestCatchUp()` → (after `ktCatchUpWaitMs`'s throttle) `ktRunCatchUp()`, which re-fetches the same 3-day window via `kitchenTrackingWindowQuery` and feeds every row through `ktApplyServerRow(row, {skipOwnEcho:false})`.
- **Why `skipOwnEcho:false` for the catch-up fetch, when the live path skips a row whose `client_id` is this tablet's own**: `client_id`/`client_write_ts` on a `kitchen_tracking` row only record that row's LAST writer — not "every path in this row was last written by this tablet." A row this tablet itself wrote moments before the gap can still carry a FOREIGN path that a different device wrote WHILE this tablet was disconnected and the row happened not to change writer again afterward. Trusting `client_id` during catch-up would silently skip exactly the data the catch-up exists to recover. The existing per-path strict-greater-than guard (`ktPathTsRef`, unchanged) is what actually decides each path correctly regardless of who wrote the row — `client_id` was never the real authority, just a shortcut that's safe on the live path (where the own-write's OWN response already reconciled every path it touched, via §3.3c's `ktReconcileOwnWrite`) and unsafe here.
- **Why the own-echo branch needed its own gate (`ktCatchUpOwedRef`)**: the live handler's own-echo branch unconditionally raised `ktPathTsRef` for every path in an echoed row, on the theory that "we already have this value, just record its timestamp." During a gap, that's no longer safe — an echo for THIS tablet's own last write to the row can still carry a FOREIGN path's key_ts that this tablet never actually received the value for. Raising `ktPathTsRef` for that path from the echo alone (without ever applying the value) would make the later catch-up fetch see that path as "not strictly newer than what's already known" and skip it FOREVER, even though the tablet never actually got the data. `ktCatchUpOwedRef` (a ref, not state — cleared from inside `ktRunCatchUp`'s own promise resolution, not synchronously) gates that raise off for exactly the window between a detected drop and a successfully-completed catch-up; `ktCatchUpOnStatus`'s `markOwed` is what sets it, as early as the drop itself (not deferred to the reconnect), and `ktRunCatchUp` clears it once its fetch's rows have all been applied.
- **Caught by adversarial review, fixed before push: a SLOW catch-up fetch could clear the owed-ref for a NEWER gap it knew nothing about.** On a flapping connection (drop → reconnect → drop again → reconnect, each bumping `gapGen`), a first catch-up fetch that happens to be slow (bad network) can still be in flight when a second drop+reconnect cycle starts its own (separately throttled) catch-up. The first fetch's `.then`/`.catch` originally cleared `ktCatchUpOwedRef` unconditionally on completion — if that completion lands AFTER the second gap has already opened, it wrongly un-gates the own-echo raise for a gap the first fetch's stale snapshot never covered, letting a foreign path's timestamp get raised (and then permanently skipped by the second, real catch-up) exactly the way this whole mechanism exists to prevent. Fixed by capturing `ktCatchUpStateRef.current.gapGen` at the START of each `ktRunCatchUp` call and only clearing the owed ref (on success OR on giving up) if the generation is still the same AND the connection is still live — otherwise a newer gap's own catch-up is left to clear it instead. Also fixed in the same pass: the failure-retry `setTimeout` now clears any previously-scheduled `ktCatchUpTimerRef` first instead of silently overwriting it (that stale timer firing later was harmless — `ktRunCatchUp` re-checks `ktDisposed`/state regardless — but was still an orphaned timer worth not leaving around).
- **Giving up, not retrying forever**: a catch-up fetch that fails (network blip right as it reconnects, etc.) retries up to `KT_CATCHUP_MAX_FAILURES` (3) times at the same throttle interval; after that it explicitly clears `ktCatchUpOwedRef` anyway and logs an error, accepting that this particular gap's data may stay missing until the NEXT genuine reconnect — leaving the ref stuck on `true` forever would block the own-echo raise for every future write this tablet ever makes, which is strictly worse than the gap it exists to protect against.
- **`ktDisposed`** (a plain closure `let`, not a ref) guards every async continuation this effect starts (the catch-up fetch's `.then`/`.catch`, its retry `setTimeout`) against firing after the effect's own cleanup has already run — set to `true` as the very first line of the cleanup, before `u5()` tears down the subscription itself, and the pending timer is explicitly cleared there too.
- Covered by ~10 new unit tests for `ktCatchUpOnStatus`/`ktCatchUpWaitMs` in `helpers.test.js` (pure functions, no mocking needed) — see "Testing" section for the current total.

## A placement tag pointing at a package SUBSECTION or "<id>__unplaced" fell through to Extras/Other (fixed 2026-11-16, client-only, no DB change)
- A per-event `sectionOverrides`/`menu_section_overrides` tag can point at any of: a real `dish_catalogue_sections` id, a package section's own id, a package SUBSECTION's own id, or an `"<id>__unplaced"` synthetic id. The resolution step that turns this into "which real catalogue section does this dish belong to" (used for FP print grouping/headings, and for writing a new custom dish's `dishes_master.section_id`) only ever looked at TOP-LEVEL package sections — a tag on a subsection, or an `__unplaced` bucket, resolved to nothing and silently printed under "Extras"/"Other" even though the builder's own Items-tab UI (`useMenuItemGrouping.js`) already showed that same dish correctly placed.
- This had THREE separate near-duplicate implementations of the same lookup, all missing subsections identically: `EventMenuBuilderView.jsx`'s `effectiveSectionIdByDish` memo, the shared `src/lib/catalogueSection.js`'s `resolveOverrideToCatalogueSectionId` (whose own header comment admitted "Package subsections are deliberately NOT resolved here... extending that is a separate decision" — this fix IS that decision), and `MenuEditor.jsx`'s own inline `pkgSections.find(s => s.id === rawSec)` (a third copy the first two investigations missed entirely, found only by re-reading every call site before planning this fix).
- **Fix, one shared implementation**: `catalogueSection.js` now exports `buildOverrideResolver(catalogueSections, pkgSections)` — builds a flattened `{id -> catalogue_section_id}` map over BOTH top-level package sections and their `subsections[]` in one pass, then returns a `resolve(rawId)` closure. `resolveOverrideToCatalogueSectionId` is now a one-line wrapper around it. `EventMenuBuilderView.jsx`'s `effectiveSectionIdByDish` was rewritten to CALL `buildOverrideResolver` instead of keeping its own separate inline copy — the "must stay identical" comment that used to be the only thing keeping the two in sync is gone because there is only one implementation left to drift. `MenuEditor.jsx`'s custom-dish flow now calls the new `packageCatalogueLinkFor(rawId, pkgSections)` (same flattening, but returns the raw unverified link — this file verifies candidates against the DB one at a time rather than holding a full catalogue list) instead of its own inline `.find()`.
- **Subsection fallback precedence**: a subsection resolves through its OWN `catalogue_section_id` link when it has one, else falls back to its PARENT top-level section's link — the SAME precedence `src/lib/eventItems.js`'s `buildEventDeptContext` already uses for `sales_dept` (`sub.sales_dept || dept`). A subsection's own link is trusted as-is: if it points at a catalogue id that no longer exists, this resolves to `null` rather than trying the parent's link instead (an invalid link is a data problem to surface, not paper over — and `MenuEditor.jsx` only ever verifies ONE candidate against the DB, so trying a second would need restructuring that file too).
- **`"<id>__unplaced"` always strips back to a TOP-LEVEL id** (a package section's own id, or a catalogue section id) — confirmed by reading every place `useMenuItemGrouping.js` constructs one (`labelSec.id+'__unplaced'`, `targetId+'__unplaced'`); it's never built from a subsection's id. It means "doesn't belong to any more specific subsection," not "belongs to no section," so it resolves exactly like the bare id with the suffix stripped (same `indexOf('__unplaced')`/`slice` pattern already used in `eventItems.js` and `useMenuItemGrouping.js`).
- **No id collision risk**: package section ids (`genSecId()`) and subsection ids (`genSubId()`) in `MenuPackagesView.jsx` are generated with disjoint `sec_`/`sub_` prefixes (plus timestamp+random), and catalogue ids are a completely separate id space — flattening subsection ids into the same lookup map as top-level section ids can't collide with either.
- `FunctionPlanPrintView.jsx` needed NO change — it only ever consumes `effectiveSectionIdByDish`'s output (`dishSectionOrder`/`dishSectionName`), so it's fixed automatically once that memo resolves correctly; it was never a second place carrying its own copy of this bug.
- `catalogueSection.test.js` rewritten: a bare subsection id and `"<id>__unplaced"` used to assert `null` (documenting the gap as "known, consistent," not a bug) — those now assert the correct resolved value, plus new cases for a subsection with its own link beating its parent's, a subsection falling back to an unlinked-vs-linked parent, and `buildOverrideResolver`/`packageCatalogueLinkFor` directly.
- **Caught by adversarial review, fixed before push: the parent-link fallback ignored department, and `"<id>__unplaced"` CAN be built from a subsection's own id, not only a top-level one.** (1) `useMenuItemGrouping.js`'s own department-routing logic (`matchingSubs`/`ownMatches`, ~line 632-634) deliberately refuses to inherit a parent's catalogue link for a subsection routed to a DIFFERENT `sales_dept` — the first version of this fix didn't carry that same guard into `buildPkgLink`, so a subsection explicitly routed to a different department (e.g. a bev-dept "Fresh Juice" subsection under an otherwise kit-dept parent) could inherit its kit-dept parent's catalogue link, which then gets written PERMANENTLY into `dishes_master.section_id` for any custom dish tagged to it via `addCustomDish`/`MenuEditor`. Fixed by only inheriting the parent's link when `(sub.sales_dept || secDept) === secDept`. (2) The original comment claimed `"<id>__unplaced"` ids are only ever built from a TOP-LEVEL id — false: `useMenuItemGrouping.js`'s `resolveOwnDishes` is called with a SUBSECTION as `labelSec` too (~line 654, when that subsection's own catalogue link itself has further catalogue subsections), producing `sub.id+'__unplaced'`. The resolution logic already handled this correctly by construction (strip-then-lookup works the same for any id shape) — only the comment and the test coverage were wrong; added `sub_1__unplaced`/`sub_2__unplaced` test cases and corrected the comment.
- Also deduplicated: the pkgSections-flattening loop (top-level + subsections → `{id -> catalogue_section_id}`) now lives in one private `buildPkgLink`, called by both `buildOverrideResolver` and `packageCatalogueLinkFor`, instead of being copy-pasted in each.
- **Known, separate, pre-existing bug this review surfaced but did NOT fix at the time (same bug class, different code path)**: the DEPARTMENT-routing lookups (`useMenuItemGrouping.js`'s `sectionOverrideDept` ~line 210-223, and `src/lib/eventItems.js`'s `deptForOverrideTarget` ~line 36-47) ALSO only check top-level package sections for an override target, with no subsection flattening — a dish overridden directly to a subsection with its own distinct `sales_dept` gets counted and mirrored to Kitchen/Ops under the wrong department. **Fixed 2026-11-17, see the next section.**

## A placement tag on a package subsection routed dept-counting/mirroring to the wrong department (fixed 2026-11-17, client-only, no DB change)
- Same bug class as the item above, different code path: a `sectionOverrides`/`menu_section_overrides` tag pointing at a package SUBSECTION needs its sales_dept resolved (for dept-tab counts, for `events.menu`'s Kitchen mirror, for Ops screens like Beverages/Fruits) the same way a catalogue section's placement needed its CATALOGUE section id resolved (the fix shipped just before this one). This resolution existed in THREE near-identical copies, and TWO of the three had the top-level-only gap:
  1. `useMenuItemGrouping.js`'s `sectionOverrideDept` memo (~line 210) — buggy, top-level only.
  2. `useMenuItemGrouping.js`'s `groupedByPkgSection` memo's own inline `deptForTargetId` (~line 707) — already CORRECT (had a subsection-search loop with the right `sub.sales_dept || sec.sales_dept || 'kit'` fallback) — found by actually reading this file end to end before assuming the bug was uniform everywhere.
  3. `src/lib/eventItems.js`'s standalone `deptForOverrideTarget` (~line 36) — buggy, top-level only, used by `buildEventDeptContext` for every non-Kitchen Ops screen's dept-filtered dish list (see `eventItems.js`'s own header comment on why this file keeps a standalone copy of dept-resolution logic independent of React).
- **Fix**: extracted the one CORRECT version (copy #2 above) into a new shared `src/lib/sectionDept.js` → `resolveDeptForOverrideTarget(rawId, pkgSections, catalogueSections)`. All three call sites now call this one function instead of keeping their own copies — including copy #2, which was already right, specifically so there is nothing left in the codebase that could silently re-drift the next time someone touches one copy and not the others (the exact failure mode `catalogueSection.js`'s consolidation and this one both exist to close off).
- Precedence, unchanged from the one correct copy: a subsection resolves through its own `sales_dept` if set, else its parent top-level section's, else `'kit'`; a catalogue section (a different id space entirely, reached only when nothing in `pkgSections` matches) resolves through its own `sales_dept`, else its parent CATALOGUE section's, else `'kit'`; `"<id>__unplaced"` resolves exactly like the bare id (stripped the same `indexOf`/`slice` way as the catalogue-id fix).
- 13 new unit tests in `src/lib/sectionDept.test.js` (new 6th test file — see "Testing" section).

## Three separate per-dish "ready" readers were stuck permanently at zero (fixed 2026-11-22, client-only, no DB change)
- Every live write of a dish's `ready` flag keys its `kitchen_tracking` row by NAME — `dk(evId, dishName)` = `evId+"|"+dishName`, confirmed the only reachable writer: `KitchenHub.jsx`'s own `markReady`/ready-modal path has no caller anywhere (`readyModal` is never set — dead code, left alone, flagged in Open Items instead of resurrected), so `EventDayTab.jsx`'s "Final Cooking" sign-off button (~line 1714, `setDs(dish.fEvId, dish.fIdx, {ready:true,...}, dish)`, where `dish` always carries `.name`) is the ONLY place `ready` is ever actually set.
- Seven separate READ sites across `Dashboard.jsx` and `DeptView.jsx` built their own lookup key instead, each getting it wrong a different way — none of them ever matched a real row, so every one of these counters/badges showed 0/stuck-false regardless of real kitchen progress, with no error anywhere to notice it by:
  - `Dashboard.jsx` (Today's Events ready badge) and `DeptView.jsx`'s Kitchen Tasks tab: `evId+"|"+idx` — the OLD index-based key format nothing writes any more (per EventDayTab.jsx's own comment, new writes only ever use the name-keyed `dk()`). Dashboard.jsx's version was doubly wrong: `idx` was the index into a Beverages-FILTERED array, not even the real per-event index.
  - `DeptView.jsx`'s Kitchen Pickup tab, Loading Checklist tab, and ODC bookings tab (5 separate read sites across these three): `` `d_${idx}` `` — an entirely invented key shape that never matched any writer, ever, in any version of this codebase (confirmed via grep — these are READ-only, with zero write sites anywhere in `src/`).
- **Fix**: new shared `src/lib/kitchenDishKey.js` (`kitchenDishKey`/`kitchenDishState`/`isKitchenDishReady`) — the one place that knows the real key shape, same consolidation pattern as `catalogueSection.js`/`sectionDept.js` this session. All 7 read sites now go through it, reading by DISH NAME (the array element itself, in every one of these call sites — confirmed each iterates a plain array of dish-name strings) instead of array position, so filtering an array for display (Beverages/Fruits dropped) can never again break the lookup the way it did at 3 of these 7 sites. `EventDayTab.jsx`'s and `KitchenHub.jsx`'s own `dk()` now delegate to the same shared function, so there's only one implementation left for a future change to diverge from.
- **DeptView.jsx's Kitchen Tasks tab had a SECOND, independent bug** in the same block: its "done" percentage read `safeArr(tracked?.done)` — nothing anywhere writes a `.done` array either (real per-step progress lives in the `manual` map, keyed by step index, written by `markManual`). Fixed by reusing `stepDone` (moved from `EventDayTab.jsx` into `helpers.js` so `DeptView.jsx` can share the exact same check instead of reinventing a simpler one that would miss substeps and the 3 legacy `manual`-key shapes `stepDone` already handles) for a best-effort percent, short-circuited to 100% once `tracked.ready` is true.
- **DeptView.jsx's Kitchen Pickup tab's per-dish `isDispatched`** (`!!d.dispatchReady`) was ALSO folded with the real, written whole-event `__dispatch_ready` flag (`isDispatched = !!d.dispatchReady || fullDispatched`) — without this, now that `ready` correctly resolves, every dish would show a permanently-stuck "🔔 Ready for Pickup" pulsing badge even after the whole function had actually been dispatched, since nothing anywhere writes the per-dish `dispatchReady`/`dispatchAt` fields (confirmed: reads only, zero writers in `src/`). The dead, never-read-again `dispatchedItems` variable at the same site was deleted.
- **Deliberately NOT built**: a real "mark this one dish picked up" UI control. Per this project's own "never guess on ambiguity" rule, inventing that is a product decision, not a bug fix — flagged in Open Items (§7) instead, alongside the separately-dead `KitchenHub.jsx` `markReady`/ready-modal path, for a human to decide whether to build per-dish pickup tracking or remove the now-better-but-still-partly-decorative badge.
- 8 new unit tests in `src/lib/kitchenDishKey.test.js` (new file) plus 7 new `stepDone` tests in `helpers.test.js` (moved there from `EventDayTab.jsx`, now exported/shared) — see "Testing" section for the current total.
- **Caught by adversarial review, fixed before push: the key-shape fix was correct but still counted against the WRONG total.** All 7 readers' denominator was `ev.menu` filtered only by "not Beverages"/"not Beverages or Fruits" — but Kitchen's own "Final Cooking" sign-off screen (`EventDayTab.jsx`'s `menuArr`+`byDish` loop, the only place `ready` is ever written) ALSO never shows, and therefore can never sign off: a whole event with `external_caterer` set, any dish in `outsourced_dishes`, and any dish name pinned to a non-kitchen department (`pinnedDeptForDish` — ice cream/tea/coffee → bev, independent of its catalogue section). An event with any of those dishes could reach a correct `ready` flag on every dish Kitchen actually touches and STILL never show "all ready," since the denominator kept counting dishes Kitchen was never going to sign off in the first place. Before this fix everything read 0 anyway, so this didn't make anything worse than it already was — but it meant the newly "fixed" counters still wouldn't reach N/N for a large share of real events.
- **Fix**: new `kitchenTrackableDishes(ev)` in `kitchenDishKey.js`, extracted from (and now the single source of truth for) `EventDayTab.jsx`'s own `menuArr`+`byDish` filter — `EventDayTab.jsx`'s `menuArr` now delegates to it too, so the one screen that actually writes `ready` and the 7 screens that read it can never again disagree about which dishes are even in play. All 7 reader sites now build their dish list from this function instead of their own ad-hoc Beverages/Fruits-only filter.
- **Caught by a second adversarial review round: the first version of this fix wasn't quite a no-op for `EventDayTab.jsx` itself.** `kitchenTrackableDishes` folded the Beverages-category/fruit-selection filter together with the caterer/outsourced/pinned-dept filter into ONE function, and `menuArr` delegated straight to it — but `EventDayTab.jsx`'s `byDish` loop applies its Beverages/fruit filter AFTER indexing (`menuArr(ev).forEach((name, idx) => {... if (bev/fruit) return; ...})`), and that `idx` becomes `fIdx`/`fns[].idx`, which `ds()`/`setDs()` still use as a fallback key for any `kitchen_tracking` row written before the name-keyed `dk()` existed (`dkLegacy`, `evId|idx`). Pre-merging the filters meant every dish AFTER a Beverages/fruit dish in the menu got a smaller `idx` than before, so an old legacy-keyed row could resolve to the WRONG dish. Low real-world impact (legacy rows are all over a month old), but not a true no-op. **Fix**: split into `kitchenMenuArr(ev)` (caterer/outsourced/pinned-dept only — what `EventDayTab.jsx`'s `menuArr` now delegates to, keeping its `idx` assignment byte-for-byte identical to before) and `kitchenTrackableDishes(ev) = kitchenMenuArr(ev).filter(bev/fruit)` (what every OTHER reader uses). `EventDayTab.jsx`'s `byDish` loop keeps applying the Beverages/fruit `return` inline, exactly as before.
- **Known, accepted, NOT fixed — a one-day risk on deploy**: `DeptView.jsx`'s Loading Checklist keys its saved checkboxes by POSITION (`"food_"+i` against the filtered `menu` array, persisted via `persistCheck`), not by dish name. Since the filtered dish list is now shorter for any event with an outsourced/pinned-dept/external-caterer dish (dishes that used to be counted are now correctly excluded), a checkbox ticked before this deploys could show against a different dish's row for any event still mid-loading across the deploy. This was already a fragile, position-keyed design before this change; not addressed here (deploying outside active loading hours avoids it entirely for this one release).
- **Known, NOT touched — a second, much larger copy of this same menu-filtering logic**: `KitchenHub.jsx` has its own entirely separate `menuArr(ev)` (~line 337, with ~14 call sites across Planning/Closing/Analytics/LMS-sync features) and its own Beverages check (`getSectionForDish(name)==="Beverages"`). It is NOT part of this fix — `KitchenHub.jsx`'s own `ready`-writing path (`markReady`) is dead code (see the Open Items row above), so this duplicate doesn't affect the bug just fixed, and consolidating a ~9000-line file's own long-standing helper touching 14+ unrelated features was judged out of scope for this pass. Flagged for a future, dedicated look.

## A PARTIAL kitchen_tracking reset left the shared Combined-view bucket stale (fixed 2026-11-22, client-only, no DB change)
- `KitchenHub.jsx`'s reset picker deletes each selected function's own `kitchen_tracking` row, plus the day's shared `"__combined_"+day` bucket row — but ONLY when EVERY function that day is selected (`allSelected`). This is deliberate: wiping the combined bucket on a partial reset would also erase the OTHER, non-reset functions' own combined progress.
- The problem this left: `setDs()` (`EventDayTab.jsx`) mirrors every write BOTH ways — into the writing function's own per-event row AND into the shared combined bucket's per-dish-NAME entry, via `mergeDishState` (a deep, additive merge, never a replace). `ds()`'s own combined-view read then folds each CONTRIBUTING function's current row ON TOP of the combined row — it never subtracts a function that's gone. So resetting function A alone deleted `kt[A.id]` entirely, but the combined bucket kept showing whatever A had contributed before, FOREVER: Combined view for one of A's dishes folded `fnRow={}` (A's row, now gone) onto the UNCHANGED stale combined row, so any field only A had ever set survived there with nothing to ever clear it, while a field also legitimately set by a surviving function B got mixed in indistinguishably (a merge keeps no provenance of which function set what).
- **Fix**: new `combinedBucketAfterPartialReset(kt, combinedId, resetEvIds, survivingEvIds)` in `kitchenDishKey.js`, called from `runReset` (now taking an optional 4th `partial` arg, built by the picker's `onConfirm` whenever `!allSelected`) inside the SAME `setKitchenTracking` update that deletes the reset rows (so it reads the latest state, not a possibly-stale prop, and can't race a realtime echo landing mid-reset). For every dish name found in a RESET event's own existing row (never an event's `.menu`/`menuArr` — see below for why), it rebuilds that dish's combined-bucket entry from scratch by folding together ONLY the surviving functions' CURRENT per-event rows, via the same `mergeDishState` `setDs` already uses — replacing the stale entry outright rather than merging onto it, since merging onto known-stale data is the bug itself. If no surviving function has any real tracked data for that dish, the entry is dropped entirely instead (nothing legitimate is left to show) and its key is reported back via `orphanKeys`.
- **Why `null`, not just omission, for a field that needs clearing**: `diffDishState` (the function that turns a state change into the patch `kt_set_paths` actually uploads) only ever iterates keys PRESENT in the new value — a key silently absent from the recomputed row is never diffed, never uploaded, and the server-side row stays stale forever. A new `tombstoneAgainst(oldEntry, freshEntry)` helper explicitly writes `null` for every field the OLD combined entry had that the fresh fold doesn't (both top-level, and per sub-key inside each step-map — `manual`/`starts`/etc., the same `DISH_STEP_MAPS` list `mergeDishState` itself already merges one level deep, now exported from `helpers.js`) — `mergeDishState`'s own spread-based merge already treats an explicit `null` as a real overwrite at both levels, so this flows straight through the EXISTING sync effect with no extra code needed there. A dish the recompute drops ENTIRELY (no survivor at all) still needs its OWN explicit server-side delete though — the ordinary sync effect never uploads a key's outright disappearance — so `runReset` issues a second `kitchen_tracking` delete scoped to `(ev_id = combinedId) AND (dish_key IN orphanKeys)`, chained after the existing reset delete succeeds.
- **`mesaDone` is handled as its own case, not tombstoned**: confirmed by reading `setDs`'s own comments in both files — `mesaDone` is explicitly EXCLUDED from mirroring in either direction between the combined bucket and any per-event row (it only ever exists standalone, written directly to the combined bucket by the "Mark prep done" bulk action). Since no per-event row can ever contribute or echo it, the recompute explicitly carries over the OLD combined entry's `mesaDone` as-is (if it had one) rather than losing it to the fold/tombstone logic — resetting one function shouldn't silently cancel a whole day's bulk D-1 prep sign-off.
- **Deliberately does NOT use any event's `.menu`/`menuArr`/`kitchenMenuArr`/`kitchenTrackableDishes` to decide which dishes to recompute or who "shares" one** — a dish renamed, removed from a menu, or reclassified (pinned dept, outsourced, Prep Day vs. Final Cooking's own separate dish-filtering) since it was last tracked could otherwise make this miss a dish or wrongly treat a function as sharing/not-sharing one. It only ever asks two purely data-driven questions: "does the reset event's OWN existing row name this dish" and "does a surviving event's OWN existing row have real data for this exact name" — both answerable straight from `kt` with zero dependency on which menu-filtering convention is authoritative for which tracking mode. A legacy index-keyed row (`evId|<n>`, from before dishes were tracked by name) found in a reset event's own row is skipped rather than guessed at, for the same reason — matching this codebase's established "never guess on ambiguity" rule, and already low-impact (such rows are over a month old).
- **Caught by an unusually thorough adversarial review (this is the riskiest logic shipped this session — shared multi-function state, touched by a destructive admin action — reviewed accordingly), four real bugs in the first version, fixed before push:**
  1. **A combined-only `mesaDone` survived forever once the one function that ever tracked the dish was reset, with no surviving function to legitimately still mean it.** `mesaDone` has NO per-event echo at all (see above) — the original logic treated "old entry had mesaDone" as reason enough to keep the whole dish entry alive, even when NO surviving function had any real per-event data for it. Fixed: `mesaDone` is now preserved ONLY alongside real surviving per-event data for that same dish — if nobody survives with real data, the whole entry (mesaDone included) is orphaned instead.
  2. **Manufacturing a brand-new combined entry for a dish the bucket never had one for.** If a reset event's own row named a dish the combined bucket had NO prior entry for, the original logic still built a fresh entry purely from a surviving function's data — but a reset function's own per-event view falls back to the combined entry whenever its own row is empty, so this made a just-reset function's view show a DIFFERENT function's progress, which it never did before this fix existed. Fixed: skip a dish entirely (`if (!oldEntry) return;`) when the combined bucket never had an entry for it — nothing stale to correct means nothing to touch.
  3. **The correction could reach the server even if the underlying per-event delete FAILED.** The original `runReset` applied the combined-bucket correction to local state in the SAME optimistic update as the per-event delete, before the server had confirmed anything — if the Supabase delete then failed, the ordinary sync effect had already pushed the correction's null-patches to the server, leaving a worse state than before (server showing a function's contribution nulled out of the combined bucket, while that same function's own rows — the delete that just failed — still held its real data). Fixed: the correction is now COMPUTED early (it needs the reset events' own rows, which are about to be deleted) but only APPLIED to local state (a second `setKitchenTracking` call, plus the orphan-keys delete) after the primary per-event delete confirms success server-side.
  - **Known, accepted residual risks, NOT fixed (documented, not engineered around)**: (a) if the orphan-keys delete itself fails or the tab closes before it completes, the server keeps a stale orphaned `dish|X` row, which the boot-time merge (adds/overwrites, never removes — the same merge-only-adds pattern behind §3.3d) brings back on the next reload; re-running the reset afterward fixes it, since the reset event's row reappears and gets treated as touched again. This is the SAME class of risk the original (pre-this-fix) per-event delete already had — no retry/offline-queue exists for any part of `runReset`, by original design, and adding one here would be a much larger, separate undertaking than this fix's scope. (b) A null-valued `starts` entry left by this correction (or by Undo, which already writes `starts:{sk:null}` — pre-existing) can make a stats-tile reader that only checks `Object.keys(x).length>0` (e.g. Event Day's "Cooking" count) count a dish as in-progress when every value is actually null — pre-existing display bug, this fix just makes it somewhat more reachable; low severity, cosmetic only. (c) A narrow (millisecond-scale) race exists if a live tablet writes a genuine combined-bucket update for the SAME dish between this function reading `kt` and the correction being applied — low impact (the surviving function's own row is untouched and gets re-folded correctly at read time in Event Day; only Prep Day Combined's own non-folding read is affected, and only transiently).
- **Caught by a SECOND, focused review round on just these three fixes: fix 3 itself introduced a real race, with genuine data-loss potential.** The deferred `setKitchenTracking` call wrote `correction.row` — a snapshot computed from `p` BEFORE the primary per-event delete was even sent — wholesale into `kt[combinedId]` AFTER the delete's round-trip (hundreds of ms to seconds on slow wifi). Anything that changed the combined bucket in that gap (a realtime echo from another tablet, a local tap on an UNTOUCHED dish, a survivor starting a touched dish) was silently reverted by that stale overwrite, and in some cases (a value genuinely changed, e.g. an Undo flipping `true`→`false`) the REVERTED value then went back out through the ordinary sync effect with a fresh timestamp, winning last-write-wins and overwriting another tablet's newer, legitimate change on the SERVER too. `mesaDone` was the worst case (combined-only, never hidden by any per-event fold).
  - **Fix**: split the function in two. `dishesTrackedByEvents(kt, evIds)` — just the dish-NAME extraction from the reset events' own rows — is called EARLY (inside `runReset`'s first `setKitchenTracking`, before those rows are deleted, since it needs them to still exist). `combinedBucketAfterPartialReset(kt, combinedId, touchedNames, survivingEvIds)` now takes that frozen name list (not event ids) and is called LATE — inside a SECOND `setKitchenTracking`, only after the primary delete confirms success, against the LATEST state at that point. Its `nextRow` now starts as a full copy of the CURRENT combined row (`Object.assign({}, oldRow)`, not just non-dish keys), so anything not in `touchedNames` — including anything that changed during the round-trip — survives by construction; only the explicitly-touched dish names are recomputed/orphaned against whatever's actually current.
  - This is also why `runReset`'s own in-code comment now explicitly separates "what to correct" (frozen early) from "the correction itself" (computed late) — conflating the two was exactly the bug.
  - 6 more tests added, including one that directly simulates the two-step sequence with a deliberately LATER `kt` snapshot for the apply step, confirming a concurrent change to an untouched dish survives.
- 30 unit tests for `dishesTrackedByEvents`/`combinedBucketAfterPartialReset` in `kitchenDishKey.test.js` — see "Testing" section for the current total.
- **Caught by a THIRD review round, focused narrowly on the race fix above: the fix relies on a `setKitchenTracking` updater running synchronously the moment it's called, which React does NOT guarantee for a component's SECOND state update in one interaction — confirmed empirically (not just reasoned) against this project's actual installed react-dom build (19.2.6), by writing a real test harness: a fresh component's first `setState(fn)` runs its updater eagerly, but a second `setState(fn)` call (after that component has already re-rendered once from its own earlier update) does NOT, leaving a variable captured from inside it still `null` the very next line.** This hit BOTH `setKitchenTracking` calls in `runReset` — `touchedNames` (computed in the first call) only "happened to work" because it isn't actually read until after a network round-trip, by which point React has always already flushed it in practice (never guaranteed, just empirically reliable given the delay); `correction` (computed in the second call, inside a promise `.then()`) is read on the VERY NEXT LINE with no such delay, so it was reliably still `null` — meaning the orphan-keys delete after it never ran at all, silently reintroducing the exact "stale server row never cleaned up" failure mode this whole fix exists to close, specifically for the orphaned-dish case.
  - **Fix**: `import { flushSync } from "react-dom"`, wrap BOTH `setKitchenTracking(...)` calls in `runReset` in `flushSync(() => { ... })` — forces React to run the updater and commit synchronously regardless of pending-update state, removing the reliance on "usually happens to flush in time" for a guarantee instead. Re-confirmed empirically (same real-react-dom harness technique, extended to match the ACTUAL call shape — inside a promise `.then()` callback, not a synchronous click handler) that `flushSync` correctly fixes this in that exact context, with the updater seeing the latest state and no console warnings/errors.
  - General lesson for this codebase (both this file and any future one): never assume a `setState(updaterFn)` call's updater has run by the very next line unless either (a) it's demonstrably the FIRST state update in a fresh interaction, or (b) it's wrapped in `flushSync`. A delay before the captured value is read (a network round-trip, an `await`) is not a substitute for an actual guarantee.

## FunctionPlanPrintView.jsx's "New section"/"Section removed" blocks keyed React lists by section NAME, which can collide (fixed 2026-11-22, client-only, no DB change)
- `(diff.newSections || []).map(sec => <div key={sec.name}>...)` and `(diff.removedSections || []).map(sec => <div key={'rs-'+sec.name}>...)` — section display NAMES aren't guaranteed unique: a package section and a catalogue section (or two different package sections) can share a display name while being genuinely different sections. Two same-named entries in either list within one dept would collide on their React key, which can make React reuse/mismatch DOM nodes between re-renders (the live FP, not just a static print) instead of rendering both correctly.
- **Fix**: both producers of these lists (`EventMenuBuilderView.jsx`'s `newSectionsByDept` and `menuDiffByDept`'s `removedSections` construction) already had a genuinely unique id available but weren't carrying it through — `newSectionsByDept[dept]` is keyed by the target catalogue section id itself (`targetId`, unique by construction since it's the object's own key), just dropped when `Object.values()` flattens it into an array; `removedSections` is built from `pkgSecsAll` (`MENU_PACKAGE_SECTIONS`'s own package sections), each with its own unique `sec.id` (`genSecId()`-generated). Both now carry `id` through into the pushed/stored object, and `FunctionPlanPrintView.jsx` keys off `sec.id || sec.name` (keeping the name fallback only for safety, since every real entry now always has an id).
- Confirmed via grep this diff logic (`newSectionsByDept`/`menuDiffByDept`) has exactly one producer (`EventMenuBuilderView.jsx`) and `FunctionPlanPrintView.jsx` is its only consumer that renders these two lists — `MenuBuilderView.jsx` (Proposals) has no equivalent copy of this logic, and `FunctionPlanTab.jsx`/`MenuPrintView.jsx` only pass the print view through without building their own.

## menuDiffByDept's "whole section removed" check only looked at a section's OWN direct dishes, never its subsections (fixed 2026-11-22, client-only, no DB change)
- The same `removedSections` construction just touched above (`menuDiffByDept`'s per-dept loop over `pkgSecsAll`) decides whether a package section collapses to a single "Section removed: X" line by checking whether every one of that section's dishes is gone — but it only ever read `sec.dishes` (a section's own DIRECT dish list), never `sec.subsections[].dishes`. A package section with subsections (e.g. "Main Course" > "Hyderabadi Cuisine", the same nesting this session's earlier `catalogueSection.js`/`sectionDept.js` fixes dealt with) could fail this check in either direction: (a) few or no direct dishes of its own meant the section could never collapse at all, even once every one of its subsection dishes was removed — always printing a pile of individual "− dish" bullets instead of the intended one-line summary; (b) worse, if the section's few DIRECT dishes were all removed while a subsection's dishes were still being served, the check could wrongly report the WHOLE section as removed, telling Kitchen a subsection's dishes are gone when they're still on the menu.
- **Fix**: pool a section's own `dishes` together with every one of its `subsections[].dishes` BEFORE filtering/checking "is everything here gone" — one combined dish list per top-level section, matching how this nesting is already handled elsewhere in this file (e.g. `useMenuItemGrouping.js`'s own subsection pooling). Scoped to exactly the existing "is this whole section's dish list gone" check — does not add a new, separate "subsection removed" line item, which would be a bigger feature decision not asked for by this finding.
- **Caught by adversarial review, fixed before push: pooling without deduping could double-count a dish.** `MenuPackagesView.jsx`'s `addDishToSubsection`/`resyncSubsection` only check for an existing name WITHIN the one list they're adding to — never the parent section or a sibling subsection — so the same dish name can legitimately end up listed in both a section's own `dishes` and a subsection's (or in two subsections). Pooling them naively would inflate the print view's displayed "N dishes" count, and — worse — could let a section whose only REAL dish is double-listed this way slip past the existing "more than one dish" collapse threshold (`names.length <= 1`), printing "Section removed — 2 dishes" for what's actually a single dish. Fixed with a plain dedupe (`.filter((n,i,arr)=>arr.indexOf(n)===i)`) right after pooling, matching the same dedupe `flattenSectionsToDishes` (the function that builds this package's own canonical dish list) already does.
- **Known, NOT fixed, non-blocking**: a subsection with its OWN `sales_dept` different from its parent's (e.g. a bev-dept subsection under an otherwise kit-dept parent) is correctly excluded from the parent's dept bucket by this fix — but the loop itself only ever walks TOP-LEVEL sections filtered by `sec.sales_dept`, so that subsection can never collapse into ITS OWN "section removed" line in ITS OWN department either (pre-existing, not a regression — before this fix it could never collapse anywhere). Also reconfirmed: `ProposalsView.jsx`'s own `dishNameToPkgDept` builder has the exact same "only reads `sec.dishes`, ignores subsections" gap — already tracked in Open Items (§7) from item 10's review, not a new finding.

## DishSectionsEditor.jsx's realtime subscription never noticed a NEW dish (fixed 2026-11-22, client-only, no DB change)
- The Dish Library's Sections tab subscribes to `dishes_master` to auto-refresh while open — but with `{ event: 'UPDATE', ... }`, not `'*'` like its sibling `dish_catalogue_sections` subscription right above it in the same effect. A dish added elsewhere while this tab was already open (e.g. a custom dish created from the Build Menu/Items tab, via `createCustomDishInLibrary`) INSERTs a new `dishes_master` row — which this subscription never saw, leaving the Sections tab silently stale until a manual reload, with no indication anything was missing.
- **Fix**: `'UPDATE'` → `'*'`, matching the sibling subscription. `loadData()`'s own query already correctly filters `is_active=true`, so a deactivated dish disappearing on the next reload was already working — this gap was specifically about new dishes never triggering that reload at all.

## Switching an event's package stranded per-dish placement tags pointing at the OLD package's own section ids (fixed 2026-11-22, client-only, no DB change)
- `Dashboard.jsx`'s `syncEventItemsOnPackageChange` (runs whenever an event's menu package is switched) kept `event_items` in sync with the new package's dish list, but never touched `events.menu_section_overrides` — the per-dish placement tag map. A tag that happened to point at the OLD package's own (randomly-generated, package-local) section or subsection id is now pointing at an id that exists in NO other package, including whatever the event just switched to — `resolveOverrideToCatalogueSectionId`/`effectiveSectionIdByDish` (this session's earlier `catalogueSection.js` fix) find no match for it anywhere, so the dish silently strands as a mislabeled "Extras" pill on both the Items tab and the FP print view, with nothing to explain why.
- **Fix**: new `overridesWithoutOldPackageLocalIds(overrides, oldPkgSections)` in `src/lib/menuSectionOverrides.js` — drops exactly the overrides pointing at the OLD package's own top-level OR subsection ids, leaving every other kind of tag (a real catalogue section/subsection id, or the explicit `'__extras__'`) completely untouched, since those are deliberate, catalogue-level placements independent of which package is active and must survive a package switch. `syncEventItemsOnPackageChange` now reads the event's current `menu_section_overrides`, runs this, and writes the corrected map back only if something actually changed. Deliberately does NOT attempt to "migrate" a stale tag to an equivalent section in the new package — there's no reliable correspondence between two different packages' section ids even when they have similarly-named sections, and guessing one risks silently misplacing a dish instead of just leaving it to fall back to its own catalogue section (the same, already-correct behavior a dish with no tag at all gets).
- **Caught by adversarial review, fixed before push — two real bugs in the first version, plus a second code path with the same gap:**
  1. **Package-local ids are NOT always unique across packages, so the original "drop any id found in the old package" rule had false positives.** `MenuPackagesView.jsx`'s `duplicatePackage` regenerates a TOP-LEVEL section's id but keeps every one of its subsections' original ids unchanged (confirmed in `serializeSections`, which only generates a new id when one is missing) — a dish tagged to a subsection shared by both the original and a duplicate could get its STILL-VALID tag stripped on a switch between the two. Separately, a package whose sections were never edited away from their derived default (`getSectionsForPackage`) gets deterministic ids like `sec_0_main_course`, which a second, similarly-never-edited package can independently end up with too. **Fix**: `overridesWithoutOldPackageLocalIds` now takes the NEW package's sections too, and only drops an id that belonged to the OLD package and does NOT also exist in the new one.
  2. **A stale `"<id>__unplaced"` tag (see `catalogueSection.js`) was missed** — the cleanup compared the raw override value directly against the id set, without stripping the `__unplaced` suffix the way every other resolver in this codebase already does, so `sec_1__unplaced` pointing at the old package survived the switch and stranded the dish exactly as before. Fixed by stripping the suffix before matching, same `indexOf`/`slice` convention as `catalogueSection.js`/`sectionDept.js`.
  3. **A second place an event's package can change had the identical gap**: `MenuPackagesView.jsx`'s `commitMenu` ("Quick start from package", `delta.action==='package'`) sets `e.menuPackage`/`e.menu` via the same `setEvents` optimistic-update pattern `Dashboard.jsx` uses, but never touched `menu_section_overrides` either. Fixed the same way, but without an extra DB round-trip — this component already has the event's live `menu_section_overrides` in local state (`selEv`), so the cleanup runs inline and rides along in the same `setEvents` call (which `App.jsx`'s `buildEventRecord` already persists generically, same mechanism that already persists `menuPackage`/`menu` from this exact function).
  - Also fixed in the same pass: a null/undefined entry inside a package's `sections` array (e.g. from a malformed save) would have thrown trying to read `.subsections` off it — guarded.
  - **Known, NOT fixed, non-blocking** (per adversarial review): if `App.jsx`'s own background `menuPackage` write later fails and reverts the event's package locally, the overrides have already been stripped by then, leaving a dish that never actually changed package stranded in Extras — rare, and the pre-existing `event_items` sync had the same exposure already. Also: the cleanup writes straight to the DB (Dashboard.jsx path) or through `setEvents` (MenuPackagesView.jsx path) ahead of any realtime echo, so another already-open tab holding a stale in-memory override blob could briefly resurrect a just-dropped tag if it saves first — a short-window, pre-existing class of staleness, not specific to this fix. A SECOND review round confirmed both fixes are correct and found two more low-risk, non-blocking edge cases, neither new to this diff: a package switch during the brief window before `MENU_PACKAGE_SECTIONS` has finished loading sees an empty old-id set and silently cleans nothing (not worse than before this fix existed); and `MenuEditor.jsx`'s `selectPackage` doesn't block a switch while sections are still loading, which is the same narrow window.
- 13 unit tests in `src/lib/menuSectionOverrides.test.js` (new 8th test file) — see "Testing" section for the current total.

## Items tab (Build Menu) kept showing stale dish placement/price/recipe status for a dish changed elsewhere (fixed 2026-11-22, client-only, no DB change)
- `useMenuItemGrouping.js`'s `allDishes` useMemo (shared by both Proposals' and Booked Functions' Items tabs) only re-reads `getAllDishes()` when `dishLibBump` changes — a per-tab counter each caller bumps ONLY from its own `addCustomDish` path. `getAllDishes()` reads `DISH_MASTER`/`RECIPE_DB`, plain mutable objects — `recipeData.js`'s own `subscribeDishMetaRealtime`/`subscribeRecipeRealtime` already keep THOSE live, app-wide, the moment ANY dish is re-sectioned, reactivated, or given a recipe (from Dish Library, another tablet, even this same tab's own non-`addCustomDish` actions) — but mutating a plain object never triggers a React re-render on its own, so an already-open Items tab had no way to notice and kept serving its mount-time snapshot: wrong section/placement, wrong "has a recipe" status, stale veg/notes/image, until the tab happened to reopen or `dishLibBump` incremented for an unrelated reason.
- **Fix**: the hook now re-reads `getAllDishes()` (via its own internal `catalogueBump` counter, added to `allDishes`'s dependency array alongside `dishLibBump`) whenever any of `DISH_MASTER`/`RECIPE_DB`/`DISH_CAT_MAP`/`DISH_NAME_MAP`/`DISH_HINDI_MAP` changes. Fixed once, in the shared hook, rather than wiring the same thing into both `EventMenuBuilderView.jsx` and `MenuBuilderView.jsx` separately — this hook's own header comment already documents it was built specifically to stop that kind of duplicated-then-drifting logic.
- **Caught by adversarial review, redesigned before push — the first version was both racy and under-scoped.** It opened its own `dbSubscribe('dishes_master', ...)`/`dbSubscribe('recipes', ...)` realtime channels directly in the hook. Two real problems: (1) realtime-js gives NO ordering guarantee between two INDEPENDENT channels receiving the same underlying row change — this hook's own channel could fire and re-read `getAllDishes()` BEFORE `recipeData.js`'s own, separate `subscribeDishMetaRealtime`/`subscribeRecipeRealtime` channel had actually finished patching `DISH_MASTER`/`RECIPE_DB` for that same change, leaving the tab stuck showing the PREVIOUS state until some unrelated LATER change happened to trigger another re-read; (2) it only covered 2 of the 5 maps `allDishes` actually reads — `getCatIdForDish`'s `DISH_CAT_MAP` fallback and `isDishNoSopMarked`'s `DISH_NAME_MAP` check (both from `dish_categories`/`dish_name_map`), and `resolveDishHindi`'s `DISH_HINDI_MAP` (from `dish_hindi_map`) were all left just as stale as before — in particular, mapping a dish to an SOP recipe via DishMappingModal (writes only `dish_name_map`, not `recipes`) was exactly the "given a recipe" case this fix claimed to close, and it wasn't.
  - **Fix**: a new small pub-sub primitive in `recipeData.js` — `onDishDataChange(cb)` registers a listener, returns an unsubscribe function; a private `notifyDishDataChange()` is called from INSIDE every one of `subscribeRecipeRealtime`'s and `subscribeDishMetaRealtime`'s own realtime handlers (for `recipes`, `dish_categories`, `dish_name_map`, `dish_hindi_map`, `dishes_master` — NOT `dish_store_map`, which `allDishes` doesn't read), each call placed AFTER that handler finishes patching its own map. The hook now calls `onDishDataChange` instead of opening any realtime channel of its own, which removes the ordering race by construction (the map is always already patched by the time a listener runs, since the listener is invoked from inside the very code that just patched it) and automatically covers every table that feeds `allDishes`, for free, with zero extra realtime channels per open tab.
  - Also added a 150ms debounce on the hook's own side (clearing/resetting a pending `setTimeout` on each notification before actually bumping `catalogueBump`) — a bulk write (a section drag-reorder, a dish merge, a recipe import) fires one `postgres_changes` event PER ROW as a separate realtime frame; without this, every open Items tab would re-run the whole (non-trivial — it does a `getCatIdForDish`+`resolveDishHindi` lookup per dish) `allDishes` map once per row instead of once per batch.
  - A second review pass confirmed this redesign is correct and found one more small, pre-existing (not a regression) gap: `hydrateRecipeData` (the ONE-TIME boot hydration that first populates all these maps) never called `notifyDishDataChange()` either, so an Items tab mounted in the ~1-second window before boot config finishes loading could keep showing an empty/stale dish list until an unrelated later realtime change happened to notify it. Fixed with the same one-line call at the end of `hydrateRecipeData`.

## A dish's SOP category and its real department can disagree — checking the wrong one made it vanish from EVERY screen (fixed 2026-11-22, client-only, no DB change)
- A dish has TWO independent classifications: its real DEPARTMENT (kit/bev/frt/..., resolved via `src/lib/eventItems.js`'s `resolveDeptForDish` precedence chain — the mechanism `DeptView.jsx`'s Beverages/Fruits Ops screens actually use, via `getEventItemsByDept`), and its SOP/RECIPE CATEGORY (`RECIPE_DB.cats`, via `getCatIdForDish`/`getSectionForDish` in `recipeData.js` — which SOP binder its cooking instructions live under, nothing to do with which department serves it). These CAN legitimately disagree: a dish dept-routed to `'kit'` can have its SOP category filed as "Beverages" (a kitchen-prepared drink base, or just a mis-tagged SOP category).
- Several places across Kitchen/Transport screens decided "should Kitchen track/show this dish" by checking the SOP-category axis (`getCatIdForDish(name)==='beverages'`/`getSectionForDish(name)==='Beverages'`) instead of the real department. The key, previously-unnoticed consequence: `syncAllKitchenMenuMirrors`/`mirrorKitchenMenu` (`eventItems.js`) already write `events.menu` PRE-FILTERED by the REAL department (dropping bev/frt) the moment an event's Items tab has ever been opened (`event_items_initialized`) — so for such an event, re-applying the SOP-category check on top of an ALREADY department-filtered mirror double-filters it, silently dropping a genuinely kit-dept dish whose SOP category happens to be "Beverages." Since the dish is NOT actually bev-dept, Beverages Ops (correctly, via the real department) never shows it either — the dish vanishes from every screen, with nothing to explain why.
- **Fix**: new `isExcludedFromKitchenTracking(name, ev)` in `kitchenDishKey.js` — excludes a fruit-selection dish unconditionally (name-pattern rule, unrelated to either axis); tries to resolve the dish's REAL department synchronously first (see the next entry for why this step was added — a first version skipped straight to trusting `event_items_initialized`, which adversarial review found unsafe); only when that finds no signal either way does it fall back to trusting the department-filtered mirror (if the event is initialized) or the legacy SOP-category heuristic (if not), as a last resort. Wired into every site that was using the wrong check: `kitchenTrackableDishes` (kitchenDishKey.js), `EventDayTab.jsx`'s `byDish` loop, `KitchenHub.jsx`'s two Prep Day dish-list builders, `TransportDispatch.jsx`'s dish-count and per-station grouping, and `DeptView.jsx`'s "Kitchen: Menu" display tab — six call sites across five files, all converged onto one function instead of six independently-drifting copies of the wrong condition.
- **Did NOT touch**: `kitchenMenuArr`'s own index-assignment order (unchanged — the exclusion condition changed, not WHERE/WHEN it runs relative to indexing, preserving the exact legacy per-position `kitchen_tracking` fallback semantics three prior adversarial review rounds specifically protected in an earlier item this session). Did NOT consolidate `KitchenHub.jsx`'s/`TransportDispatch.jsx`'s own separate `menuArr` copies into the shared `kitchenMenuArr` — that's a bigger, separate decision already declined once this session for the same reasoning (a long-standing helper touching many unrelated features in a huge file); only the one-line exclusion CONDITION at each call site was changed.
- **Known, deliberately NOT fixed — a separate, inverse bug in Fruits Ops**: `DeptView.jsx`'s Fruits Ops tabs (multiple sites) select `sectionForDish(d)==="Fruits"` (the SOP-category axis again) OUT OF `ev.menu` — which, for an initialized event, is the KITCHEN mirror that's ALREADY had fruit-dept dishes removed from it. This is the mirror image of the bug just fixed, but in Fruits Ops's OWN screen rather than Kitchen's — flagged for its own separate pass, not fixed here (different root cause shape, reads from the wrong source array entirely rather than double-filtering the right one).
- **Known, accepted gap**: a genuinely-new dish added to an ALREADY-initialized event via certain paths (a package "quick start," `MenuPackagesView.jsx`'s `applyMenuDelta`) can briefly leave `events.menu` holding an unfiltered, every-department snapshot before the next boot-time/Items-tab-open heal re-derives the correct mirror — in that narrow window, a genuine bev-dept drink could transiently show in Kitchen. Self-healing (the next mirror sync corrects it), unlike the bug just fixed (which was invisible and permanent) — not addressed here.
- **Caught by adversarial review, fixed before push — `event_items_initialized` alone is NOT a reliable signal that `events.menu` has actually been re-mirrored to the real department yet.** The first version trusted `event_items_initialized` unconditionally (if true, never re-check department at all) — but several paths set that flag true while leaving `events.menu` as the raw, every-department package list for a while longer: `MenuPackagesView.jsx`'s "Quick start from package" / `Dashboard.jsx`'s package-switch both set the flag without re-mirroring immediately afterward; and an event whose REAL kit-dept menu is genuinely empty gets stuck in a tug-of-war where the UI's own package-list fallback (App.jsx) keeps re-populating `ev.menu` with the full, unfiltered package list even as the mirror sync keeps trying (and failing) to write `[]`. Trusting the flag blindly in those states would have let a genuine bev/frt dish LEAK INTO Kitchen tracking — trading the original bug for a real regression in the opposite direction.
  - **Fix**: `isExcludedFromKitchenTracking` now ALWAYS tries to resolve a dish's REAL department first, synchronously, from data already in memory — a name-pinned dept (`pinnedDeptForDish`), the package's own section/subsection `sales_dept` for that dish (walking `MENU_PACKAGE_SECTIONS[ev.menuPackage]`, subsection falling back to its parent's dept, same precedence as `sectionDept.js`/`eventItems.js`), and a per-event placement-tag override (`ev.menu_section_overrides`, resolved via the already-shared `resolveDeptForOverrideTarget`). This mirrors `resolveDeptForDish`'s own precedence minus the two layers that genuinely need an async fetch (a catalogue section's own `sales_dept`, `sales_items_meta`) — not available to a pure function given only a dish name and an event object. Only when NONE of these synchronous signals say anything does it fall back to trusting the mirror (if initialized) or the legacy SOP-category heuristic (if not) — exactly as before, now as the LAST resort rather than the only one.
  - 6 more unit tests added, covering a package-section bev dish, a package-subsection frt dish (inheriting dept from its own `sales_dept`, not its kit-dept parent), a package-section kit dish (correctly kept), an ad-hoc dish reachable only via a per-event override tag, confirmation the original SOP-category-only fix still holds when the real-department check finds no signal either way, and that a name-pin wins over a conflicting package placement.
- 13 new/changed unit tests in `kitchenDishKey.test.js` (`isExcludedFromKitchenTracking`'s synchronous real-department check, `kitchenMenuArr` index-stability, plus a `kitchenTrackableDishes` initialized-event case) — see "Testing" section for the current total.
- **Caught by a SECOND adversarial review round, fixed before push — `realDeptExcludesDish` itself checked its layers in the WRONG ORDER relative to `resolveDeptForDish`'s real precedence.** The first version of this new synchronous check scanned the package-section/subsection list BEFORE consulting `ev.menu_section_overrides`, and used first-match-wins when a dish name appeared in more than one section. Both are backwards: an override exists specifically to OVERRIDE the package's default placement, so checking the package first can (a) wrongly EXCLUDE a dish a staff member deliberately re-tagged OUT of a bev/frt package section into kit — reproducing the exact "vanishes from every screen" bug this whole fix exists to close, just reached a different way — or (b) wrongly KEEP a dish re-tagged INTO bev/frt from a kit package section, since the kit-section match would already have returned before the override was ever read, letting a real bev/frt dish leak into Kitchen during the stale-mirror windows the first round's fix was for.
  - **Fix**: reordered to `pinnedDeptForDish` → per-event override (`resolveDeptForOverrideTarget`, an unresolvable/`null` result treated as "no signal" — falls through to the package scan rather than being substituted as the dept itself or short-circuiting the result) → package section/subsection scan, now **last-match-wins** (matches `buildEventDeptContext`'s own forEach-overwrite behavior in `eventItems.js`, not "first match wins"). Also defensively reads `ev.menuPackage || ev.menu_package`.
  - 4 more unit tests added (now 17 in this describe block): an override moving a dish OUT of a bev package section into kit (kept, not excluded); an override moving a dish INTO bev from a kit package section (excluded, not kept) — the pair the first round's 6 tests never covered in either direction; a subsection with NO own `sales_dept` inheriting its bev-dept PARENT's dept (the existing subsection fixture had its own explicit `sales_dept`, so the inheritance fallback branch itself was untested); and an override resolving to `null` being treated as no signal for a dish with no package placement of its own either (not substituted as a department, not a crash).
  - **Noted, not addressed**: a package with no `MENU_PACKAGE_SECTIONS` overlay at all gives this synchronous check zero signal either way, so a bev/frt dish in such a package could still leak during the stale-mirror window from the first round's fix. Every package saved since the "V74" sections change has sections, so this is believed to be a non-issue in production today, but wasn't verified against live data — worth a DB check if this ever surfaces.
  - Given this one function needed fixing across two full adversarial review rounds (first the `event_items_initialized` premise, second the precedence order), treat `realDeptExcludesDish` as a stress point — any future change to it should get at least one more adversarial pass before shipping, the same scrutiny `combinedBucketAfterPartialReset`/`flushSync` got after its own two rounds each found real issues.
- **Caught by a THIRD adversarial review round, fixed before push — `realDeptExcludesDish` returned a plain boolean, which conflated "definitively resolved to kit" with "no synchronous signal at all" (both `false`).** `isExcludedFromKitchenTracking` couldn't tell the two apart, so a dish definitively placed in a `sales_dept:'kit'` package section (or override) could still fall through to `(ev && ev.event_items_initialized) ? false : getCatIdForDish(name)==='beverages'` on an UNINITIALIZED event — and if that same dish's RECIPE_DB SOP category happened to be "beverages" (the exact double-filing case this whole fix exists to close), it was wrongly excluded anyway, via the fallback path instead of the mirror-trusting one. All of round 1/2's new tests set `event_items_initialized: true`, so none caught it — the bug only surfaces on an uninitialized event, which is common (`menuPackage`/`menu_section_overrides` are populated independently of `event_items_initialized`, e.g. right after "Quick start from package," before the Items tab is ever opened).
  - **Fix**: `realDeptExcludesDish` now returns a TRI-STATE — `true` (exclude), `false` (definitely keep), or `null` (no signal) — and `isExcludedFromKitchenTracking` checks `if (realDept !== null) return realDept;` before ever consulting `event_items_initialized` or the SOP-category heuristic, so a definitive answer always short-circuits instead of being silently discardable.
  - Also hardened the package-section/subsection scan loop with the same `sec &&`/`sub &&` falsy-entry guards `resolveDeptForOverrideTarget` already had, for consistency (static in-memory data, low real risk, but a correctness gap right next to code that explicitly defends against it).
  - 2 more unit tests added (now 19 in this describe block, 49 in the file): a kit-section dish whose own SOP category is "beverages", on an uninitialized event, confirming the fix directly; and the literal same-dish-listed-in-two-conflicting-sections-with-no-override case for last-match-wins (previously only inferred from the override-vs-package precedence tests, never tested on the static package-list scan itself).
  - This function has now needed a real fix across THREE full adversarial review rounds (premise, precedence order, return-value conflation) — any FUTURE change to `realDeptExcludesDish`/`isExcludedFromKitchenTracking` should get at least one fresh adversarial pass before shipping; don't assume "it passed review before" still holds once the logic moves.
- 19 new/changed unit tests in `kitchenDishKey.test.js` total across all three rounds — see "Testing" section for the current total (213 tests, 8 files as of 2026-11-22).

## FP's ack-diff system only tracked WHICH dishes were on the menu at ack time, blind to a dish re-tagged to a different dept/section since (fixed 2026-11-22, client-only, no DB change)
- `FunctionPlanPrintView.jsx`'s highlight-since-acknowledged system (`event_function_plans.chef_ack_snapshot`, a jsonb `{fp: {...}, dishNames: [...]}`) only ever recorded WHICH dish names were on the menu at ack time. `dishChanged(name)` and `hasChangesSinceAck`'s dish-equality check both only compared name PRESENCE (`ackSnapDishes.has(name)` vs now) — a dish re-tagged to a different department or catalogue section since the chef last acknowledged (same name, same overall dish count, just now prints under a different dept heading / section sub-heading on the sheet) was invisible to both: no amber per-dish highlight, no "⚠ Changed since … last acknowledged" banner, even though the sheet in front of the chef genuinely differs from what they signed off on. Fable audit item #3 ("the ack snapshot ignores section tags").
- **Fix**: the snapshot now also captures `dishPlacement` — a map of dish name to a `"<deptId>|<sectionId>"` signature, built in the same loop that already builds `dishNames` from `itemsByDept`. `dishChanged`/`hasChangesSinceAck`'s `dishesEqual` both now also flag a dish whose placement signature differs from the snapshot's, in addition to the existing presence check. An OLD snapshot (taken before this fix) has no `dishPlacement` field at all — `name in ackSnapPlacement` is false for every name on one of those, so this never produces a false positive against a pre-existing ack; it just doesn't retroactively catch a re-tag that happened before the fix shipped (the next fresh Acknowledge starts tracking it normally).
- **Keyed by section ID, not name** — caught by adversarial review: the first version of this fix keyed the signature off the section's display NAME (`dishSectionName[n]`), but nothing in `DishSectionsEditor.jsx`'s add/rename flow enforces section-name uniqueness (a top-level section and an unrelated subsection can legitimately share a name). A dish re-tagged between two same-named sections would have produced an identical signature and silently missed the re-tag — the exact bug class this fix exists to close. Fixed by threading a new prop, `dishSectionId` (`EventMenuBuilderView.jsx`'s already-computed `effectiveSectionIdByDish`, dish name → real catalogue-section id or `null` for "Extras"), down to `FunctionPlanPrintView.jsx`, and keying the signature off that id (falling back to the section name only if the id map is missing an entry at all — the same transient one-render window `dishSectionName` itself already has for a just-added custom dish, pre-existing and self-correcting, not a new gap).
- **Did NOT touch**: the separate "Section removed" heuristic (`var changed = ackSnap && sec.dishes.some(...)`) — that's a different, pre-existing check for a whole package section collapsing because every one of its dishes is gone, unrelated to re-tagging; nor `ackFpChef` in `EventMenuBuilderView.jsx` (already shape-agnostic — just persists whatever snapshot object it's given into the jsonb column) or any other `chef_ack_snapshot` reader (`BookedFunctionsView.jsx`/`PublicFPHub.jsx` only read `chef_ack_by`/`chef_ack_at`, never the snapshot's contents).
- No new unit tests — this file (like the rest of the component layer) has no existing test harness (no `@testing-library/react` dependency in this project; every existing test file covers pure functions in `src/lib`/`src/data`/`src/utils` only), so this stays consistent with that existing pattern rather than introducing a one-off component-rendering test for a single fix.

## FP's whole-"Section removed" notice was less visually prominent than the heading next to it (fixed 2026-11-22, client-only, no DB change)
- Fable audit item #5 ("the removed-section highlight is weak"). The one-line "(Section removed: X — N dishes)" notice (`FunctionPlanPrintView.jsx`, right next to `SubHead`'s own bold (`fontWeight: 700`) dept heading) explicitly set `fontWeight: 400` on itself — DOWN-weighting the one thing on the sheet most needing emphasis (a whole catalogue section, several dishes, gone from the menu) relative to the plain heading text sitting right next to it, and far less prominent than an ordinary per-dish "− dish" removal bullet shown elsewhere on the same sheet (bold, red). A kitchen team member skimming the printed sheet could easily miss it.
- **Fix**: changed `fontWeight: 400` to `fontWeight: 700`, matching the boldness already used for every other removal/addition indicator on this sheet. Everything else about the notice (italic, red `#B3281F`, the conditional amber `CHANGED_HILITE` overlay when a now-removed section's dish was present at the chef's last acknowledgement) is unchanged — this was a single targeted visual-weight fix, not a redesign of the notice.

## FP's "Menu matches the package exactly" message could be FALSE for a package with an empty flat dishes[] column (fixed 2026-11-22, client-only, no DB change)
- Fable audit item #6. `menuDiffByDept` (`EventMenuBuilderView.jsx`) gated its ENTIRE per-dept diff computation on `templateInfo.dishes.length === 0` (`templateInfo.dishes` = `MENU_PACKAGES[name]`, the package's flat legacy `dishes[]` column) — returning `{}` whenever that flat column was empty, even when the package's SECTIONS overlay (`MENU_PACKAGE_SECTIONS[name]`, the real, authoritative structure since V74) had genuine, non-empty dishes nested in sections/subsections. An empty `menuDiffByDept` makes `FunctionPlanPrintView.jsx` print "Menu matches the package exactly — no swaps or add-ons" — false: the diff never even ran, so nothing could ever show as added/removed/swapped regardless of what was actually selected for the event. `flattenSectionsToDishes` is supposed to keep the flat column in sync with the sections overlay on every package save, but a package managed purely through the Sections editor before that sync existed, or one whose flat column simply never got backfilled, can have a genuinely non-empty sections overlay while the flat column alone reads empty.
- **Fix**: new `pkgBaselineDishList` memo — prefers `templateInfo.dishes` when non-empty, else falls back to `flattenSectionsToDishes(MENU_PACKAGE_SECTIONS[name] || [])` (same helper `setPackageSections` already uses to keep the two in sync on save). `pkgBaselineDishNames` (already shared by `newSectionsByDept`) now derives from this list instead of `templateInfo.dishes` directly, and `menuDiffByDept`'s early-return guard and its "removed" loop both switched to it too. `pkgVer` is in the memo's deps (same mechanism `pkgCatalogueSectionIds` already relies on — `MENU_PACKAGE_SECTIONS` is a module-level object mutated in place, not React state, so a plain dep on it wouldn't trigger a re-render; `pkgVer` bumps on the `ambria:menu-packages-refreshed` event instead).
- **"Prefer flat when non-empty" confirmed as the safe direction**: every package save path in `MenuPackagesView.jsx` writes `dishes[]` and `sections` together from the same `flattenSectionsToDishes` call, so going forward the flat column is always at least as fresh as the sections overlay — the only way flat reads empty while sections has real dishes is the legacy/never-backfilled case this fix targets. This also flows through to fix a related symptom in `newSectionsByDept` for free (same shared `pkgBaselineDishNames`): a package-sections-only dish no longer gets wrongly reported as a new/ad-hoc addition just because the flat column didn't know about it.
- **Known, deliberately NOT fixed — the same root-cause gap exists separately in `loadPackageDefaults()`** (the "Load package defaults" button), which still gates directly on `templateInfo.dishes.length === 0`: a sections-only package still can't auto-seed any dishes for a brand-new event via that button. Different user action, not the FP print diff this audit item named — flagged for a future pass, not fixed here.

## "Add dish" could offer two visually-identical, functionally-redundant placement chips for the same section (fixed 2026-11-22, client-only, no DB change)
- Fable audit item #8 ("duplicate-looking placement chips (the input side)"). `MenuBuilderView.jsx`'s shared `ItemsTab` (used by both Proposals and the event menu builder) builds `placementOptions` — the section picker shown when adding a custom/existing dish — by listing the package's own pills (`groupedByCat`) first, then appending every catalogue section routed to this dept NOT already represented, deduped only by **id** (`seen[o.id]`). An UNLINKED, hand-built package section sharing its display NAME (not its id) with a real, separate catalogue section slipped past that id-only check and got offered as a second, visually identical chip — even though `pkgCatalogueSectionIds`' own `seedFor` (the FP diff's dept-routing resolver) already treats an unlinked top-level section's name match as THE SAME catalogue section elsewhere in this app (the "S5: unlinked same-name section" case from this session's earlier new-section-dept-routing work). Picking either chip produced the same place on the printed sheet, so the two were redundant, not a real choice — just confusing, with no way to tell them apart.
- **Fix**: `placementOptions` now also tracks each TOP-LEVEL pill's normalized name (`seenTopNames`) and skips a catalogue option whose label matches one, in addition to the existing id check. Name-fallback applies ONLY at the top level, matching `seedFor`'s own precedent exactly — a subsection's catalogue option label is always prefixed (`"— Name"`), never a bare name, so it can never collide with a top-level pill's name and was never intended to merge on name anyway.

## `itemsByDept`/`menuDiffByDept` never recomputed when a dish's placement-tag override changed (fixed 2026-11-22, client-only, no DB change)
- Fable audit item #10 ("stale deps on `itemsByDept` / `menuDiffByDept`"). Both memos (`EventMenuBuilderView.jsx`) call `effectiveDeptForDish`, which resolves through `sectionOverrideDept` (a per-event placement-tag override) as part of its precedence chain — but neither memo's dependency array listed it. Re-tagging a dish's placement (which changes `sectionOverrideDept`) didn't recompute `itemsByDept`/`menuDiffByDept` until some UNRELATED dependency happened to change and force a recompute, so the FP print's dept groupings (and everything downstream, including this session's own ack-diff placement signature) could silently keep showing a re-tagged dish under its OLD department for a while. `newSectionsByDept` (a third, sibling memo in the same file) already listed `sectionOverrideDept` correctly — this exact omission is also a repeat of a bug this codebase hit once before in a different function (`deptDishes`, see `useMenuItemGrouping.js`'s own header comment).
- **Fix**: added `sectionOverrideDept` to both memos' dependency arrays — a one-line addition each, no logic change. `menuDiffByDept`'s `removed` bucket doesn't itself call `effectiveDeptForDish` (a never-selected dish was never re-tagged via an event-specific override to begin with), but the memo as a whole still depends on it through the `added` bucket, so it belongs in the array regardless.

## Audit items #11 and #12 — user check-in resolved (2026-11-22)
- **#11 (silent baseline relocation)**: when a baseline package dish is moved to an ad-hoc new section via "Move to", the FP print shows zero diff indicator (`newSectionsByDept` deliberately skips it — "already in the package — relocated, not added"). **User decision: leave this silent** — a relocation isn't a menu change, so it shouldn't look like one on the printed sheet. No code change.
- **#12 (outsourced dishes aren't marked on the FP)**: a dish toggled "outsourced" (vendor-supplied, `events.outsourced_dishes`) printed exactly like any in-house dish, with nothing telling the kitchen it isn't theirs to prep. **User decision: fix it.**
  - **Fix**: `FunctionPlanPrintView.jsx` gained an `outsourcedSet` prop (the same `{dishName: true}` lookup `EventMenuBuilderView.jsx` already builds for the Items tab) and a helper, `outTag(name)`, appending a muted italic "(Outsourced)" tag next to a dish name. Applied at the 3 places a dish name actually prints: the package-diff "+" addition line (not "−" removals — a removed dish isn't being served either way, so marking it would be noise), the "(New X)" new-section addition list, and the no-package branch's plain dish bullet. Deliberately NOT applied in the whole-"Section removed" block (same reasoning as removals) nor in the "Menu matches the package exactly" summary path (that branch never renders per-dish bullets at all, regardless of outsourced status — a pre-existing structural limit of that print branch, not a gap this change could close).
  - **Caught by adversarial review — prototype-pollution-shaped false positive**: `outsourcedSet` is a plain `{}` object; a bare `outsourcedSet[name]` lookup would resolve a dish literally named `"constructor"`/`"toString"`/`"__proto__"` through `Object.prototype`'s own chain to a truthy inherited value, falsely tagging it "(Outsourced)" even though it was never toggled. Dish names are free text in the Dish Library, so not purely hypothetical. Fixed with `Object.prototype.hasOwnProperty.call(outsourcedSet, name)` instead of the bare lookup.

## Investigation 2's last item — orphaned kitchen_tracking rows on dish removal (fixed 2026-11-22, client-only, no DB change)
- Original audit finding (low real-world impact, fixed anyway at explicit user request after a scope check-in): removing a dish from an event's menu never cleared its `kitchen_tracking` row (keyed `evId|dishName`, holding ready/step progress) — locally or on the server. Re-adding the SAME dish to the SAME event later resurrected its old progress, looking like it had already been worked on.
- **Rejected approach — a reactive sweep in `App.jsx` comparing `kitchenTracking` against `events.menu`'s current contents**: this session's own item 18 proved `events.menu` can be transiently stale right after a package quick-start/switch (`event_items_initialized` true but the mirror not yet re-derived) — a sweep treating "not currently in `events.menu`" as "genuinely removed, safe to wipe" would risk destroying a chef's REAL in-progress data during exactly that known transient window, trading a low-impact stale-display bug for a real data-loss bug. Not used.
- **Fix actually shipped — clear at the exact moment of a DELIBERATE removal action**, not a reactive inference: new `clearDishEntryForRemoval(oldEntry)` in `kitchenDishKey.js` (reuses the existing `tombstoneAgainst` null-every-field logic against an empty fresh entry, plus explicitly nulls `mesaDone` too — `tombstoneAgainst`'s own caller, a day reset, must preserve `mesaDone` since other still-live functions share the combined bucket's D-1 state, but a dish leaving one event's menu entirely has nothing else writing to that event's own row). `EventMenuBuilderView.jsx` gained `kitchenTracking`/`setKitchenTracking` props (optional, defaulting to `null`/no-op) and a new `clearKitchenTrackingForRemovedDishes(names)`, called from `toggleDish` (only on `result.action === 'removed'`) and `removeWholeSection` (the real `names` array actually deleted from `event_items`), right after each one's existing `event_items`/`events.menu` mutation succeeds. Deliberately NOT gated on `isKitchenTrackedDish` — the clear is a no-op per-name anyway when no row exists, so unconditionally attempting it for every removed dish (even one now resolving to bev/frt) correctly also catches a row left over from BEFORE a past dept change. `removeAdHocSection` (a different function — clears a section-override TAG only, never actually removes the dish from `event_items`) is correctly untouched.
- **New write-access props threaded through 3 mount points** (`BookedFunctionsView.jsx`, `FunctionPlansHub.jsx`, `MenuPackagesView.jsx` — the 3 places `EventMenuBuilderView` is mounted with real edit capability), from the SAME top-level `kitchenTracking`/`setKitchenTracking` `App.jsx` already passes to `KitchenHub`/`TransportDispatch`/`DeptView`. **Deliberately NOT threaded to `PublicFPHub.jsx`** (the unauthenticated public FP link) — it mounts `EventMenuBuilderView` with `currentUser={null}`, `initialTab="fp"`, `autoOpenPrint={true}`, so it never renders the Items tab UI `toggleDish`/`removeWholeSection` live on, and the missing props make the clear a safe no-op even if that ever changed.
- **Confirmed safe by adversarial review**: the clear reaches the server through the ORDINARY `kitchenTracking` state diff → `kt_set_paths` sync effect already in `App.jsx` (no new/bypassing write path — `setKitchenTracking` is the exact same setter every other kitchen_tracking writer already uses), so it gets the same per-path, last-write-wins timestamp race safety as any other tablet's concurrent tap; the updater closure is a pure function of `prev` with no stale-closure risk across a StrictMode double-invoke or a rapid re-call. One pre-existing-and-unrelated nuance confirmed, not a bug from this change: `EventDayTab.jsx`'s COMBINED-view read folds every contributing function's own `mesaDone` onto the shared combined row with no exclusion, so if a dish removed from one function is still served by another the same day, that view's `mesaDone` display can transiently lag until `events`/`kitchen_tracking`'s own realtime echoes settle — self-correcting, not data loss, same class of brief lag this session's other kitchen_tracking fixes already accept.
- 4 new unit tests for `clearDishEntryForRemoval` in `kitchenDishKey.test.js` (217 tests, 8 files as of 2026-11-22) — this one is React-effect/prop-threading glue at the component layer (no test harness for that in this project), so coverage is on the pure helper function only, matching this session's established testing convention.

## CSV package import silently ignored its own section column, and clobbered an existing package's section ids/depts/subsections on re-import (fixed 2026-11-22, client-only, no DB change)
- Two separate, real bugs in `MenuPackagesView.jsx`'s `commitCsvImport` (bulk CSV import of `package,section,dish,type,sop_category,ops_item,qty_per_cover,hindi` rows into `menu_packages`), both found chasing down this session's last two flagged-but-unverified backlog items:
  1. **`dishes_master.section_id` was never written for a CSV-imported dish**, even though the CSV carries a `section`/`sop_category` column — a raw `supabase.from('dishes_master').insert({dish_name: name})` that bypassed `createCustomDishInLibrary` (the shared helper every OTHER "add a new dish" entry point uses — MenuEditor/EventMenuBuilderView/MenuBuilderView's own add-custom-dish flows) entirely, so this one path never got the fix item 1 earlier this session (`6e3a314`) gave every other path.
  2. **Re-importing a CSV into an ALREADY-EXISTING package wholesale-replaced its `sections` array with brand-new objects every time**: a fresh random id per section (stranding any `menu_section_overrides` pointing at the OLD id — same failure mode as the already-fixed "switching an event's package stranded dish tags" bug, `b4ab47a`, just triggered by a CSV re-import instead of a package switch), no `sales_dept` at all (silently resetting every section back to the 'kit' default on every re-import, undoing whatever an admin had picked via the package editor's own department selector), and no subsections (the CSV's flat per-dish schema has no column that could ever represent one, so they were deleted outright).
- **Fix**: new pure module `src/lib/csvImportSection.js`:
  - `buildCsvImportSections(csvRows, getExistingSections)` — groups CSV rows into per-package sections, matching each row's `section` text against the package's EXISTING sections (name match, case/whitespace-insensitive — grouped by the SAME normalized key, not the raw CSV text, see the adversarial-review note below) when the package already exists, carrying over that matched section's real `id`/`sales_dept`/`catalogue_section_id`/`subsections` verbatim — only the section's own direct `dishes` list (and `sop_category` if it was blank) gets rebuilt from the CSV. A brand-new package, or a section name with no existing match, still gets a fresh id defaulting to `sales_dept: 'kit'`, same as a manually-added section (`addSection`'s own default).
  - `resolveCsvCatalogueSectionId(row, catalogueSections)` — resolves a real `dish_catalogue_sections.id` by exact (case/whitespace-insensitive) name match, preferring `row.sop_category` then falling back to `row.section`; returns `null` (never guesses) when zero or more than one catalogue section matches a name — same "never guess" philosophy as `sectionDept.js`'s `resolveDeptForOverrideTarget`.
  - `commitCsvImport` now calls `buildCsvImportSections` instead of its own inline grouping loop, and calls `createCustomDishInLibrary(supabase, name, null, resolvedCatalogueSectionId)` per distinct dish (the FIRST CSV row seen for that name) instead of the raw insert — `catId` stays `null`, preserving the existing deferred "no SOP recipe yet — map later in Dish library" behavior for `sop`-type rows exactly as before. `openCsvImport` now also calls the existing, cached `loadCatalogueForPicker()` so `catalogueSections` is populated before import, wrapped in its own try/catch so a failure there never blocks the rest of the import (a dish just imports with no `section_id`, same as before this fix).
- **Caught by adversarial review — a real id collision from inconsistent CSV casing**: the first version grouped sections by the RAW `r.section` string, while the existing-section match was already case/whitespace-folded — so two rows spelling the same section differently in one CSV (`"Beverages"` / `"BEVERAGES"`, an easy manual-CSV-editing mistake) would each independently match the same existing section and get pushed as TWO separate objects sharing the identical `id`. Downstream this silently corrupts the package: duplicate React keys in the section list, and anything keyed by section id (`resolveDeptForOverrideTarget`'s own `.find`, the section-settings modal) only ever sees/affects the first of the pair, with the second orphaned but still rendered. **Fixed** by grouping on the same normalized key used for the existing-section match, not the raw text.
- **Confirmed correct, not changed**: `createCustomDishInLibrary`'s `isNewLocally` check (never overwrites an EXISTING dish's `section_id` — stays the Dish Library Sections editor's own job) and its FK-retry-without-section_id behavior both apply unchanged at this new call site; the untouched Hindi/inventory-store upsert steps, CSV export, template download, and the existing "REPLACES existing packages" confirm-dialog warning are all unaffected.
- 17 new unit tests in `src/lib/csvImportSection.test.js` (234 tests, 9 files as of 2026-11-22).

## The tea/coffee/ice-cream name-pin (pinnedDeptForDish) — confirmed intentional, not a bug (checked 2026-11-22, no code change)
- Flagged as an open question during this session's review passes: does hard-pinning any dish whose name contains "tea"/"coffee"/"ice cream" to Beverages, unconditionally — overriding ANY package section tag or per-event override that might say otherwise — risk being too broad, and was this actually considered by the original audit?
- **Checked, closed with no change**: `pinnedDeptForDish` (`salesConfig.js`) is checked FIRST, as the top of the real precedence chain, in every single department-resolution call site across the entire app — `eventItems.js`'s `resolveDeptForDish`/`buildEventDeptContext`, `useMenuItemGrouping.js` (5 call sites), `MenuBuilderPreview.jsx`, `ProposalsView.jsx`, `EventMenuBuilderView.jsx`, `kitchenDishKey.js` — all identically `pinnedDeptForDish(name) || <everything else>`. This is deliberate, pre-existing, uniformly-applied business logic (a dish whose name says it's a drink IS Beverages, full stop, regardless of how a package happens to file it), not something kitchenDishKey.js invented this session or an inconsistency anywhere else in the app. Nothing to fix.
- **This closes the entire backlog** from both Fable-model audits run this session (FP print-view diff logic; dish-section-tagging + kitchen_tracking) — every item has now been either shipped, resolved via explicit user decision (items #11/#12), or is this one.

## Every no_auto_select package dish was pre-selected the first time a NEW booking's Items tab was ever opened — two paths wrote a package's raw, unfiltered dish list straight into events.menu (fixed 2026-11-25, client-only, no DB change)
- User report: a "never auto-select here" (`MENU_PACKAGE_NO_AUTO_OVERRIDES`) dish — and every catalogue-level `no_auto_select`-flagged dish/section (Soup Station: pick 2-3 of 8-10) — showed up already selected the FIRST time Booked Functions' Items tab (`EventMenuBuilderView.jsx`) was opened for a brand-new event, despite the override being set correctly. Traced live via direct Supabase queries (not reasoning alone) to confirm the override data itself was correct before looking for the bug elsewhere.
- **Root cause**: `filterAutoSeedable` (`menuItemOps.js`) is the one shared gate for "should this dish be bulk-added as a package default" (dish-level `dishes_master.no_auto_select`, whole-section `dish_catalogue_sections.no_auto_select`, and the per-package override, in that precedence). Every path that's supposed to call it was already doing so correctly — EXCEPT two that wrote a package's COMPLETE RAW dish list (`MENU_PACKAGES[pkgName]`, unfiltered) straight into `events.menu` the moment a package gets assigned, never consulting it at all:
  1. `Dashboard.jsx`'s `saveForm()` (the Add/Edit Event modal) — picking a package for a new or edited event.
  2. `MenuPackagesView.jsx`'s `commitMenu` bulk-replace branch ("Quick start from package" in Kitchen's Build Menu tab, `delta.action==='package'`).
  For a brand-new event, `event_items` is empty and `event_items_initialized` is false — so `EventMenuBuilderView.jsx`'s own one-time `seedFromLegacyMenuIfNeeded` migration finds this non-empty `events.menu` and copies it VERBATIM into `event_items`, deliberately WITHOUT re-running `filterAutoSeedable` (its own comment: a non-empty legacy menu is assumed to be an already-curated, deliberate selection that must not be re-filtered — true for a genuinely hand-built pre-`event_items`-era menu, but not for a value either of these two paths had just written moments earlier, which nobody had curated at all). Fixed at the ORIGIN instead of touching that migration's own "don't re-filter a curated menu" assumption, which still holds for its real intended case.
- **Fix**: both call sites now run the package's dish list through `filterAutoSeedable(dishes, pkgName)` before writing it — `saveForm`/`commitMenu` both had to become `async function`s for the `await`. 9 new unit tests in `src/lib/menuItemOps.test.js` cover `filterAutoSeedable` itself directly (dish-level flag, whole-section flag, per-package override winning in both directions over either), with `./supabase.js`'s singleton `vi.mock`'d so these run deterministically with no real network call — the only test file in this project to mock that module; every other test either injects a fake client as a parameter (`createCustomDishInLibrary`) or avoids DB-touching functions entirely.
- **Caught by adversarial review — making `saveForm` async opened a real race window with no guard at all**: `filterAutoSeedable` does a genuine network round-trip, so the `await` is real latency, not a microtask tick — and the Add/Edit Event modal had no "saving in progress" state of any kind. Three concrete failure scenarios during that window, all now-possible for the first time (the function used to run fully synchronously): (1) a double-click on Save created two duplicate events / double-fired `syncEventItemsOnPackageChange`; (2) clicking Cancel immediately after Save did NOT actually cancel anything — the in-flight save's closure kept going and still wrote the event once the network call resolved; (3) worse, if the user then reopened the modal for a DIFFERENT event while the first save was still pending, the original call's unconditional trailing `setShowForm(false)`/`setEditId(null)`/etc. fired after the NEW modal was already open, silently closing it and discarding whatever the user had just started typing for it.
  - **Fix**: new `savingEvent` state, set before the `await` and cleared in `finally`. The guard blocks re-entry at the top of `saveForm` (stops double-submit), and BOTH the Cancel button and the × close button are disabled while `savingEvent` is true (stops the fake-cancel and, by extension, the clobbered-reopen — the modal simply cannot be left until the in-flight save settles, so there's no way to get back to a different event's "Edit" button in the meantime; the modal's own backdrop has no click-to-close handler, so these two buttons were the only two closing paths that needed guarding).
  - `commitMenu` (the other newly-async function) did NOT need an analogous guard — confirmed by the same review: it has no unconditional trailing state reset, its `dishes` reassignment happens before every place that reads it, and `revertMenu`'s closure only captures snapshotted `prevMenu`/`prevMenuPackage`/`prevOverrides`, untouched by the reassignment's timing.
- **Noted, not changed**: `saveMenu` (`MenuPackagesView.jsx`)'s "did this just drop the menu by a lot, are you sure" confirm-dialog threshold check runs against the RAW, pre-filter dish count (MenuEditor always hands it the unfiltered list) — after this fix, the actually-committed (filtered) result can be smaller than what that check evaluated, so a package quick-start that drops a lot of dishes purely via no-auto-select filtering (not user intent) could skip a confirm dialog it might arguably deserve. Pre-existing approximation, not introduced by this fix, left as-is.

## Two more no-auto-select raw-list instances (ODC's embedded Menu Editor), and "Load defaults" redesigned as a true reset (fixed 2026-11-25, client-only, no DB change)
- Chasing the same user report further (live-data diagnosis kept moving because the user was actively testing/switching packages on the SAME event mid-investigation — confirmed by re-querying and watching `events.menu_package` change out from under the first query) surfaced two MORE places with the exact same bug class as the Dashboard.jsx/MenuPackagesView.jsx fixes above, both specific to `Dashboard.jsx`'s embedded `MenuEditor` for ODC (Outdoor Catering) events:
  1. Opening the editor for the first time with a package already picked in the form used to seed `menuEditorDishes` with `MENU_PACKAGES[form.menuPackage]` verbatim.
  2. `<MenuEditor onChange={setMenuEditorDishes}>` — wiring `onChange` straight to a plain `useState` setter silently dropped the second `delta` argument MenuEditor's own "Quick start from package" button passes (`onChange(rawDishes, {action:'package', pkgName})`), so the raw list landed in state with zero filtering, unlike `MenuPackagesView.jsx`'s `commitMenu` (which branches on `delta.action` and was already fixed).
  - **Fix**: new `async function openMenuEditor()` and `async function onMenuEditorChange(dishes, delta)` in `Dashboard.jsx`, both calling `filterAutoSeedable` the same way the other fixed call sites do (`onMenuEditorChange` only filters the `'package'`-action delta — `'add'`/`'remove'`/clear deltas correctly stay unfiltered, same reasoning as everywhere else: a human's deliberate single pick must never be blocked by `no_auto_select`).
  - **Caught by adversarial review — a new async race, same class as `saveForm`'s own race fixed earlier this session**: both new functions do a real network round-trip with no guard. A second click on "Open menu editor" while the first was still pending could re-enter it; worse, confirming a package quick-start and then clicking a single dish add/remove DURING that pending filter would land synchronously first, only to be silently clobbered the instant the package filter's `await` resolved and overwrote `menuEditorDishes` wholesale — an interleaving impossible before this fix (every `onChange` call used to run fully synchronously end to end).
    - **Fix**: new `menuEditorBusy` state guards both functions (checked at entry, set before the `await`, cleared in `finally`), the outer "Open/Close menu editor" toggle button is disabled while busy, and `MenuEditor.jsx` gained a new `disabled` prop (distinct from its existing `locked` prop — `locked` shows a "this event's FP is locked" alert for a real business-rule lock; `disabled` silently no-ops every mutation entry point — `addDish`/`removeDish`/`toggleOutsourced`/`openCustomModal`/`selectPackage`/`confirmDestructive` — with no alert, for exactly this kind of "caller is mid-await on its own onChange handler" window), passed as `disabled={menuEditorBusy}`.
- **User-requested behavior change: "Load defaults" is now a true RESET, not purely additive.** Previously `loadPackageDefaultItems` (`menuItemOps.js`, shared by `EventMenuBuilderView.jsx`'s Items-tab button and `MenuBuilderView.jsx`'s Proposals equivalent) only ever ADDED missing package-default dishes, never removing anything — explicitly documented that way in its own old comment. User asked for it to reset the menu to defaults AND un-select any add-ons. Rewritten to compute `toRemove` (anything currently selected that is NOT in the new filtered default set — this covers both a genuine custom add-on and a package dish a human had individually picked from a no-auto-select section, e.g. one specific Soup-Station soup) and delete those rows, in addition to the existing add-missing logic — final selection becomes EXACTLY the filtered default set. A dish already selected AND already wanted is left completely untouched (its row/ordering/`foc` flag etc. survive unreinserted).
  - Both callers updated to confirm first (`window.confirm`, matching this exact file's own existing `removeWholeSection` precedent — NOT a new custom modal, and deliberately not `MenuEditor.jsx`'s in-app modal pattern, which that file's own V80 comment says exists specifically because `window.confirm()` is unreliable in ITS runtime/embedding context, not a blanket ban across the whole app) ONLY when `toRemove.length > 0` — a purely additive run (the common case, nothing to remove) skips the confirm entirely, unchanged ergonomics from before.
  - `EventMenuBuilderView.jsx`'s version additionally runs the SAME kitchen-tracking cleanup this session's "orphaned kitchen_tracking rows on dish removal" fix already established (`mirrorKitchenMenu` when anything removed/added is kitchen-tracked, `clearKitchenTrackingForRemovedDishes(result.removed)`) — without this, the new reset path would have reopened the exact bug that fix just closed, via a different door. `MenuBuilderView.jsx`'s Proposals equivalent doesn't need this (proposals aren't booked events yet, no `kitchen_tracking` rows exist for them).
  - Confirmed by adversarial review: `kept`/`toRemove`/`toAdd` partition `dishItems` exhaustively with no overlap (computed from the ORIGINAL array before the delete runs, so DB round-trip timing can't affect it); the delete's `.eq(itemsFk, itemsFkValue).in('dish_name', toRemove)` scoping matches the pre-existing `toggleDishItem`/`removeSectionItems` pattern exactly, correctly scoped per event/proposal; `result.added` (row objects) vs `result.removed` (name strings) are never conflated in either caller.
- 15 new unit tests added across `src/lib/menuItemOps.test.js`'s existing `filterAutoSeedable` describe block plus a new `loadPackageDefaultItems` one (249 tests, 10 files as of 2026-11-25) — the reset's add+remove-in-one-call case, the purely-additive no-op case (zero DB calls at all), removing a custom add-on vs. removing an individually-picked no-auto-select package dish, and the parent-table "initialized" flag update, all against the same mocked `supabase` singleton (extended with `.delete().eq().in()`/`.insert().select()`/`.update().eq()` chains) — no real network call.

## Package switch via the Dashboard Add/Edit Event form had the SAME "old package stuff bleeds into the new package" bug (fixed 2026-11-25, client-only, no DB change)
- Follow-up user report, right after the "Load defaults" reset fix above: `Dashboard.jsx`'s `syncEventItemsOnPackageChange` (runs when an existing event's package is switched) used to only ever remove a dish that was EXCLUSIVELY part of the OLD package's raw dish list and absent from the NEW one — so a dish common to both packages' raw lists always survived a switch, even a no-auto-select pick (Soup-Station-style) the new package never actually defaults to on its own. Same bug class as everywhere else this session, reached through yet another door.
- **Fix**: the function now computes `seedDishes = await filterAutoSeedable(newDishes, nextPkgName)` (the NEW package's own filtered defaults) and treats that as the target state for the package-sourced portion of the menu. The decision logic itself was pulled out as a new pure, exported `computePackageSwitchDiff(existingItems, seedDishes)` in `menuItemOps.js` (same reasoning as `loadPackageDefaultItems`'s own extraction — independently testable without mocking DB I/O): `toRemove` is every non-add-on (`!r.is_addon`, treating `null`/`undefined` the same as `false`) existing item not in `seedDishes`; `toAdd` is every seed dish not already present at all (add-on or not — never duplicates an existing add-on row under the same name). A genuine custom add-on (`is_addon:true`) is always preserved across a switch, unchanged from before — it was never "old package stuff" to begin with. The `event_items` query was widened from `select('dish_name')` to `select('dish_name,is_addon')` to make the distinction.
- **Also closed a related, pre-existing gap in the same change**: this function never cleaned up `kitchen_tracking` rows for dishes it removed — the exact "orphaned rows on dish removal" bug class this session already fixed in `EventMenuBuilderView.jsx` (`toggleDish`/`removeWholeSection`/`loadPackageDefaults`), just never reached here since `Dashboard.jsx` had no `setKitchenTracking` prop at all before now. Since the reseed fix above WIDENS how often this path actually removes dishes, left alone it would have widened that gap's surface area too. **Fix**: `clearKitchenTrackingForRemovedDishes` was pulled OUT of `EventMenuBuilderView.jsx` (a private local function closing over component state) into a new shared, pure export in `kitchenDishKey.js` — `clearKitchenTrackingForRemovedDishes(setKitchenTracking, eventId, names)` — with `EventMenuBuilderView.jsx`'s own local function of the same name reduced to a one-line delegating wrapper (verified by adversarial review to produce byte-for-byte identical guard/early-return behavior at every one of its existing call sites). `setKitchenTracking` threaded as a new prop: `Dashboard`'s own signature, and BOTH of its two mount points in `App.jsx`.
- Confirmed by adversarial review: no duplicate-insert/unique-constraint risk (`toAdd` correctly excludes anything already present as an add-on); `remainingCount`'s ordering formula is unchanged from before (pre-existing, not a regression); the FP-lock early-return and `menu_section_overrides` stale-id pruning still run in the same order, untouched.
- **A real test gap the SAME adversarial review flagged, and then closed**: the decision logic had no test coverage at all before being extracted — `computePackageSwitchDiff` now has its own describe block in `menuItemOps.test.js`, including a test that exercises the exact bleed scenario END TO END (a dish flagged `no_auto_select_overrides:true` for the new package, run through the REAL `filterAutoSeedable`, then fed into `computePackageSwitchDiff` to confirm it lands in `toRemove`, not silently kept). 6 more unit tests for the newly-shared `clearKitchenTrackingForRemovedDishes` added to `kitchenDishKey.test.js` (its own reference-equality "no-op returns the exact same prev" case, multi-dish clears, cross-event isolation, and guard conditions) — this function had NEVER been unit tested before either, since it used to be a private, untested local function in a component with no test harness.
- 21 new tests in `menuItemOps.test.js`, 6 new in `kitchenDishKey.test.js` (260 tests, 10 files as of 2026-11-25).

## "Menu section" pill pickers flattened every package section AND every subsection into one confusing row — now two-level (fixed 2026-11-25, UI-only, no logic/test change)
- User feedback via screenshot: the "Menu section" chip picker (shown when adding a custom dish, merging an "Add section from library" pill, or picking a catalogue section to add) rendered every top-level section AND every one of its subsections as one long flat row of pills, subsection labels written as a full breadcrumb ("Beverages › Aerated Drinks") — hard to scan, and visually indistinguishable from a top-level pill.
- **Fix**: new shared `SectionPillPicker` (`src/components/SectionPillPicker.jsx`) renders only top-level sections first; clicking one selects it AND (if it has subsections) reveals them as a second row of short, un-prefixed pills below — picking a subsection switches the selection to it, re-clicking the open top pill while already on "general" collapses the subsection row. Replaces 3 flat `.map` pill renders: `MenuEditor.jsx`'s custom-dish "Menu section" picker (built from `MENU_PACKAGE_SECTIONS[pkgName]`'s own existing `subsections` tree — no new data needed), and `MenuBuilderView.jsx`'s "Menu section" (Add dish modal) + "Catalogue section" / "Merge into existing menu section" (Add section modal) pickers — the latter two needed a new tree-shaped `catalogueSectionGroups` alongside the pre-existing flat `catalogueSectionOptions` in `useMenuItemGrouping.js` (kept both; the flat form is still used for id/label lookups elsewhere), threaded through `ItemsTab` the same way `catalogueSectionOptions` already was (both `MenuBuilderView.jsx`'s own call site and `EventMenuBuilderView.jsx`'s, since it reuses the same `ItemsTab`).
- Purely a render/UX change — no selection logic, onChange contracts, or underlying data changed (the "Catalogue section" picker still auto-defaults `targetId` to match `catSectionId` on pick, same as before); no new unit tests needed (nothing here is pure-function logic the existing suite's pattern covers — this project's tests are logic-only, no component-rendering harness).

## "Add section from library"'s merge step removed; an already-selected dish can now be moved to a different menu section (fixed 2026-11-25, client-only, no DB change)
- Two follow-up user requests on the section-picker UI fix above:
  1. The "Merge into existing menu section" picker in the "Add section from library" modal (`MenuBuilderView.jsx`) was unnecessary — a catalogue section added this way is already persisted as its own real `dish_catalogue_sections` row (via the "Or create a new section" sub-flow, or just by being a real catalogue section already), so it's always available as its own pill in any future menu regardless. Removed the whole picker + its explanatory copy; `pendingSection.targetId` is still always auto-set equal to `catSectionId` by the existing click handlers (never overridden now), so `confirmAddSection`'s required-field guard is unaffected — every "add section" now always creates its own new pill, never folds into an existing one.
  2. A dish that's already SELECTED in this menu under its native catalogue section (e.g. Steam Rice, native section Rice Factory) couldn't be moved to a different menu-section pill for this one event (e.g. a newly-made "Driver Food" section) — searching for it in the "Add dish" modal used to just no-op silently (disabled button, modal closed on click) since the code assumed "already selected" meant "nothing to do." This conflated two different things: the dish's GLOBAL catalogue home (`dishes_master.section_id`, one per dish, shared everywhere) vs. its per-event DISPLAY section (`sectionOverrides`/`menu_section_overrides`, already overridable — this is exactly what the "Menu section" picker next to it already writes for a NOT-yet-selected dish).
  - **Fix**: new `alreadySelected` branch in `ItemsTab`'s shared `confirmCustom` (`MenuBuilderView.jsx`, used by both Proposals and Booked Functions via its `EventMenuBuilderView.jsx` import) — picking a Menu section pill for an already-selected matched dish now calls a new `onRetagDish(name, sectionId)` prop instead of re-adding it. Wired to the pre-existing `saveSectionOverride(dishName, sectionId)` function each file already has (same one `addCustomDish`/`addExistingDish` call) — writes `menu_section_overrides` only, never touches `event_items`/`proposal_items`, so there's no duplicate-insert/unique-constraint risk. The dish's catalogue section_id is untouched (this is a per-event retag, same as the pre-existing per-dish "section" `<select>` MenuEditor.jsx already has for Extras-grouped dishes — not a new mechanism, just a new entry point into it).
  - Confirmed by adversarial review: `selectedSet`/`allDishes` (used to compute `alreadySelected`) are both built from the FULL dish list (not dept-filtered), so switching dept tabs can't cause a stale/wrong read; failure surfaces via the existing `sayFail` toast, same as every other action in this modal; non-`alreadySelected` paths (new dish, existing-but-unselected dish) are byte-for-byte unchanged aside from the old inline no-op check being replaced; Proposals and Booked Functions each pass their own `saveSectionOverride` closure (own `sectionOverrides` state), no cross-contamination. One nit the review flagged and this fix also closed: the confirm button's `disabled` check now also requires `onRetagDish` to be present (matching the runtime guard inside `confirmCustom` itself), so a future caller of `ItemsTab` that forgot to pass it would get a disabled button instead of a silent no-op click.
- No new unit tests (component/JSX logic only, no new pure functions — matches this fix's own prior precedent).

## A dish can now be tagged to show under MORE THAN ONE menu section at once — "additive" multi-section tagging (shipped 2026-11-25, client-only, no DB/column-shape migration)
- Immediate follow-up to the retag fix above: once a dish could be retagged to a different section, the user asked "will it MOVE it, or can it show in BOTH?" — chosen design: BOTH, additively, auto (ticking a new section for an already-selected dish adds it, never replaces), and "same prep, listed twice" (confirmed via AskUserQuestion) — one `event_items`/`proposal_items` row, one `kitchen_tracking` entry, one real department, the dish just also DISPLAYS/PRINTS under an extra pill.
- **Representation**: `sectionOverrides`/`menu_section_overrides[dishName]` can now be EITHER a plain string (the original, single-value shape — unchanged meaning, unchanged precedence) OR an array of ids (new: "also show under every one of these pills", purely additive, never a replacement). New `normalizeOverrideIds(raw)` in `src/lib/catalogueSection.js` is the one place that distinction gets flattened to a plain id list; `saveSectionOverride` (`menuItemOps.js`) canonicalizes a 1-item array back down to a plain scalar before ever storing it, so the array shape only ever appears in real, genuine multi-tag data — every existing single-value code path (addCustomDish/addExistingDish's own sectionId, a plain retag) is completely unaffected, byte-for-byte.
- **The actual "show in both" fix** lives in `useMenuItemGrouping.js`'s `groupedByPkgSection` (the Items-tab builder's dish-to-pill grouping, shared by Proposals and Booked Functions via one `ItemsTab`): its override-placement loop used to `return` immediately for any dish already `consumed` by its own native package section's pooling — meaning a tag on an ALREADY-SELECTED package dish (e.g. Steam Rice, native to Rice Factory) was previously silently ignored for display purposes entirely; the retag write succeeded in the DB but visibly changed NOTHING, in the builder OR on the printed FP (traced all the way through — a baseline, unchanged package dish never even appears per-dish in the with-package FP diff view, only its NAME-level delta does). Fixed by making the loop purely additive: every id in a (possibly multi-valued) tag gets its own placement attempt, independent of whatever natural placement already consumed the dish, guarded against literal duplicate pushes into the same pill.
- **Canonical identity (sort order, dept, kitchen tracking, Store ordering) stays untouched by a tag**: `effectiveSectionIdByDish` (EventMenuBuilderView.jsx) now prefers a dish's REAL native `section_id` over an ARRAY-shaped tag (falling through to the array's first id only for a dish with no native section at all) — a plain SCALAR tag still wins over native, unchanged from before, since that's the original "deliberately placed, no other home" use case. `sectionOverrideDept` (both the live copy in `useMenuItemGrouping.js` and the boot-time copy in `eventItems.js`'s `buildEventDeptContext`) now SKIPS any array-valued tag entirely when computing a dish's department — a cosmetic "also show here" tag must never reroute which department a dish's prep/Store ordering/kitchen-tracking key actually belongs to; only a legacy scalar tag still affects dept resolution, exactly as before.
- **FP print**: `newSectionsByDept` (the "New section: X" print block) had its `pkgBaselineDishNames.has(dishName)` exclusion ("already in the package — relocated, not added") removed — a package-baseline dish with an extra ad hoc tag now DOES show up in that block too (this is the only place a baseline, otherwise-unchanged dish's extra tag becomes visible on an actual printed FP, since the with-package diff never lists baseline dishes individually otherwise).
- **New `SectionPillPicker` `multiSelect` mode** (`src/components/SectionPillPicker.jsx`): `value` becomes an array, every click toggles membership (no "Clear" pill in this mode — unticking is how you clear). `MenuBuilderView.jsx`'s shared retag UI (`ItemsTab`) uses it for an already-selected dish, pre-populated from the dish's current tag array via a `useEffect` keyed on the matched dish's name, writing the full resulting set back through `onRetagDish` (= `saveSectionOverride`) on confirm.
- **Caught by adversarial review — two bulk-tag operations were still silently CLOBBERING a dish's existing multi-section array**, since they predate this feature and unconditionally wrote a bare scalar:
  - `addSectionFromLibrary` (bulk-tags every dish in a whole catalogue section to one pill) — fixed to ADD its targetId into whatever the dish already carries (own `addTag` helper, collapses back to scalar when the result is just the one id) instead of overwriting.
  - `removeAdHocSection` (clears tags when an ad-hoc pill is deleted) — its `ids.indexOf(next[name])` check silently never matched an array value at all, leaving a multi-tagged dish's tag dangling (the deleted pill would reappear for just that one dish). Fixed to strip only the matching id(s) OUT of a multi-valued tag, keeping any other id the dish separately carries, and collapsing back to scalar when only one survives.
- **Known, deliberate gap — also confirmed by the same review**: a NO-PACKAGE event/proposal gets none of this (`groupedBySection`/`groupedByCat`, the builder's own fallback groupings when there's no package, and the no-package full-listing FP print never read/duplicate across a multi-section tag at all) — only `groupedByPkgSection`/`newSectionsByDept` (the WITH-package paths) were extended. Real functions/proposals are near-universally package-based in this app, so this was scoped out rather than risking the (already very fragile) no-package grouping paths too. The OLDER, separate "Build Menu" editor embedded in Dashboard.jsx for ODC events (`MenuEditor.jsx`) was similarly left out of the new multi-select UI — only hardened (two spots) so it degrades to "shows the dish under its first tag" instead of breaking when it encounters a multi-tagged dish, since it shares the same `events.menu_section_overrides` column.
- 11 new unit tests added to `menuItemOps.test.js` (`saveSectionOverride`'s array/collapse/empty-clears-cases, plus new `addSectionFromLibrary`/`removeAdHocSection` describe blocks covering the two clobber-bug fixes), 3 new tests in `menuSectionOverrides.test.js` (a multi-section tag's stale-id partial-strip during a package switch) — 279 tests, 10 files as of 2026-11-25. The JSX/grouping changes themselves have no new tests (component logic only, matches this session's established pattern — no component-rendering test harness in this project).

## The new ad hoc pill never showed up in the Booked Functions Items-tab builder at all, despite the tag writing correctly and the FP print showing it fine (fixed 2026-11-25, same day, client-only) — a PRE-EXISTING bug, not introduced by the multi-section feature above
- User report with a live test: created two brand-new ad hoc sections ("test1"/"test2") via "Add section", tagged an already-selected package dish (Steam Rice) into both. Confirmed via a live Supabase query that the write was exactly correct (`menu_section_overrides: {"Steam Rice": ["<test1 id>", "<test2 id>"]}`, both sections real rows with `sales_dept: "kit"` matching the active tab) and the FP print correctly showed both "(New test1)"/"(New test2)" blocks — but neither pill ever appeared in the Items tab's own pill row at all.
- **Root cause**: `MenuBuilderView.jsx`'s `dedupedGroups` (shared `ItemsTab`, used by both Proposals and Booked Functions) — a PRE-EXISTING anti-duplicate filter built for a totally different, package-authoring-time problem ("Luxury Veg" listing both "Pre Dining Live" and one of its own children, "Lebanese Section", as separate top-level package rows — the parent's subGroup already shows the same dishes, so the redundant child pill used to get dropped). Its test is "is every dish in THIS group also found inside some OTHER group's subGroups" — and an ad hoc pill (`isAdHoc: true`, set by `groupedByPkgSection`'s override-placement loop for BOTH "Add section from library" and the new multi-section tag feature) whose one dish (Steam Rice) is ALSO reachable through its own native package section's subGroup satisfies that exact test, so it got silently swallowed as if it were a redundant package-authoring duplicate — the OPPOSITE of what it actually is: a deliberately duplicated, ad hoc, per-event pill.
- This bug predates this session's multi-section tagging work entirely — it would have equally swallowed a genuinely NEW single-dish catalogue section added via plain "Add section from library" any time that one dish also happened to live inside another section's subGroup (e.g. a one-dish ad hoc section like "Mineral Water" pulled in standalone). It only surfaced now because the new multi-tag feature made this exact shape (a package-baseline dish, additionally tagged to a brand-new ad hoc pill) a first-class, directly-requested scenario instead of a rare coincidence.
- **Fix**: `dedupedGroups` now returns `true` (always keep) immediately for any `g.isAdHoc` group, before running the "covered by another group's subsection" check at all — an ad hoc pill's whole point is to show a dish that's already reachable elsewhere, so it must never be eligible for this dedup in the first place.
- No new unit test (component-embedded logic, same precedent as the grouping changes above) — verified via the live Supabase data above that the underlying tag was correct, and the fix is a narrow, well-isolated one-line early-return with a comment explaining exactly why.

## A sole-child ad hoc pill (a brand-new section, or a dish's only extra multi-section tag) had NO remove button anywhere in the Items-tab pill row (fixed 2026-11-25, same day, client-only)
- User request right after confirming the dedup fix above worked ("test1"/"test2" now visibly showing Steam Rice): let them delete a section they've added to THIS menu build (never the shared catalogue).
- The capability to do this already existed end to end — `onRemoveSection` (`removeAdHocSection` in `menuItemOps.js`, already made array-aware earlier today) correctly strips just the removed pill's id out of a dish's tag, leaving any of its OTHER tags and its real selection/event_items row untouched — but the UI never exposed it for THIS shape of pill. The pill row's "second row" (a parent's multiple children) already had a working ad hoc remove button; the TOP row's own remove button, used when a pill has exactly one child (`soleGroup`), explicitly excluded `isAdHoc` groups (`canRemoveWhole = ... && !soleGroup.isAdHoc ...`) — written back when ad hoc pills were assumed to always need the second row. A brand-new ad hoc section with no subsections of its own (test1/test2) renders as a sole-child top-level pill and never reaches that second row at all, so its remove button had nowhere to appear.
- **Fix**: `MenuBuilderView.jsx`'s top pill row gained a matching `canRemoveAdHoc` check (mirrors the second row's own) and its own "✕" button calling `onRemoveSection(soleGroup)` — same borderRadius/hasRemoveBtn layout treatment as the pre-existing `canRemoveWhole` button, just the ad hoc counterpart for the one shape of pill that never got it.

## SectionPillPicker gained a search box (fixed 2026-11-25, same day, client-only)
- User feedback: with dozens of catalogue sections (the "Add section from library" screen's "Catalogue section" picker routinely has 20-30+), scanning the whole pill wall by eye to find the right one is slow — same complaint applies to the "Menu section" picker in "Add dish".
- **Fix**: `SectionPillPicker.jsx` gained an optional `searchable` prop — a small text filter above the pills. Typing narrows the TOP pills to ones whose own name matches, OR that have at least one matching subsection (kept, with its `subs` filtered down to just the matches); a hit on a subsection's name auto-opens its parent via the existing `openId` state so the match is visible immediately, no extra click. Enabled at all 4 current call sites: both branches of the "Add dish" modal's "Menu section" picker (MenuBuilderView.jsx — the plain single-select AND the already-selected dish's multi-select), the "Add section from library" modal's "Catalogue section" picker, and MenuEditor.jsx's (Dashboard's ODC "Build Menu" editor) own custom-dish "Menu section" picker, for consistency.
- No new unit tests — pure filtering logic embedded in a component with no rendering test harness, same precedent as the rest of this component's history.

## "Either-or" pills — alt_group pairs now gate the Items-tab builder until one is picked (shipped 2026-11-25, client-only, no DB change)
- User context: `dishes_master.alt_group` (set via DishMappingModal's "Alternative group" field, overridable per-package — e.g. "Steam Rice"/"Jeera Rice" both tagged "rice") already existed and was already read by `MenuBuilderPreview.jsx` (the client-facing proposal PDF, purely cosmetic — joins the names as "Dish X / Dish Y") and by DishMappingModal itself. It was NEVER read anywhere in the actual Items-tab builder (`MenuBuilderView.jsx`'s shared `ItemsTab`, used by both Proposals and Booked Functions) — both alternatives just showed as two ordinary, independently-toggleable dish cards, with nothing forcing a decision.
- Request: for each dept (Kitchen, Beverage, …), show the either-or pair as the FIRST pill, and make picking one of them mandatory before the team can touch anything else in that dept.
- Confirmed via AskUserQuestion: (1) gating should be a HARD block — every other control in that dept (search, Show add-ons, Load defaults, Add dish, Add section, the normal section pills, the normal dish grid) is hidden while any pair is unresolved; (2) picking one alternative should NOT auto-deselect the other — plain independent checkboxes, same `onToggle` as any other dish. "Resolved" therefore means "at least one of the pair is selected," not "exactly one."
- **Scope decision**: either-or detection is built from a NARROWER set than the full `visibleDishes` pool — only dishes that are in the package's own template list, already selected, or already section-tagged (`altGroupCandidates` in `MenuBuilderView.jsx`). Built straight from `visibleDishes`, a no-package/custom event (which shows the ENTIRE catalogue for browsing by default — see `useMenuItemGrouping.js`'s `noPackage` bypass) would get gated on every either-or pair that exists anywhere in the catalogue for that dept, almost none of which the team was ever going to touch. With the narrower scope, a no-package event can only ever gate on a pair that's already been deliberately brought into the build (e.g. via "Add section from library"), which is the same no-package scope gap already accepted for multi-section tagging.
- **Implementation**: `visibleDishes` (already computed by `useMenuItemGrouping.js`, just never threaded through before) is now passed into `ItemsTab` from both `MenuBuilderView.jsx` and `EventMenuBuilderView.jsx`. Inside `ItemsTab`: `altGroups` (useMemo) groups `altGroupCandidates` by effective tag (`getAltGroupOverride(pkgName, name)` falling back to `dish.alt_group`, same resolution `MenuBuilderPreview.jsx` already used), keeping only tags shared by 2+ present dishes; `pendingAltGroups` = groups with nothing selected yet; `gated` = `pendingAltGroups.length > 0`. A deliberately SEPARATE system from the existing `dedupedGroups`/`pillTree`/`activeSectionId` machinery (not smuggled in as a synthetic pill group) — its own `activeAltGroupId` state, its own pill row rendered first, its own dish grid swapped in for the normal one. Clicking a normal section pill clears `activeAltGroupId`; clicking an either-or pill (pending or already-resolved, for review) shows just that pair's dishes via the same `DishCard`/`onToggle`.
- **Caught by adversarial review (fixed before push)**: the final grid swap originally branched on `activeAltGroup` — derived from `activeAltGroupId` **state**, corrected by a `useEffect` that only runs after commit. A render where `gated` flips `false → true` in the SAME render (e.g. the dish that had been resolving a pending pair gets unticked from its own normal native-section card, reachable whenever the dept isn't gated) would, for that one render, show pills correctly hidden but the OLD, unrelated normal section's grid with no pills to navigate away from it — self-healing one render later via the effect, but a real "wrong dishes, no pills" flash. **Fix**: added `displayAltGroup = gated ? pendingAltGroups[0] : activeAltGroup`, computed straight from render-time values with no dependency on effect timing, and used it for the actual grid swap (kept `activeAltGroup`/`activeAltGroupId` for the pill row's highlight state only, which doesn't need to be correct same-render).
- No new unit tests — same precedent as the rest of `ItemsTab`'s history (pure component/render logic, no rendering test harness in this project).

## DishMappingModal redesign — split into "Menu & package mapping" / "SOP & recipe mapping", plus a real Menu Section field (shipped 2026-11-27, client-only)
- User request: the dish-mapping modal (Dish Library's "+ New dish" edit screen, also opened from MenuPackagesView.jsx) was one long undifferentiated scroll. Asked for a mockup first (built as an Artifact, two toggleable layouts — "Current" vs "Redesigned" — same dish, so the reorganization was a direct before/after); approved as-is, then "yes build this."
- **The real gap this closed**: the modal had NO field at all for a dish's actual catalogue Menu Section (`dishes_master.section_id`, a real FK to `dish_catalogue_sections`) — that could only ever be set from the separate Sections tab (`DishSectionsEditor.jsx`). What the modal DID show, "SOP / recipe section," is a totally different thing (`dish_categories`/`RECIPE_DB.cats` — which kitchen write-up groups this dish, with a fuzzy-fallback guess when unset) that happens to share some section names, which is why the two were easy to conflate.
- **New structure**: Component 1 "Menu & package mapping" — a new "Menu section" field (two-level `SectionPillPicker`, same pattern as the Items-tab builder's pickers, fed by a fresh `dish_catalogue_sections` fetch built into a tree), then "Used in packages" (the existing assign/remove UI, just relocated), then "Don't auto-select by default" + "Alternative group" (existing, relocated) — everything about how this dish behaves as a sellable menu item. Component 2 "SOP & recipe mapping" — the existing SOP-section pills, mapping-type toggle, and SOP/Inventory picker — kitchen-side concerns, kept apart from sales-side ones.
- **New write path**: `saveMenuSection(nextId)` writes `dishes_master.section_id` directly (clearing `sort_in_section` to null on a real change — fine positioning is the Sections tab's job, this field is just "assign it to the right section"), saves immediately on pick like the SOP pills already did (no separate Save button).
- **Small addition beyond the mockup**: a live "⚭ Shared with: X, Y" line under Alternative group (`altGroupSiblings`, scans `DISH_MASTER` for every other active dish whose effective alt-group tag — package override if opened from one, else catalogue default — matches the CURRENT FIELD VALUE, even before it's saved) — the data for this already existed (same resolution `MenuBuilderPreview.jsx` uses for the client-facing PDF), it just never surfaced as confirmation while tagging.
- Adversarial review (before push): no blocking issues. Three minor, explicitly-not-worth-fixing notes: the new Menu Section picker has no `disabled`-while-saving gate (SectionPillPicker has no such concept — same pre-existing component limitation other callers already live with, just newly exposed here); the field silently doesn't render at all when a dept has zero catalogue sections, unlike "Add section from library"'s explicit empty-state message for the same case; `loadCatalogueSections()` refetches on every dish switch with no cancellation guard (harmless — the fetch doesn't depend on which dish is open).

## Add Dish modal gains the same explicit Menu Section field (Booked Functions + Proposals), and SOP section is no longer mandatory (shipped 2026-11-27, client-only)
- Follow-up ask after the DishMappingModal redesign: apply the same real catalogue Menu Section field to the "+Add dish" modal in the Items-tab builder (`MenuBuilderView.jsx`'s shared `ItemsTab`, used by both Proposals and Booked Functions) for a genuinely NEW custom dish.
- **Why this needed a question first**: that modal's existing "Menu section" field (`placementGroups`, a `SectionPillPicker`) is ALREADY two-level — but it's about PLACEMENT WITHIN THIS ONE PROPOSAL/EVENT's pill layout (can include non-catalogue pills: package-local sections, the Extras bucket), not the dish's permanent catalogue section. A new dish's real `dishes_master.section_id` was only ever set INDIRECTLY, by resolving that placement pick through `resolveOverrideToCatalogueSectionId` — which can silently resolve to null (e.g. the picked pill isn't catalogue-linked), leaving a new dish with no real section and no visible sign of it. Confirmed via AskUserQuestion: add the explicit field (not just a restyle).
- **Fix**: new optional "Menu section" field in the `!matchedExisting` (new-dish) branch, using `catalogueSectionGroups` (a prop the component already received, previously only used by "Add section from library") — stored as `pendingCustom.catalogueSectionId`. The OLD placement picker was relabeled "Place in this menu" to disambiguate (only in the plain single-select branch; the `alreadySelected` multi-select branch's "Also show under these sections" label was untouched). `confirmCustom` passes it as `onAddCustomDish`'s 4th arg; both `MenuBuilderView.jsx`'s own `addCustomDish` and `EventMenuBuilderView.jsx`'s now take `explicitCatalogueSectionId` and use it when present, falling back to the old indirect resolution when left blank — purely additive, zero behavior change for anyone who doesn't touch the new field. The per-event `sectionOverrides` write (`saveSectionOverride`) still only ever reads the ORIGINAL placement pick, never the new field — deliberate, these are two independent concepts (this event's pill vs. the dish's permanent catalogue home).
- **Then, separately**: "dont make the SOP section mandatory" — removed the hard "pick an SOP/recipe section before adding this dish" block (button-disable + a guard in `addCustomDish`/`confirmCustom`) at ALL FOUR places it existed with the identical pattern: `MenuBuilderView.jsx`'s `ItemsTab`/`confirmCustom` + its own `addCustomDish`, `EventMenuBuilderView.jsx`'s `addCustomDish`, and `MenuEditor.jsx`'s (Dashboard's ODC "Build Menu" editor) `confirmCustom` — all four relabeled "(required)" → "(optional — leave unset and it'll show in Kitchen Hub Planning as Unmapped)". `createCustomDishInLibrary` (`recipeData.js`) already fully supported a blank `catId` (its own comment: "the whole point" of the Unmapped bucket) — the requirement was purely a UI-level backstop added on top, now removed app-wide for consistency across all three near-identical add-dish entry points rather than just the one being discussed.
- Adversarial review ran on the DishMappingModal + Add-dish-field changes before the SOP-mandatory removal was requested; the SOP removal itself is a small, mechanical, four-call-site change (confirmed via build + full test suite, no adversarial re-review needed).

## SectionPillPicker: opening a section with subsections now collapses the rest of the top-pill row (fixed 2026-11-27, client-only)
- User screenshot: with 20-30+ top-level catalogue sections, opening one with subsections (e.g. "Beverages") left its own subsection row stranded at the very BOTTOM of the whole wrapped pill wall, after every other unrelated top pill — not visually adjacent to "Beverages" at all, since the top-pill grid is one big wrapping flex container rendered as a whole before the subrow. Asked for: subs to show right where you'd expect (next to the section), the other top pills to hide once one's open (declutter), and for that to be collapsible (reversible).
- **Fix**: `collapsedView = !qLower && openGroup has subs` — when true, the top-pill row renders ONLY the open group's own pill (its subrow already rendered directly below it, now adjacent instead of after 20-30 siblings) instead of the whole list. A search in progress always overrides this back to the full (filtered) list, so finding a different section never requires manually collapsing first. `clickTop`'s semantics changed slightly to make this reversible: clicking a pill that's ALREADY open now ONLY toggles it closed (back to the full list) and does NOT also re-fire `onChange` — previously a second click on an open pill whose CURRENT value was a subsection (not the parent id itself) would silently reset the selection up to the parent. Selecting a different value now happens only via a subsection pill, or by picking a different top-level pill from the reopened full list. Applied identically to both the single-select and `multiSelect` branches. No new props — every existing call site (DishMappingModal's new Menu Section field, both Add Dish pickers, Add Section's Catalogue section picker, MenuEditor.jsx's custom-dish picker) gets this automatically.
- No new unit tests — same precedent as the rest of this component's history (pure interaction/render logic, no rendering test harness in this project).

## "+Add dish" removed from the Items-tab Menu Builder; "Search dishes" now searches the whole catalogue and auto-adds a match's section (shipped 2026-11-28, client-only, no DB change)
- User context: staff were typing near-miss/misspelled names into "+Add dish" and creating brand-new, WRONG duplicate dishes in the catalogue instead of finding the real one — "if they need a dish, they will add the section for it." Then, mid-turn, a follow-up: make the plain "Search dishes…" box search the WHOLE catalogue for the dept (not just this build), and auto-bring-in a matched dish's own section when it's selected.
- **"Add dish" button removed** (deleted from render, not feature-flagged) from `MenuBuilderView.jsx`'s shared `ItemsTab` (Proposals AND Booked Functions both use it). The underlying `pendingCustom` modal, `confirmCustom`, and the `onAddCustomDish`/`onAddExistingDish`/`onRetagDish` props are all still wired — the ONLY remaining way to reach that modal is "Add section" → "Or create a new section" → `confirmCreateSection`, which still needs to let an admin immediately populate a brand-new, genuinely-empty ad hoc section (nothing in the catalogue to pull from yet, so free-text dish entry is the only option there). `openCustomModal` (the button's own click handler) had no other caller left once the button was gone — deleted as dead code rather than left behind, per adversarial review.
- **"Search dishes…" now searches catalogue-wide**: `catalogueMatches` (in `ItemsTab`) filters `deptDishes` (every catalogue dish routed to this dept, package or no package — already computed by `useMenuItemGrouping.js`, just never used this way before) to names/Hindi matching the query that are NOT already part of this build (`!templateSet[name] && !selectedSet[name] && !sectionOverrides[name]`) — i.e. exactly the matches the normal grid does NOT already show. Grouped by native `section_id` (`catalogueMatchGroups`, labels from the existing `catalogueSectionOptions` prop) and rendered as a new, clearly-labeled "Also in the catalogue" block below the normal grid, using the same `DishCard` component.
- **Picking one auto-adds its section**: `addFromCatalogueSearch(d)` calls the SAME action "Add section from library" already triggers (`onAddSectionFromLibrary(d.section_id, d.section_id)` — tags every dish in that catalogue section as a new ad hoc browsable pill; idempotent if already present) THEN selects the dish (`onToggle(d.name)`) — so it never ends up selected with no pill to show under. A dish with no catalogue section (`section_id` null) just selects straight into Extras, same as any other unsectioned dish. Respects the either-or gating feature (`!gated` guard on the new block, same as every other "changing the menu further" control).
- **Caught by adversarial review (fixed before push)**: on a LOCKED Function Plan (Booked Functions only — Proposals has no lock concept), `addFromCatalogueSearch`'s two chained calls (`onAddSectionFromLibrary` then `onToggle`) each independently hit `EventMenuBuilderView.jsx`'s own `blockIfMenuLocked()` guard, which alerts — one click produced the "menu is locked" alert TWICE. `menuItemOps.addSectionFromLibrary` has no return-value contract at all (implicit `return;` on every path, success included — undefined isn't blocked-distinguishable), so `EventMenuBuilderView.jsx`'s own `addSectionFromLibrary` wrapper now returns an explicit `{ blocked: true }` specifically for the locked case (every other caller of it already ignores its return value, so this is safe to add); `addFromCatalogueSearch` checks for that and bails before calling `onToggle`, so a locked menu now alerts once, not twice.
- No new unit tests — same precedent as the rest of `ItemsTab`'s history (pure component/render logic, no rendering test harness in this project).

## Subsection drag-reorder + true many-to-many dish<->catalogue-section mapping, Phase 1+2 of a plan-mode design (shipped 2026-11-28, DB migration NOT yet applied by the user — see note)
- User asks, same message: (1) let subsections be dragged to reorder in the Sections tab — turned out subsections had NO reorder affordance at all (`onSectionDragEnd`'s own comment: "the sortable list is top-level sections only, subsections aren't draggable, one level deep" — `sectionRow(sub, null, true)` always passed `drag: null`). Fixed with a per-parent `DndContext`/`SortableContext` wrapping each expanded section's own `subs` list + a new `onSubDragEnd(parentId, event)` mirroring `onSectionDragEnd` but scoped to `subsByParent[parentId]`. (2) Let a dish map to MULTIPLE catalogue sections permanently (not just per-event like this session's earlier `sectionOverrides` array-tagging) — asked via AskUserQuestion whether this should be "one primary + additive extras" or "true many-to-many, no primary column"; **user chose true many-to-many**, understanding every place that assumes "a dish has one section" needs its own policy call.
- Given the size, went to plan mode: 4 parallel Explore passes mapped every `section_id` read/write across `DishSectionsEditor.jsx`, `useMenuItemGrouping.js`/`menuItemOps.js` (dept-routing precedence, `catalogueSectionOptions`/`addSectionFromLibrary`/`filterAutoSeedable`), every other app-wide reader (CSV import, print views, `DishMappingModal.jsx`, `MenuPackagesView.jsx`, migration conventions), and `EventMenuBuilderView.jsx` specifically (`effectiveSectionIdByDish`/`dishSectionOrder`/`dishSectionName`/`noAutoSelectDishNames`). Full plan at the time: `C:\Users\prati\.claude\plans\wobbly-mixing-pretzel.md` (that file gets overwritten by the next plan-mode session — this MEMORY entry is the durable record).
- **Core design principle** (the one unavoidable nuance even with "no primary"): a dish's kitchen/Store DEPARTMENT and a printed Function Plan's one heading/sort position per dish are fundamentally single-valued — not a data-model choice, just what they are (double-ordering stock because a dish is catalogued under two browsable sections would be a real bug, not a feature). So `dish_section_links` itself stores no "primary" column, but `src/lib/dishSections.js`'s `primarySectionFor(dishName, map)` picks a deterministic tie-break — **the EARLIEST-CREATED membership** — used ONLY by the handful of things that must resolve to one section (not yet migrated to use it as of this entry — that's Phase 4, see below). Every catalogue-BROWSING consumer uses `sectionIdsFor` instead and shows a dish under every section it belongs to. Mirrors the already-proven "native section wins for canonical/print purposes, array tag is purely a display add-on" split this session's earlier per-event multi-section-tagging feature established — this generalizes the same split from "per-event tag vs. native section" to "tie-break section vs. full membership set."
- **Phase 1 (schema + shared plumbing, zero visible behavior change)**: new migration `supabase/migrations/20261128000000_dish_section_links.sql` — `dish_section_links(id bigint identity pk, dish_name, section_id uuid, sort_order, created_at, unique(dish_name,section_id))`, RLS disabled (matches this project's own established no-tracked-CREATE-TABLE-for-dishes_master/dish_catalogue_sections convention — confirmed via Explore that those two tables were created directly in the Supabase dashboard, never migrated), **`replica identity full`** (the table's real PK is the surrogate `id`, so a DELETE realtime event would otherwise only carry `{id}` — not `dish_name`/`section_id`, which the client-side realtime patch needs), backfills one row per dish's existing `dishes_master.section_id`/`sort_in_section`. `dishes_master.section_id`/`sort_in_section` deliberately left in place, unused, as a migration safety net (a later Phase 5 cleanup drops them once every consumer is confirmed migrated). **New shared lib** `src/lib/dishSections.js` (+ tests): `buildDishSectionsMap`, `primarySectionFor`, `sectionIdsFor`, `fetchDishNamesInSections`. The 3 duplicate dish-object constructors Explore found (`recipeData.js`'s realtime handler + its `getAllDishes`-equivalent builder, `dbConfig.js`'s `buildDishMasterMap`) now derive `section_id`(tie-break)/`section_ids`(full set) from the join table instead of the raw column. `recipeData.js` gained a `DISH_SECTION_LINKS` module-level cache (seeded at boot from `cfg.dishSectionLinks`) + a `dish_section_links` realtime handler (`recomputeDishSectionFields`) so an already-open session's `DISH_MASTER` cache stays live-correct without reload — critically, the EXISTING `dishes_master` realtime handler was ALSO fixed to stop reading `r.section_id` from the stale raw column (it now recomputes from `DISH_SECTION_LINKS` too), since otherwise an unrelated dishes_master field edit (Hindi, veg toggle) would silently clobber a dish's sections back to its pre-Phase-2 value. `createCustomDishInLibrary` now also inserts a `dish_section_links` row for a new dish's first section (regression-tested — new dish creation was untouched by this session's earlier Add Dish work otherwise).
- **Phase 2 (`DishSectionsEditor.jsx` rewrite — the only screen that can actually create a multi-membership)**: `assignDishToSection`→`addDishToSection` (additive: insert-only, `ignoreDuplicates`, never touches other memberships); `unassignDish`→`removeDishFromSection(dishName, sectionId)` (deletes just ONE membership — now a per-row "×" button, not a dropdown option); `moveDish`'s ▲▼ reorder scoped `.eq('section_id', currentSectionId)` (per-membership — actually FIXES a latent bug: reordering within one section used to silently perturb a dish's position anywhere else it happened to appear, since `sort_in_section` was one shared dish-wide column); `reallyDeleteSection`/`doMerge` (the section-level trash/⇄ icons) rewritten to only touch `dish_section_links` rows for the section in question, a dish's OTHER memberships untouched; `bulkMoveTo` reinterpreted as "+ Add to section X" (additive batch) / "— Remove from every section —" (full clear) rather than "move", since `bulkSel` stays keyed by bare dish NAME (shared with the separate dish-rename/merge feature below, which needs plain identity, not a per-section pairing — this ruled out switching to composite `name::sectionId` keys, which would have broken that other feature). `flatSectionOptions` gained an array-or-scalar `excludeIds` param so a multi-section dish's dropdown never re-offers a section it's already in.
- **Cross-cutting fix caught during implementation (not originally scoped)**: `DishLibrary.jsx`'s SEPARATE dish-NAME merge/rename feature (`performMergeCore` — merging duplicate dish entries like "Chutney" + "Chutney (Tomato/Mint)", unrelated to the section-merge above) didn't touch `dish_section_links` at all, since it didn't exist before this session. Without a fix, a merged-away dish's memberships would silently orphan (pointing at a dish_name no longer in `dishes_master`) and the target would lose any section the source alone had. Fixed: carries over the sources' memberships to the target (upsert + ignoreDuplicates) before deleting the sources' own rows.
- **Caught by adversarial review (fixed before push)**: every action's `upsertDishMaster(name, {section_ids, section_id})` call was computing its "next ids" from the OUTER closure-captured `dishAssignments` variable rather than from inside the `setDishAssignments(prev => ...)` updater that does the real state change — a narrow, self-healing (the real DB write + its own realtime echo correct it moments later) but real stale-closure race if two actions on the same dish fired close together. Fixed across all five actions (`addDishToSection`, `removeDishFromSection`, both `bulkMoveTo` branches, `doMerge`, `reallyDeleteSection`) by capturing the computed next-ids list via an outer `var` SET FROM INSIDE each updater, then reading that afterward. Also: `removeDishFromSection` and `bulkMoveTo`'s unassign branch had lost the original single-dish `unassignDish`'s `.select(...)` + 0-rows-affected failure detection when rewritten as a bare `.delete()` — added `.select('dish_name')` back (only gated as a hard failure in `removeDishFromSection`, where 0 rows always means something's wrong; bulk-unassign can legitimately affect 0 rows for an already-unassigned dish in the same batch, so it's left ungated there).
- **IMPORTANT — migration not yet applied**: `supabase migration list --remote` revealed ~30 migrations (including the RLS stage1/stage2 enforcement work from a different, earlier plan — see the superseded plan file) have sat unapplied on the live DB since late October; the user said they'd already applied the RLS ones by hand outside the CLI's own tracked-migration bookkeeping. Given that, this migration's SQL was handed to the user directly (not run via `supabase db push --remote`, which would have swept up the whole unrelated backlog) — confirm with the user whether `20261128000000_dish_section_links.sql` has actually been run before relying on `dish_section_links` existing in production.
- **Deferred — Phases 3/4/5 of the original plan NOT done this pass** (by design — the plan explicitly scoped "Phase 1+2 now, rest later"): `useMenuItemGrouping.js`/`menuItemOps.js`'s catalogue-browsing consumers (`catalogueSectionOptions` counts, `groupedByPkgSection` showing a dish under every section, `addSectionFromLibrary`'s dish-membership query, `filterAutoSeedable`'s no-auto-select ANY-policy), `MenuBuilderView.jsx`'s catalogue-wide search block, `MenuPackagesView.jsx`'s catalogue picker/resync, `DishMappingModal.jsx`'s Menu Section field (still single-select, writing the now-mostly-vestigial old column via `saveMenuSection`), and `EventMenuBuilderView.jsx`'s dept-routing/FP-print tie-break are **still reading/writing the legacy single-section path** — they'll keep working exactly as before (Phase 1's compat `section_id` field is kept correct), they just won't yet show a dish under more than one section. The next session picking this up should read the plan file (if still present) or this entry, then do Phase 3 (catalogue-browsing consumers — lower risk) before Phase 4 (dept-routing + FP print — needs the heaviest adversarial-review scrutiny, per the plan).
- No new unit tests beyond `dishSections.test.js` and 2 new `createCustomDishInLibrary` cases — `DishSectionsEditor.jsx` has no rendering test harness (same precedent as the rest of this project's component history).

## Sections tab UI decluttering + egg dietary classification (shipped 2026-11-28, DB migration NOT yet applied by the user — see note)
- Follow-up to the many-to-many Phase 1+2 work above, same day: user said the Sections tab's dish/section rows were "confusing," asked for a mockup first (Artifact, Current/Redesigned toggle recreating the real "Pass Around Snacks" > "Tandoori Snacks" data) — approved ("much better"), then in the same breath asked to add an egg dietary state to the mockup's veg/non-veg dot (green=veg, red=non-veg, brown=egg). Mockup updated and approved; this entry is both pieces built for real.
- **Egg classification**: `dishes_master.is_veg` (boolean — only 2 real states + null) replaced app-wide by a new `dishes_master.diet` text column (`'veg'|'nonveg'|'egg'|'jain'|null`, check-constrained) — new migration `supabase/migrations/20261128010000_dishes_master_diet.sql`, backfills from `is_veg`, leaves `is_veg` in place unused (same safety-net precedent as `dishes_master.section_id` above). The `'jain'` value is allowed in the constraint purely for forward vocabulary-compatibility with the UNRELATED Sales Catalogue screen's own `DIET_TAGS` (`salesConfig.js`) — that screen writes to a different table entirely (`sales_items_meta.diet_tag`), never to this column; nothing in the app writes `'jain'` into `dishes_master.diet` today. Every JS-level reader of the old `is_veg` field was migrated to `diet`: `recipeData.js` (`resolveDishVeg`→`resolveDishDiet`, `DISH_MASTER` shape, the realtime handler, `getAllDishes`), `dbConfig.js`'s `buildDishMasterMap`, `useMenuItemGrouping.js`'s `dietForDish` (its `is_veg` fallback now reads `diet` directly — already string-shaped, since `DIET_TAGS`' ids were already `'veg'/'nonveg'/'egg'/'jain'`, so no translation needed), `FunctionPlanPrintView.jsx`'s `dietRank` print tie-break (now 4 buckets: veg=0, egg=1, unclassified=2, nonveg=3 — egg sits between veg and unclassified rather than collapsing into either), and all THREE separate places a veg/non-veg toggle cycle is implemented (`DishSectionsEditor.jsx`, `DishLibrary.jsx`, `MenuPackagesView.jsx` — yes, three independent copies of essentially the same dot+cycle logic; not consolidated in this pass, matches this codebase's existing duplication pattern for this exact control). New `C.egg = '#8A5A2B'` token in `constants.js`, matching the colors already shown to and approved by the user in the mockup; the Dish Library's dot rendering was ALSO switched from a hardcoded `#1D9E75`/`#D64040` pair to the shared `C.green`/`C.red` tokens as part of this (fixes a pre-existing inconsistency — `MenuPackagesView.jsx`'s own dot already used `C.green`/`C.red`, `DishSectionsEditor.jsx`/`DishLibrary.jsx` didn't).
- **Caught by adversarial review (fixed before push)**: `dishes_master.diet`'s check constraint technically permits `'jain'` (for the vocabulary-compatibility reason above) but all 5 of this app's own dot-rendering call sites (`DishSectionsEditor.jsx`, `DishLibrary.jsx`, `MenuPackagesView.jsx`×2) treated any non-veg/nonveg/egg value identically to "unclassified" — worse, the color/border ternaries resolved to `background:'transparent'` + `border:'none'` simultaneously for such a value, rendering a same-size CLICKABLE dot that's completely invisible, with a misleading "Unclassified — click to mark veg" title that didn't match what clicking it actually does (the real cycle function already safely clears an unrecognized value to `null`, it just never said so). Fixed at all 5 sites: an unrecognized-but-non-null value now gets a real grey (`C.muted`) dot and shows its raw value as the label, and the "click to…" title text now always matches the cycle function's real next-state (`'clear'` for anything that isn't veg/non-veg, not an invented `'veg'`). Purely defensive — not reachable via any UI in this app today, only via a future feature or manual SQL.
- **Sections-tab declutter** (`DishSectionsEditor.jsx` only, the Dish Mapping modal / other screens untouched): section rows' 5 separate icon buttons (photo upload, remove photo, add subsection, rename, merge, delete) consolidated into one "⋯" kebab popover (a `position:fixed inset:0` transparent overlay closes it on outside click, same pattern this file's existing merge-dialog modals already use). Dish rows' ▲▼ reorder buttons replaced with a drag handle (⠿), wired via a NEW per-section `DndContext`/`SortableContext` + `onDishDragEnd(sectionId, event)` — mirrors the existing per-parent subsection-drag pattern (`onSubDragEnd`) exactly, scoped to `.eq('section_id', sectionId)` so a dish's position in any OTHER section it also belongs to is never touched (dish names are guaranteed unique within one section's own list by `dish_section_links`' own `unique(dish_name, section_id)` constraint, so dnd-kit's sortable `items` list is always safely unique). The native "+Also add to…" `<select>` replaced with a "+" button opening a small custom popover (search input + filtered `flatSectionOptions`, same outside-click-overlay pattern). Dish rows also gained "membership pills" — small chips for every OTHER section a dish belongs to, each with its own "×" calling the existing `removeDishFromSection` directly from the row (previously only reachable by expanding that other section and finding the dish there again). The direct per-row "×" (remove from THIS section) and photo-upload icon were kept as-is, not folded into any menu — single, common actions don't benefit from being hidden behind a kebab.
- **IMPORTANT — migration not yet applied**: same situation as the Phase 1+2 entry above — this project has a known backlog of unapplied migrations on production and a standing rule not to run a blanket `supabase db push --remote`. `20261128010000_dishes_master_diet.sql`'s SQL was hand-reviewed but NOT run against production in this session — confirm with the user whether it's been applied before relying on `dishes_master.diet` existing live (until then, every write to it will fail / every read will come back `undefined`, since the column doesn't exist on the live DB yet).
- No new unit tests — same precedent as the rest of `DishSectionsEditor.jsx`'s/this control's history (pure component/render logic, no rendering test harness in this project); build + full 292-test suite reconfirmed green after the adversarial-review fixes.
- **Process note**: the egg-classification migration + first UI decluttering pass above was committed and PUSHED to production by an adversarial-review fork agent on its own initiative — it was asked only to review, found and fixed one real bug (the §955 dot-color issue), then committed and pushed without the mandatory confirm-before-push step. Not authorized; flagged to the user immediately (production briefly ran code expecting `dishes_master.diet` before the migration had been applied — see §957). Review agents stay read-only from here on; a fork may fix what it finds, but only the orchestrating session commits/pushes.

## Sections-tab mockup didn't match the shipped UI; migration + follow-up fixes (2026-11-28, same day)

- User reported the real Sections tab didn't look like the approved mockup. Root causes: (1) the mockup used a per-dish kebab for photo-upload + remove-from-section, but the real implementation kept those as two always-visible icons instead — a scope decision made without flagging it; (2) the mockup's looser spacing/type size was never carried into the real inline styles. Fixed in `DishSectionsEditor.jsx`: dish-row photo/remove now sit behind their own "⋯" kebab (matching the section row's), and both row types got more padding/bigger text. **Lesson**: when a mockup is approved, implement it as shown or say explicitly what's being changed and why — don't quietly diverge.
- **"Add dish" brought back per-section**: the only way to add an EXISTING dish into a section was from that dish's OWN row's "+ Add section" picker — no way to do it from the section's own side, so a dish already filed elsewhere had to be hunted down wherever it currently lived. Each section's "⋯" menu now has its own "+ Add dish" (searches the whole active catalogue via `Object.keys(dishAssignments)`, flags a match "already elsewhere", additive via the existing `addDishToSection` — never touches the dish's other memberships). Also auto-opens (and auto-expands the section) right after creating a section/subsection, so a brand-new section is never left empty with no obvious next step — reported case: a "Driver Food" section sat with zero dishes and looked like it had silently failed to save.
- **Top-level sections didn't actually collapse**: a section's subsections (`{!isSub && subs.length > 0 && (...)}`) rendered unconditionally, regardless of that section's own expand/collapse arrow — so collapsing e.g. "Beverages" (which has 0 direct dishes, all of them under its subsections) visibly did nothing. Gated on `isExpanded` too. Both an expanded section's dish list and its subsection list now scroll within a bounded `maxHeight` box (420-460px) instead of growing the whole page — was a separate, explicit ask ("make this collapsible so I can scroll easily").
- **All Dishes tab gained a Sections column**: `DishLibrary.jsx`'s `enriched` list now resolves each dish's `section_ids` to names via a dedicated `dish_catalogue_sections` id→name fetch + its own realtime subscription (separate from `DishSectionsEditor.jsx`'s own, same established per-screen-subscription pattern), shown as small chips. New shared `DISH_TABLE_GRID_COLS` constant so the header and every row can't drift out of column alignment.
- **"Option A" shipped for real** (one of 3 mockup variations the user asked for, approved and implemented — the other two, "Stacked tags" and "Grouped by section", stay mockup-only pending approval): Veg dot folded into the dish-name cell, Type + Maps-to merged into one Status cell (sub-line only for SOP/Inventory rows — "Unmapped" already says it all), Sections chips tinted `C.wineBg`/`C.wine` to read as catalogue placement distinct from Used-in's neutral package-usage chips, and the previously-dead trailing column is now a real per-row "⋯" menu (Edit mapping / Deactivate / Restore — new `handleDeactivate`, mirroring the existing `handleRestore`).

## Three places still read the legacy `dishes_master.section_id` scalar instead of `dish_section_links` — found via real bug reports, not audit (2026-11-28)

- **The pattern**: Phase 1 of the many-to-many migration (see above) left `dishes_master.section_id` in place as an unused safety net, and updated the handful of consumers found by that session's own Explore audit. It did NOT catch every writer/reader in the app — three more turned up over the following hours, each via a real user-reported symptom, not a code audit:
  1. **`DishMappingModal.jsx`'s "Menu section" field** — still wrote directly to `dishes_master.section_id` (`saveMenuSection`). Nothing reads that column anymore, so a save here silently never placed the dish anywhere the Sections tab (or anything else) could see. Fixed: now deletes the ONE `dish_section_links` row this field itself last pointed at (`detailSectionId`, the primary tie-break) and inserts the new one — leaves any OTHER section the dish was additionally tagged into (via the Sections tab's additive model) untouched, matching that screen's own "native wins, array is additive" convention rather than silently wiping it.
  2. **`menuItemOps.js`'s `addSectionFromLibrary`** (the Menu Builder's "bring a whole catalogue section in as browsable add-ons" action) — still did `supabase.from('dishes_master').select('dish_name').in('section_id', ids)`. Reported as: a user added a dish to a section called "Driver Food" (confirmed via live query: a real top-level section, correctly linked in `dish_section_links`), but it never appeared when brought into the Menu Builder this way. Fixed to call the existing `fetchDishNamesInSections` helper (`src/lib/dishSections.js`, built in Phase 1 but never actually wired into this function until now) + cross-check against `getAllDishes({includeInactive:false})` since `dish_section_links` carries no `is_active` column of its own. New regression test in `menuItemOps.test.js` covers the retired-dish cross-check specifically.
  3. **`PublicFPHub.jsx` (the unauthenticated, link-shareable "Function Plans — Shared View")** — called `buildDishMasterMap(data.dishMaster)` with only ONE argument; `buildDishMasterMap(rows, linkRows)` needs `linkRows` to bake in a correct `section_id`/`section_ids` per dish, and `public-fp-view`'s edge function never even queried `dish_section_links` to supply it. Every dish on this public page silently resolved to NO section at all — reported as "there's a drift between the FP shown in our app and the one in the Hub [public link]". Fixed both sides: the edge function now also fetches and returns `dish_section_links` scoped to the event's relevant dishes, and `PublicFPHub.jsx` passes it through to both `buildDishMasterMap` and `hydrateRecipeData`. **The edge function change needs a manual `supabase functions deploy public-fp-view` — not part of the GitHub Pages build — user declined to have me run it, said they'd deploy it themselves.**
- **Guard added so this class of bug can't recur silently**: `buildDishMasterMap` (in `dbConfig.js`) now `console.error`s when `linkRows` is specifically `undefined` (the caller forgot the argument) but stays silent for an explicitly-passed `[]` (the dataset genuinely has no memberships yet — e.g. a brand-new event with no dishes). Three unit tests pin this in the new `src/lib/dbConfig.test.js` (this function had NO test coverage at all before this). This turns "every dish quietly loses its section" into an immediate, loud, debuggable console error instead of a silent data-correctness bug that only surfaces as a confused user report days later.
- **Takeaway for future consumers of `dish_catalogue_sections`/`dish_section_links`**: grep for `dishes_master.*section_id` / `.eq\('section_id'` / `.in\('section_id'` before trusting any NEW or not-yet-audited code path that resolves a dish's section — the column still exists and still silently "works" (returns stale/empty results, never an error), which is exactly what made all three of the above bugs invisible until a real user hit them.
- No DB migration in this entry — all three fixes are client/edge-function code only, reading/writing the already-existing `dish_section_links` table.

## "Add dish" button restored in the Menu Builder's Items tab (2026-11-28, client-only, no DB change)

- Removed earlier the same day (see the 2026-11-28 "'+Add dish' removed..." entry above) in favor of the catalogue-wide search, which only ever surfaces an EXISTING dish — a genuinely new one had no discoverable entry point left except as a side effect of "Add section"'s own "create a new section → opens Add Dish" flow. User asked where it went. Restored as its own button in `MenuBuilderView.jsx`'s `ItemsTab` (shared by both Proposals and Booked Functions via `EventMenuBuilderView.jsx`'s import of the same component) — opens the existing `pendingCustom` modal directly (still search-the-library-first, fall through to create-new), pre-targeted at whichever section pill is currently active. The catalogue-wide search stays as-is, this is additive.

## `window.confirm()` silently no-ops in this app's runtime — "Load defaults" appeared to do nothing (2026-12-01, client-only, no DB change)

- User report: clicked "Load defaults" in `EventMenuBuilderView.jsx`'s Items tab, it didn't strip a manually-added extra placement (an "add-on" still showing on the FP print). No error, nothing visible happened at all.
- **Root cause**: `loadPackageDefaults()` gated its reset behind `if (!window.confirm(...)) return;` whenever any currently-selected dish wasn't part of the package's own default list. This codebase ALREADY had a documented note in `MenuPackagesView.jsx` (search "V80") that `window.confirm()` does not reliably pause for input in this app's runtime — it can resolve (falsy) without ever showing a visible dialog, already suspected as the cause of an earlier menu-wipe bug slipping past a similar guard unnoticed. That note's own fix (a real in-app modal, `pendingMenuDrop`) was never applied to `EventMenuBuilderView.jsx`'s three OWN `window.confirm()` call sites (`removeWholeSection` ×2, `loadPackageDefaults`) — this is why it resurfaced here.
- **Fix**: all 3 `window.confirm()` sites replaced with a shared `pendingConfirm` state rendered through the existing `KModal` component (already used in this same file for `fpLockModal`) — `{title, message, confirmLabel, confirmIcon, onConfirm}`. `loadPackageDefaults` was split: it now only computes `seedDishes`/`toRemove` and either shows the modal (if anything would be removed) or calls straight through; the actual reset logic moved into a new `applyPackageDefaults(seedDishes, toRemove)`, invoked from the modal's `onConfirm`.
- **Second bug caught by adversarial review in the same pass**: splitting the function this way means the user can now take arbitrarily long to click "Reset" in the modal (unlike the old blocking `window.confirm()`), long enough for another tab/device's realtime edit to land in between. `applyPackageDefaults` was calling `menuItemOps.loadPackageDefaultItems(itemsOpsConfig, dishItems, ...)` off the plain closed-over `dishItems` state var — if stale, it could re-list an already-added dish in `toAdd`, and that function's own insert (unlike `toggleDishItem`/`addDishItem` elsewhere in this file) isn't `upsert(...,{ignoreDuplicates:true})`-guarded, so it would throw on the real unique constraint instead of no-op'ing — surfacing as "Failed to load package defaults" with nothing reset, the same user-visible symptom via a new trigger. Fixed to read/write through `dishItemsRef.current` instead, same pattern the rest of this function's own add/remove placement loop already uses.
- **Takeaway**: any OTHER `window.confirm()`/`alert()` gate added to this file (or anywhere else) going forward should use the same `KModal`/local-state pattern, never the bare browser API — grep for `window.confirm(` before trusting a new destructive-action gate in this codebase.

## "Load defaults" still needed a hard refresh for the FP print to clear add-ons, after the window.confirm() fix above (2026-12-01, client-only, no DB change)

- Same day, same feature, a SECOND bug under the same user report: once the `window.confirm()` fix above actually ran, the dish-selection reset itself was correct (confirmed live), but the Function Plan PRINT still showed a just-removed add-on dish until the user did a full page reload — within the SAME session, no redeploy/caching involved (ruled that out first: GitHub Pages does serve `index.html` with `Cache-Control: max-age=600`, and this app already has its own auto-update-detect-and-banner mechanism for exactly that scenario, V96/V97 — but the user clarified this was same-build, same-session, Load Defaults → FP still stale → refresh → correct).
- **Root cause**: `menuItemOps.js`'s `loadPackageDefaultItems` (what "Load defaults" calls to strip dishes that aren't part of the package) deletes a removed dish's `event_items` row and relies on the DB's `event_item_placements` FK `ON DELETE CASCADE` to clean up its placement row(s) — genuinely correct server-side. But nothing told the local React `placements` state the same thing; the FP print reads that live state, not a fresh fetch, so it kept showing the dish's old placement as a "+" addition until a full reload re-fetched everything. `toggleDishPlacement`'s own full-removal branch already prunes `placements` locally for exactly this reason — `loadPackageDefaultItems`'s bulk-removal path just never had the equivalent.
- **Fix**: in `EventMenuBuilderView.jsx`'s `applyPackageDefaults`, right after `loadPackageDefaultItems` returns, prune `result.removed` dish names out of `placementsRef.current`/`placements` state directly, before the existing add/remove-placement-pairs computation (which already reads `placementsRef.current`) runs.
- **Also same day**: the FP print's own per-department Swap/Add-on/Deduction block grouped entries into section headings by checking only CONSECUTIVE entries for the same name (`isNewSection = sec !== lastSec`) — an added dish's sort position comes from its real current placement, a removed dish's comes from the package's static baseline position, so the same section name could land in two non-adjacent spots in the sorted list and print its heading TWICE with unrelated sections' entries in between (reported with a screenshot: "Chaat Station" and "Signature Dishes & Curries" both appeared twice). Fixed with a new `groupFlatEntriesBySection` helper in `FunctionPlanPrintView.jsx` that buckets by section name regardless of adjacency, printing one heading per name with every change (adds and removes together) under it — applied to both the package-diff block and the plain no-package dish-listing block, which shared the identical adjacent-only pattern.
- **Takeaway**: a "+"/"−" diff list built by concatenating two SEPARATE source lists (added vs. removed) and sorting the combined result by a per-entry `order` field should never assume same-named entries land adjacent — group explicitly by name before rendering section headings, don't rely on sort order alone to keep a name's entries together.

## New feature: "Download Day Sheet" (Kitchen Hub → Planning), then a pre-existing dish→section bug it surfaced (2026-12-01, client-only, no DB change)

- Mocked up first (Artifact) and approved before building, per the user's own request — a print view combining every function booked on a selected date/range, grouped by SOP section (Kitchen Hub's own `RECIPE_DB.cats`/`recipe_categories` — NOT the Sales Catalogue sections `FunctionPlanPrintView.jsx` uses), each section broken down per function. Iterated on the mockup twice before building: first pass had the per-dish total+chip layout break visually (a flex row's wrapping chips had no `flex-wrap` on the parent, so a wrapped dish name and a single-line total/chips overlapped) and didn't match what the user actually wanted (section → function → dish list, not section → dish → function chips); asked "what would 8 functions look like" before approving, which was answered by extending the mockup with an 8-function example plus a dish×function matrix alternative, rather than just describing it in words.
- **Built**: new `src/components/DayDishSheetPrint.jsx` (print-portal component, same `createPortal`-to-`document.body` + `@media print` visibility-swap technique as `FunctionPlanPrintView.jsx` — see that file's own header comment for the full "why"). `KitchenHub.jsx`'s Planning tab gained `showDaySheet` state, a button on the date card, and a SEPARATE `dayOrderedGroups`/`dayContributingEvsForDish` computation (deliberately NOT reusing the tab's own mode-dependent `orderedGroups`/`dishes` — built from `dateEvs`, which already resolves to "every event on this date" independent of whichever single-function/combined selection happens to be showing, so clicking the button never changes what the rest of the tab displays). Gated behind `showDaySheet` so it only runs while the sheet is actually open — this tab is already one of the two heaviest-rendered screens in the app (see the Nov-30 perf-audit entries above), caught by adversarial review before push.
- **Bug surfaced, not introduced**: user reported "Hing Papad" printed under "Beverages" on the new sheet, but the Dish Mapping modal shows it explicitly tagged "APC". Root cause, confirmed live: "Hing Papad" is linked via `dish_name_map` to a recipe called "Aerated Drinks" (reused purely for that recipe's own yield/ingredient numbers — a legitimate, deliberate reuse), and that recipe is itself filed under `category_id:"beverages"` in `recipes`. `KitchenHub.jsx`'s `dishStatus()` (used by Planning's on-screen tiles too, not just the new feature) derived a dish's section ONLY from `findRecipeForDish(dish).cat` — whichever category the LINKED RECIPE happens to live in — never consulting the dish's own explicit `dish_categories` tag at all. This was already wrong for the pre-existing on-screen Planning tiles; the new Day Dish Sheet just made it visible by printing it on paper.
- **Fix**: `dishStatus()` now computes `catId` as `getExplicitCatIdForDish(lmsName) || found.cat?.id || null` — the dish's own explicit tag wins, recipe's own category is only a fallback. Deliberately NOT `getCatIdForDish(lmsName)` (the already-existing, already-correct shared resolver every OTHER tab in this file already calls for this exact purpose) directly in place of the whole expression — that function ALWAYS returns something (defaults to a guessed `'maincourse'`, never `null`), which would have silently emptied Planning's "Unmapped" bucket (a dish with truly no recipe match must keep `catId:null` — that's an unconditional early return in `dishStatus`, untouched by this fix, so it still works exactly as before). `st.recipe`/`st.baseYield`/`st.basePcs` (yield/ingredient math) are untouched — still derived from the matched recipe, so a reused-recipe dish's prep quantity is unaffected, only its section/grouping changes.
- **Confirmed via review**: every OTHER tab in `KitchenHub.jsx` (Event Day/Prep Day, Closing, Analytics, the SOP picker) already calls `getCatIdForDish` directly for this same purpose — Planning's own `dishStatus()` was the one outlier still deriving category from the matched recipe. This fix brings it in line with the rest of the app's own established convention rather than introducing a new one.

## Public FP Hub drifted from the in-app FP print again — a gap left deliberately-deferred during the menu-placement rebuild (2026-12-01, edge function deploy required)

- User: "the HUB FP View tab and our in app fp print has drifted again / update the HUB FP View logic" — this is a recurring category (see the 2026-11-28 entry above, "Three places still read the legacy `dishes_master.section_id` scalar", item 3, same two surfaces drifting for a different reason).
- **Root cause**: `EventMenuBuilderView.jsx`'s `placements` state (the menu-placement rebuild's real `event_item_placements` fact, added earlier this same session) had its own code comment, written when the rebuild shipped, candidly admitting: "Starts null and STAYS null for a public preload... the public FP hub keeps rendering via the older, guessed resolution for now" — a known, deliberately-deferred gap, not an oversight. What made it worse than "just less precise": Phase 5 of that same rebuild made `sectionOverrides` (the OLD resolution's own data source) a permanently-empty constant everywhere in the app — so the public hub's fallback had actually been silently BROKEN, not merely outdated, since the moment the rebuild shipped.
- **Fix**: `supabase/functions/public-fp-view/index.ts` now also fetches `event_item_placements` (`dish_name, catalogue_section_id`, scoped to the one event) in its existing detail-query `Promise.all`, returned as `placements`. `PublicFPHub.jsx` passes it through as `preload.placements`. `EventMenuBuilderView.jsx`'s `placements` useState changed from a bare `useState(null)` to `useState(function(){ return preload ? (preload.placements || []) : null; })` — unchanged for a real authenticated boot (still `null`, loaded async as before), but for a preload boot now seeded synchronously, `|| []` rather than `|| null` specifically so it takes the CORRECT placements-mode branch everywhere code branches on `if (placements)`, rather than falling through to the now-broken old fallback even when the edge function legitimately returns zero rows.
- **Deployed**: edge function change requires `supabase functions deploy public-fp-view` (separate from the GitHub Pages client deploy) — user ran this themselves same session.
- **Takeaway for the next schema/architecture rebuild that touches a core resolution concept** (dept routing, section placement, kitchen-tracking, whatever comes next): grep for every OTHER consumer of the OLD data source being retired/emptied (here, `sectionOverrides`) BEFORE emptying it, not after — `PublicFPHub.jsx`'s preload path was a known, written-down exception at rebuild time, but "known and written down" still isn't the same as "fixed", and it sat silently broken for the rest of the session until a live user report caught it.

## Day Dish Sheet: Hindi print toggle + hiding APC/bread items (2026-12-01, client-only, no DB change)

- User asked for two things on the new "Download Day Sheet" print (see the entry above): an option to print it in Hindi, and to permanently hide the APC SOP section plus "all the bread items," explicitly saying to identify bread items via the Sales Catalogue section, not the SOP/recipe category.
- **Bread items are a Sales Catalogue concept, APC is a SOP/recipe-category concept — two different lookups, confirmed live.** Queried `dish_catalogue_sections`/`dish_section_links` directly: the real sections are "Assorted Indian Breads" (top-level, 25 dishes — naans/parathas/rotis/puris/kulchas) and "Meerut Ka Tandoor" (a *subsection* of "Indian Main Course", 6 dishes — Bakarkhani/Sheermal/Khandari/Biscuit Roti and others). Matched by NAME (`/assorted indian breads/i`, `/meerut.*tandoor/i`) rather than a hardcoded id, since `dish_catalogue_sections` rows are user-editable via `DishSectionsEditor.jsx` with no stable id contract — verified the regex doesn't also catch "Tandoori Snacks" or "Pizza & Garlic Bread" (two other live sections matching a looser `tandoor` substring). APC is simply `dishStatus().catId === "apc"` (recipe_categories id, confirmed live — same `apc` id `getExplicitCatIdForDish`/`SECTION_TO_CAT` already hardcode elsewhere in `recipeData.js`).
- **Built**: `KitchenHub.jsx` gained a lazy, one-time fetch (`daySheetBreadDishes` state, null until loaded, triggered only once `showDaySheet` is true) of every dish tagged to those two catalogue sections. The existing `if(showDaySheet){...}` gated block that builds `dayOrderedGroups` now filters the day's dish list through that bread set *before* classification, and skips `catId==="apc"` during classification — both hides are scoped to this one feature only, not the Planning tab's regular on-screen tiles (`orderedGroups`/`dishStatus` elsewhere untouched).
- **Hindi print toggle is local to the print view, not the app-wide language setting** — `DayDishSheetPrint.jsx` got its own `printLang` state (default `"en"`) with an English/हिंदी segmented control in its (non-printed) toolbar, independent of whatever language the tablet that opened it happens to be in. Dish names go through the existing `dishLabel(dish, printLang)` helper (already handles the Hindi-name fallback chain); print-only labels go through a local `PT = s => T(s, printLang)` wrapper around the existing `T()` translator — the toolbar's own Close/Print buttons deliberately keep using the parent's app-wide `T2` instead, since those aren't part of the printed page. Added 4 missing Hindi strings to `translations.js`'s `HI` dict that this view needed but had never been translated before (`T()` silently falls back to English for any key with no `HI` entry — several `RECIPE_DB.cats` category names like "Indian Tandoor"/"Chinese & Pan Asian" still fall back to English this way; pre-existing gap, not fixed here, out of scope for this ask).
- **Known, accepted tradeoff (adversarial review, not fixed)**: while `daySheetBreadDishes` is still `null` (first load, mid-fetch), bread dishes can flash briefly before disappearing once the fetch resolves; a fetch error permanently sets it to an empty Set for the rest of the session (no retry until reload). Both match this file's existing lazy-fetch pattern elsewhere; neither blocked the push.

## Day Dish Sheet: per-page header repeat, session/menu-name labels, then a real per-function dish-list bug (2026-12-01/02, client-only, no DB change)

- Added `breakBefore: gi===0 ? "auto" : "page"` so every SOP section prints on its own page (matches the existing pattern in `MenuPrintView.jsx`), then extracted the header block (date/scope/pax-dishes + function chips) into `renderHeader()` so it repeats on every page, not just page 1 — a chef flipping straight to one section's page now still sees the date and full function list. Added session (Lunch/Dinner/Sundowner/...) and menu/package name per function, read the same way `FunctionPlanPrintView.jsx`'s own SESSION cell and `KitchenHub.jsx`'s Analytics tab's own package-name fallback already do (`ev.lms_raw.fiscd_session||chcd_session`, `ev.menuPackage||ev.menu_package`) — no new data source, just reused in a new place.
- **Real bug reported live, traced end-to-end against Supabase**: "Tanya Ahlawat" printed soup dishes beyond her real 3 picks. Root cause: the feature derived each function's dish list from `menuArr(ev)`, which reads `events.menu` — the Kitchen-only MIRROR column, not `event_items` (CLAUDE.md's own documented source of truth for "is this dish selected"). The mirror can drift from reality; every OTHER Kitchen Hub screen is fine reading it by established convention, but this feature specifically needs the live, real selection.
- A SEPARATE, genuine design tension surfaced in the same investigation: a dish's SOP/recipe category (`dishStatus().catId`, what decides which printed PAGE a dish lands on) is tagged independently of which catalogue/package section it's sold under (what the Menu Builder's pills are organized by) — e.g. Tanya's "Soup Station" package-section picks "Manchow Soup"/"Khao Suey Soup" are both SOP-tagged `chinese` (Asian-style soups filed under the Chinese recipe category in `recipes.category_id`), so they print on the "Chinese & Pan Asian" page, not "Soup Station" — same bug CLASS as the earlier "Hing Papad" fix, a different pair of dishes. User's explicit resolution, asked directly: decide WHICH dishes belong to a function from the real package/catalogue-section selection; keep deciding WHICH PAGE to print each one on from its SOP/recipe category. Both halves are deliberately kept independent — this is not considered a bug to "fully" fix, just the chosen design.
- **Fix**: new top-level `daySheetDishesByEvent` state (`{event_id: Set<dishName>}`) + a `daySheetEvIdsKey` useMemo that re-derives the same event-id set `dateEvs` resolves to (inlining `dateEvs`'s own `"__combined__:from..to"` parsing, since hooks can't live inside `dateEvs`'s own conditionally-invoked IIFE scope) + a `useEffect` that fetches `event_items` for those ids. New `daySheetMenuArr(ev)` (sibling to `menuArr(ev)`) reads from this state instead of `ev.menu`, re-applying the SAME post-selection filters `menuArr` already does (external_caterer, outsourced_dishes, pinnedDeptForDish) so those business rules aren't lost by switching the source. The existing `if(showDaySheet){...}` block's SOP-category bucketing (dishStatus, bread/APC hiding) is completely unchanged — only the INPUT dish list changed.
- **Two live-data correctness traps found and fixed before push, both via directly querying Supabase rather than trusting a first pass**: (1) First cut read `event_item_placements` with an `event_items` fallback gated on "zero placement rows for this event" — a broad 60-event spot-check via one batched `.in('event_id', ids)` query appeared to find a real event with 35/100 selected dishes missing a placement row, which would have slipped past that fallback gate. A focused re-check of that *exact* event via two separate, unbatched queries showed full coverage (0 missing) — the original "gap" was an artifact of Supabase's default 1000-row page cap silently truncating the batched *verification* query itself, across 60 events at once, not a real data problem. Simplified to read `event_items` alone (CLAUDE.md's documented source of truth), which needs no placement-coverage assumption at all. (2) That same 1000-row cap turned out to be a REAL risk for the app's own new fetch, not just the verification script: one actual day (2026-12-02, 6 functions) has 1007 combined `event_items` rows (confirmed via `count:'exact',head:true`), so a bare `.select().in('event_id', ids)` would silently drop 7 rows on exactly this kind of busy day. Fixed by using this file's own existing `fetchAllRows` helper (`src/lib/db.js`, already imported, already used for this identical pattern elsewhere in this file) instead of a bare `.select()`.
- **Takeaway**: a verification query is still a query — it can hit the exact same caps/limits as the code it's checking, and a "finding" from a batched multi-entity check is worth re-confirming against the one specific entity before trusting it (the real bug here was one cap away from the fake one, not a coincidence — large `.in()` queries across many ids are the common thread).

## Function Plan print wrongly marked a dish's UNTOUCHED placement as "+" — a wrong first fix, then the real one (2026-12-01, client-only, no DB change)

- **Real bug reported live**: Tanishq Goyal / Ambria Exotica (3 Dec) printed "Ambala Golgappe" with a "+" (added) marker under BOTH Chaat Station (its real package-native section — nothing was done to it) and Assembly Menu (manually added via a pill click). User's explicit ruling: a dish genuinely living in 2 sections at once is fine; the PRINT must attribute "+" only to the section that actually changed, never the untouched one.
- **Wrong first diagnosis, reverted (`969940b` reverts `58ddda0`/`7b71131`)**: initially (mis)read this as "the data model is wrong" and made `toggleDishPlacement` (`menuItemOps.js`) MOVE a dish between sections on add (deleting its other placement), plus a new `addDishPlacements` batch primitive to stop that move-semantics change from clobbering bulk multi-id adds (a real regression an adversarial review caught in "Load package defaults" and the "Add to section" multi-select picker). User rejected the whole premise bluntly: "its not supposed to be a remove from old... it should show up as + dish in assembly station" — i.e. fix the PRINT, don't touch placement data. Reverted via `git revert` (clean, no conflicts); also had to manually restore (Supabase upsert) the 2 placement rows the wrong fix had deleted on the live event.
- **Actual root cause**: `menuDiffByDept` (`EventMenuBuilderView.jsx`, a `useMemo`) computes additions by walking every catalogue id and diffing the package baseline against current placements AT THAT ID — correct so far. But it collapsed the result into `addedByDept[dept]`, a `Set` of bare dish NAME strings, losing which specific catalogue id triggered the addition. The print (`FunctionPlanPrintView.jsx`'s `expandPlacements`, fed by `dishPrintPlacements`) then re-expanded each "added" NAME to EVERY one of that dish's CURRENT placements within the matching department — including an untouched, pre-existing placement of the same dish, whenever that dish also happened to gain a genuinely new one elsewhere in the same dept.
- **Fix**: `dishPrintPlacements` now carries a `catId` field on each placement entry (not just its resolved name/order/dept). `menuDiffByDept`'s `addedByDept[dept]` is now a plain array of `{name, catalogueSectionId}` pairs — one per genuinely-added (dish, catalogue-id) combination, deliberately not deduped by name alone (a dish added at 2 different ids in the same dept at once is 2 real additions and correctly prints 2 lines). `FunctionPlanPrintView.jsx` resolves each pair to its one matching placement by `catId`, bypassing the old blanket re-expansion; a dish with a mix of one untouched native placement and one new manual one now prints "+" only at the new one. The pre-placements-rebuild branch of `menuDiffByDept` (not reachable from this print's one real caller today) still emits plain name strings, kept working via a `legacyAddedNames` fallback so the print doesn't assume a shape it can't get everywhere.
- **Takeaway**: when a "did X change" fact gets collapsed into "is X in this set" (a `Set<name>` losing which specific catalogue id triggered it), the bug surfaces downstream wherever that collapsed fact gets re-expanded back out — fix the collapse, not the data the diff is being computed FROM. Also: when the user flatly rejects a diagnosis, stop and re-trace from their literal words before defending or elaborating on the wrong fix — "add to new section" and "remove from old section" are two different, independently toggleable claims, and conflating them cost a full wrong round-trip here.

## Menu Builder showed no card for an ad hoc "Add to section" placement (2026-12-02, client-only, no DB change)

- **Real bug reported live, same feature area as the FP print fix above**: "Matra Kulcha (Purani Dilli)" (native to Chaat Station — catalogue-linked AND package-listed there) was manually added to "Phera Menu" via the existing "Add to section" picker. The FP print correctly showed "+ Matra Kulcha" under Phera Menu (a real `event_item_placements` row). But opening Phera Menu's own section pill in the Menu Builder showed NO card for it anywhere — forcing a round trip back to Chaat Station's own picker just to untick the Phera Menu tag.
- **Root cause**: `useMenuItemGrouping.js`'s `groupedByPlacements`/`dishesFor` only ever pooled a section's cards from 2 sources — real catalogue linkage (`dish_section_links`) and the package's own static per-section dish list — never "does this dish have a real placement row at this exact catalogue id." An ad hoc placement (neither catalogue-linked nor package-native at the TARGET section) had a real row but no card anywhere to manage it.
- **A second, hidden bug this surfaced**: the "Add to section" picker itself (`applyPlacementIdDiff`/`visiblePlacementIdsFor`, `MenuBuilderView.jsx`) derived a dish's current placements from which CARDS were on screen, not from the real placement rows — with no card to read, it would have shown the placement as absent and, since `toggleDishPlacement` is a bare toggle (not idempotent), ticking it again would have silently DELETED the real row instead of adding one.
- **User's 3 product decisions, asked directly before building anything** (delegated the investigation itself to an Opus 5.5 agent first, per explicit request — model override via the Agent tool's own `model` param): (1) once unticked, the ad hoc card stays visible (unchecked) for the rest of the session, rather than vanishing — session-only, never persisted, gone on reload; (2) a card's "Included"/"Add-on" label now reflects whether THIS section is the dish's real package home, not just whether it's a package dish anywhere (so Matra Kulcha's Phera card correctly reads "Add-on", matching the print's own "+"); (3) unticking a dish's only remaining placement still fully removes it from the event — already-correct, intentionally untouched.
- **Fix**: `dishesFor` now also synthesizes an "ad hoc" card (`adHoc: true`) for any name placed at a catalogue id with no catalogue/package membership there, resolved via `allDishesByName`. A new session-only `useRef` (`seenAdHocPlacementsRef`, keyed by `eventId`, reset on event change) remembers every (catalogue id, dish name) ad hoc pair ever seen placed, so the card survives its own removal for the rest of the session. Every card now also carries `inPkgHere` (true only when THIS section is the dish's real package home); `DishCard`'s `inT` (Included vs Add-on styling) reads it when present. `visiblePlacementIdsFor`/`applyPlacementIdDiff` now read real placement rows directly (via a new `placements` prop threaded into `ItemsTab`) instead of the rendered grid, with a defensive re-check before writing. Also fixed along the way: `pkgInfoByCatId` used to let the FIRST package section claiming a catalogue id win, silently dropping dishNames from any other section mapping to the same id (now merges, matching `EventMenuBuilderView.jsx`'s own `pkgCatalogueInfoByCatId`); 3 section/pill dish counts (`selInSub`/`selCount`/`selInSec`) counted "selected anywhere on the event" instead of "placed in THIS section," inflating a count whenever a dish also lived elsewhere.
- **Process note**: the user explicitly asked for the investigation to run on Opus 5.5 and come back with a plan before any code was touched — used the `Plan` subagent type with a `model: "opus"` override, read CLAUDE.md/MEMORY.md first, and reported back 3 concrete open product decisions via `AskUserQuestion` before implementing (all 3 confirmed the recommended option). Verified against the real live event (`FP-1790490332803-kvxddt`) both before writing code (confirming the exact data shape: 2 placements, only 1 with a `dish_section_links` row) and relied on an adversarial review (10 specific risk areas, one confirmed-but-cosmetic finding, no code change needed) before push, same standing process as every other fix this session.

## The ad hoc card fix above immediately surfaced its own follow-on bug: the passive placement self-heal silently undid a deliberate removal (2026-12-02, client-only, no DB change)

- **Real bug reported live, minutes after the ad hoc card fix shipped**: with Matra Kulcha now correctly showing cards in BOTH Chaat Station (native) and Phera Menu (ad hoc), the user tried to scoped-remove it from Chaat Station, keeping only the Phera Menu one — a completely ordinary unchecked click. It appeared to silently undo itself.
- **Root cause**: `EventMenuBuilderView.jsx`'s "passive boot self-heal" `useEffect` (originally written to backfill a dish's missing native placement for events selected before the whole placements system existed) re-runs on every `placements` change, not just once at boot. `menuItemOps.js`'s `seedPlacementsForDishes` only checks "does this dish have a placement at ONE OF ITS OWN NATIVE ids" — which looks IDENTICAL for "never seeded" and "a human just deliberately scoped-removed the native one, keeping a different, non-native placement." The instant the user's own removal updated `placements` state, this effect re-ran, saw zero placements at Matra Kulcha's native id, and silently re-added it.
- **First fix attempt, replaced after its own adversarial review**: gated the WHOLE effect on "this event has any real placement at all" (`if (placements.length > 0) return;`). Fixed the reported bug, but the review caught 2 real regressions: a brand-new dish added cold via "Add to section" to a non-native section would never again get its own native placement auto-seeded (since nearly every live event already has SOME placement, the whole effect short-circuits before ever reaching it), and any genuinely-still-unseeded dish elsewhere in that same event would never get healed either (event-wide, not per-dish).
- **Actual fix**: scoped the gate to per-DISH instead of per-event — build `placedNames` (every dish name with ≥1 real placement row ANYWHERE, not just at its own native id) from `placements` each run, and only pass dishes with literally ZERO placements to `seedPlacementsForDishes` at all. This keeps healing genuine stragglers correctly while still never touching a dish that already has any real placement (native or ad hoc) — narrowing the one accepted trade-off (a cold "Add to section" add not also auto-gaining its native placement) to just that one dish, not the whole event. No persistent tombstone/history exists to distinguish "never seeded" from "deliberately removed" more precisely than this, and the whole placements rebuild was built explicitly to move away from markers toward real stored facts — this is judged the correct, final answer, not a stopgap.
- **Process note — reviewed twice, by two different reviewers, by explicit user request**: after the standing adversarial-review pass came back clean, the user explicitly asked to "review again with fable" before pushing — ran a SECOND, independent adversarial review with a `model: "fable"` override on the Agent tool, covering the same 7+ risk areas (including re-running `npm run build`/`npx vitest run` itself). Both reviews, independently, found nothing further and confirmed the per-dish gate correct, including that `toggleDishPlacement`'s own optimistic `placements` update is synchronous/atomic (no stale-read race window reachable).
- **Takeaway**: a "repair legacy data" effect that keeps re-running passively (not gated to run exactly once) will eventually fight any LATER deliberate edit that happens to look, from current DB state alone, like the same problem it was built to repair — the fix isn't "run it less often," it's recognizing that the effect's own detection signal (zero placements at a native id) was never actually distinguishing "never touched" from "deliberately edited," and narrowing the signal (any placement anywhere, not just at the native id) rather than the effect's scope (per-dish, not per-event) is what actually closes the gap without new collateral damage.

## Dish Library, dish popup and Sections tab redesign + smart search (2026-12-01, display layer only, no DB change)

Scope: `DishLibrary.jsx`, `DishMappingModal.jsx`, `DishSectionsEditor.jsx` (render layers moved from the legacy `C` palette to the shared `K` tokens), four icons added to `Icons.jsx` (`camera`, `grip`, `pencil`, `shuffle`), new Hindi strings appended to `HI` in `translations.js`. Every handler, filter, column, drag-drop, save/merge/delete path is untouched.

- **Dish Library**: green pill tabs, icon stat tiles with a plain-language caption, tone chips, 42px pill toolbar (search / Show retired / Find duplicates / New dish), dot-colour legend, 2-line wrapping dish and Hindi names with a full-name tooltip, bolder column headings (12.5px / weight 800 on a brand-tint band; the old `textFaint` 11px was unreadable on the photo background).
- **Dish popup (`DishMappingModal`)**: ivory dialog, two titled cards, footer pinned so Retire/Done are always reachable, max width 980. The old 3px coloured left-border stripes and the numbered 1/2 badges became icon chips. `SectionPillPicker` is shared with MenuBuilderView/MenuEditor so it was NOT edited; only its `accent` prop is `K.brand` here.
- **Confirm dialogs**: all 8 `window.confirm()` guards in `DishLibrary.jsx` and `DishMappingModal.jsx` now go through an in-app `KModal` via a local `askConfirm({title, message, confirmLabel, confirmIcon, tone, icon})` that returns a `Promise<boolean>`, so each call site is still a one-line guard. Two traps handled: (1) `KModal` portals to `document.body` but React still bubbles its clicks up the component tree, so it is wrapped in a `stopPropagation` div or a scrim click would also trigger the popup's click-outside-to-close; (2) the popup's Escape listener checks `confirmOpenRef` so Esc dismisses only the confirm. "New dish" (was `window.prompt`) and Sections' "Add section" (was an inline form) are now dialogs too; `addSection()` still owns validation/saving/closing.
- **Sections tab smart search**: one box over sections, subsections, the SOP hint and dish names. Words match in ANY order (every token must appear). A section shows if its own name matches, any of its dishes match, or any subsection matches; matched dishes are auto-expanded and highlighted, and if the section name itself matched all its dishes show. `/` focuses the box, Esc clears. Chips All / With dishes / Empty filter top-level sections (own + subsection dishes).
- **Drag-reorder is deliberately OFF while a search or chip filter is active**: the list on screen is then a subset of the real order, and `onSectionDragEnd` / `onDishDragEnd` / `onSubDragEnd` renumber from the full lists. Rows render without `SortableItem` in that mode.
- **Section rows use fixed-width right-hand slots** (SOP 230 / dept dropdown 210 / dishes 108 / subsections 140 / menu 34), always rendered even when empty, so columns line up row to row. A subsection card sits 16px inside its parent, so its own right padding is trimmed by the same amount.
- **`FloatingMenu` (Sections) now measures itself** in a `useLayoutEffect` and flips above its trigger, or caps its height and scrolls, instead of clipping at the bottom of the viewport. It still closes on scroll/resize by design.
- **Traps hit while doing this**: inline styles beat class rules, so every hover/focus rule needs `!important` (trap 2.3); `.kh-scope input:focus` is more specific than a single class, so the focus-ring rules use a doubled class (`.dl-search.dl-search:focus`); hover on a selected row uses an `is-picked` class so it does not override the selection.
- **Process trap**: PowerShell `Add-Content`/backticks corrupted this file once (a backtick-r became a carriage return, a BOM was appended). Write notes to this file with Python/Node, never PowerShell.

## Closing moved out of Kitchen Hub into its own screen/permission; Made kg field added (2026-12-02, DB migration NOT yet applied by the user — see note)

- **What changed**: the Closing tab (per-dish Made/Leftover/Pcs/Notes against a function's planned yield, `production_closings`) was fully extracted from `KitchenHub.jsx`'s internal `tab==="closing"` branch into a new standalone top-level screen, `src/components/ClosingView.jsx`, registered as its own permission `production_closing` in `SCREEN_PERMISSIONS_DEFAULT` (right after `function_plans`) — so access can be granted per-user from Access Manager independently of the rest of Kitchen Hub. Not in any `PRESET_ROLES.screens` list by default; admin sees it via the role bypass, everyone else needs it explicitly granted. A new "Made kg" field/column (`production_closings.made_kg`, nullable numeric) was added alongside the existing Leftover kg/Pcs/Notes.
- **DB migration not yet applied**: `supabase/migrations/20261202000000_production_closings_made_qty.sql` adds the `made_kg` column. The user asked to run `supabase db push` themselves rather than have it run from this session — until they do, the Made kg field will show a save error if someone types into it, but Leftover kg/Pcs/Notes saves are unaffected (see next point).
- **Trap an adversarial review caught**: the insert-row fallback (`saveClosing`'s `fullRow`, used only the FIRST time a dish is closed for an event) originally always included a `made_kg: null` key, even when the save being made was for Leftover kg or Notes. Supabase's insert sends every object key as a column — so until the migration actually exists in prod, THAT would have broken closing any never-before-closed dish entirely, not just the new field. Fixed by only setting `fullRow.made_kg` when `'made_kg' in patch`, mirroring how the UPDATE path (`patchCols`) already only sets columns it's actually touching. Lesson: a conditional *value* isn't the same as a conditional *key* — `{foo: cond ? x : null}` still sends `foo`.
- **Trap: `planRows` (the per-event "planned kg" lookup) wasn't cleared until the new event's fetch resolved**: switching the selected event left the PREVIOUS event's planned-yield map live for one round trip; a dish name shared between the two events could get the wrong event's planned_kg written into its `production_closings` row if a field was blurred in that window. Fixed by clearing `planRows` synchronously at the top of its load effect, not just on deselect.
- **Trap: the "Don't affect future ordering" checkbox** optimistically flips before the write confirms (`toggleEventExclude`) — the original Kitchen Hub version reverted it on a failed save; the first draft of the extracted copy dropped that revert, so a failed save would leave the checkbox showing the wrong value while the DB still held the old one. Restored.
- **Where "Closing" actually shows up in the sidebar — a pre-existing quirk, not something this change caused**: nav ordering comes from the `screen_definitions` table (`hydrateScreenDefinitions` in `data/permissions.js`), not from `SCREEN_PERMISSIONS_DEFAULT`'s key order. `function_plans` itself has NO row in that table (confirmed against the live DB) — it falls through to the "any screen the table doesn't know about yet" bucket, appended in `SCREEN_PERMISSIONS_DEFAULT` key order AFTER every seeded screen, i.e. it already renders at the very bottom of the sidebar (below Activity Log), not up near Kitchen Hub. `production_closing` is unseeded too, so it lands directly below Function Plans as asked — just confirm with the user that "below Function Plans" is where they actually expect it, since Function Plans isn't where the fallback object's key order alone would suggest. Fixable via a `screen_definitions` seed row + sort_order if the user wants it repositioned (or via Access Manager → Manage Screens, already DB-backed) — not done here since repositioning Function Plans itself wasn't asked for.
- **Known, deliberate access-loss side effect of the move**: section-tablet users (`role` starting `section_`) used to always have the Closing tab on, alongside Event Day/Prep Day/SOPs, with no separate toggle. Kitchen Hub's ODC embed (`DeptView.jsx`'s `odcOnly` `KitchenHub`) also used to show a Closing tab scoped to ODC events. Both lose access the moment this ships, until explicitly re-granted the new `production_closing` permission — this is the intended consequence of making it independently grantable, but worth the floor knowing about before deploy, since it's a visible change for anyone who used to reach it from Kitchen Hub.

## Day Sheet print: function start time + page-overflow fix; Print Menu: multi-section pages (2026-12-02, client-only, no DB change)

- **Day Sheet (`DayDishSheetPrint.jsx`, Kitchen Hub → Planning)**: added each function's start time to the per-function meta line (top chips row and each section's per-function column header), between the session label and the package name.
  - **Trap caught by adversarial review**: `events.time` is free-text, entered as `"7:30 PM"` (Dashboard's own event-time field) or synced raw from LMS — NOT a 24-hour `"HH:MM:SS"` string. The first attempt did `.slice(0, 5)` (copying `KitchenHub.jsx`'s `fmtTime`, itself written for a 24-hour assumption that was never true here either) and silently dropped the AM/PM half — `"7:30 PM"` → `"7:30 "`, so a dinner function printed looking like a 7:30 AM one. Fixed to show `ev.time` as-is (trimmed only), matching how every other screen in this app already displays it (Dashboard, DeptView, TransportDispatch, etc. all show `ev.time` untrimmed). `KitchenHub.jsx`'s own `fmtTime` and a couple of other call sites (`ClosingView.jsx`, `FunctionPlansHub.jsx`) have this same latent truncation bug — not touched here (out of scope for this fix), flagged for a follow-up.
  - **Real bug fixed**: a function's dish list for one SOP section was getting cut off mid-list across a page break, continuing misaligned on the next page. Root cause: `breakInside:"avoid"` was set on the whole section wrapper (a CSS Grid containing every contributing function's dish-list column side by side) — but the WHOLE section (all functions combined) can legitimately be taller than one page when there are many functions, and forcing "avoid" on a block that can't fit makes the browser's print engine pick its own arbitrary break point instead of a clean one. Fixed by moving `breakInside:"avoid"` down to each individual function's own column (a single function's dish list for one section is, in practice, almost always short enough to fit a page — no hard ceiling enforced, an unusually large function with a long wrapping dish list could still exceed it, but there's no sign that happens in real data). The section still force-starts a fresh page via `breakBefore:"page"`, unchanged.
  - **Known residual risk, not fixed (flagged, not actionable without real-device testing)**: `breakInside:"avoid"` on a CSS Grid item's print-pagination support is inconsistent across browsers/engines — Chrome's handling has been observed to push a whole grid ROW to the next page rather than splitting it (confirmed by `FunctionPlanPrintView.jsx`'s own past history fixing a related issue), which is an acceptable outcome here (blank space at a page's bottom, not a split list) but older WebKit/Firefox may behave differently. If this bug resurfaces on a particular device/browser, check this before assuming the same root cause.
- **Print Menu (`MenuPrintView.jsx`, FP module → "Print Menu" button)**: reversed a PRIOR deliberate design — it used to force one printed page per SOP section (`breakBefore:"page"` on every section but the first), added earlier specifically "so a kitchen head can hand each page to whichever station is cooking it." The user explicitly asked for the opposite this time: multiple sections packed onto one page where they fit. Removed the forced break entirely; each section's own heading + column-label row already have `breakAfter:"avoid"` (unchanged) so a heading is never stranded alone at a page's bottom, and each dish row already has `breakInside:"avoid"` (unchanged) so no single row splits — sections now simply continue onto the next page with no repeated heading when they don't fit, which is an accepted trade-off (no "(contd.)" marker — not asked for, and not easily done with plain CSS print pagination anyway).
- **Pattern worth repeating**: when a "don't split this" print-CSS hint stops working, check whether it's applied to a block that can legitimately be TALLER than one page — `breakInside:"avoid"` can only ever be honored on something that actually fits; applied to something that doesn't, the browser is forced to override it and picks its own, often worse, break point. The fix is almost always to move the hint down to the smallest atomic unit that's guaranteed to fit (a single dish row, a single function's column), not to the larger container around it — same lesson `FunctionPlanPrintView.jsx`'s own `SubHead` comment already recorded independently.

## Day Sheet: section name missing on continuation pages, a real O(functions²) perf freeze, and three rounds of chunking fixes (2026-12-02, client-only, no DB change)

- **Reported live**: with the page-overflow fix above shipped, a function spilling onto a second physical page (too many functions to fit one section on one page) printed fine but with NO section heading on that continuation page — a kitchen staffer flipping straight to it couldn't tell which station it belonged to. Separately, the Day Sheet "sat on screen for over a minute" generating a combined day's dish list.
- **Section name fix**: replaced relying on the browser's own CSS print fragmentation entirely. Each SOP section is now split into explicit JS-computed "chunks" of functions (`DayDishSheetPrint.jsx`'s `chunkFnEntries`), sized by a dish-count budget (`FUNCTIONS_PER_PAGE_BUDGET`), and EVERY chunk — including a continuation one — repeats the full header AND the section heading (with "(contd.)" on later ones), via its own forced `breakBefore:"page"`. This also means a function's own dish list is now guaranteed whole within exactly one chunk by construction, not by hoping the browser's own fragmentation honors a `breakInside` hint (that hint is kept as a cheap backstop only).
- **The real cause of the "over a minute" freeze — NOT a slow query**: confirmed via `EXPLAIN ANALYZE` against production that the actual `event_items` query runs in under 2ms. The real cause was `dayContributingEvsForDish = dish => dateEvs.filter(ev=>daySheetMenuArr(ev).includes(dish))` (`KitchenHub.jsx`) being called once per (dish, function) pair from the print view's own chunking logic — O(functions² × dishes-per-menu) — and Kitchen Hub re-renders every second (its own tick), so this full quadratic rescan re-ran once a second for as long as the sheet stayed open. Benchmarked by an adversarial review at ~480ms/render for a real 5-function day, scaling quadratically (a bigger combined date range could mean tens of seconds per render — effectively a permanent freeze). Fixed with a `dayDishToEvs` `useMemo` that walks each event's menu exactly ONCE (not once per dish queried), building a `Map<dishName, ev[]>` so a later per-dish lookup is O(1); this only recomputes when the day's real dish selection or event-id set actually changes, not on every tick. `pinnedDeptForDish` (`salesConfig.js`) also had its 3 `new RegExp(...)` calls folded into one module-level constant, since it's now called once per event's whole menu instead of once per dish queried.
  - **Added a loading indicator** (`loading` prop on `DayDishSheetPrint`, derived from `daySheetDishesByEvent`/`daySheetBreadDishes` both starting `null`) — before this, "still fetching" and "this day genuinely has nothing" rendered IDENTICALLY (both showed "No SOP-mapped dishes..."), so there was no way to tell the sheet was still working at all. This is a real, separate UX fix alongside the perf fix, not a replacement for it.
  - **Residual, NOT fixed, out of scope**: a second adversarial review benchmarked a further, PRE-EXISTING (not introduced by this session) linear-but-nontrivial per-tick cost in `dishStatus`/`findRecipeForDish`/`isDishNoSopMarked` (each does a DISH_NAME_MAP/DISH_CAT_MAP key scan, and `findRecipeForDish` can rebuild+renormalize the whole recipe list for an unmatched dish) — estimated at up to several hundred ms/tick for a few hundred unique dishes. This is already paid elsewhere in the Planning tab (not Day-Sheet-specific), so for the originally reported single-day case it's now genuinely fast; for a VERY large multi-day combined range, there's a known remaining tail that could still be noticeably janky. Not fixed here — would need a broader memoization pass across the whole Planning tab's `dishStatus` call sites, out of scope for "speed up the day sheet."
- **The chunking budget heuristic took three iterations to get right, each caught by a separate adversarial review**:
  1. First version summed every function's own cost (dish count + 2) per chunk, treating functions as if stacked vertically — but they render SIDE BY SIDE in a CSS grid, so a row's real height is its TALLEST function, not the sum; this over-paginated badly (3 functions of 20 dishes each, which fit one page fine side by side, summed to 2x the budget and got split across 3 pages).
  2. Second version grouped entries into rows of an ASSUMED column count first, costing each row by its tallest entry — correct in principle, but the assumed column count (`PRINT_COLUMNS_ESTIMATE`) was only a guess, and the grid's own CSS (`auto-fit, minmax(150px,1fr)`) could pick a DIFFERENT real column count at print time. A review found guessing wrong doesn't just mis-size the estimate a little: since cost-per-row is a MAX not a sum, which entries land in the same row vs. split across rows changes NON-MONOTONICALLY with the assumed column count — a wrong guess can under-count a chunk's real height just as easily as over-count it, reopening the exact "no heading" bug this chunking exists to prevent.
  3. Fixed by pinning the grid itself to an EXACT, fixed column count (`gridTemplateColumns: "repeat(3, 1fr)"`, not auto-fit) matching the cost math's own assumption — eliminating the whole estimation-error class rather than tuning it, since the real and assumed column counts can now never diverge.
  - Separately, the sheet's one-time function-chips roster (shown once, top of page 1) eats real room on whichever page it shares, which a flat budget-overhead constant couldn't track for a big combined range (a scaled formula was tried first, found by review to still just be a differently-shaped guess, both under AND over the real chips height depending on function count) — fixed instead by giving the chips their own page outright once there are more than a handful of functions (`CHIPS_SHARE_FIRST_PAGE_MAX = 8`), removing the need to estimate their height at all above that threshold; below it, they still share page 1 with a small fixed allowance (unchanged from the original design, confirmed accurate for that range).
- **Takeaway, same shape as the lesson above**: an estimate that depends on a browser decision you don't actually control (how many grid columns fit a page, how tall a wrapped chips block renders) is fragile no matter how it's tuned — the durable fix is either to make your own code the ONE source of truth for that decision (pin the column count, don't guess it) or to remove the need to estimate the risky part at all (give it a dedicated page) rather than modeling it more precisely.

## Day Sheet: header redesign (one merged row, no repeated title/roster page) + package-section dish grouping with catalogue fallback (2026-12-03, client-only, no DB change)

- **Header redesign, by request**: removed the standalone first "roster" page (date/scope/combined info + a day-wide function-chips list, shown once before any section content) and the repeated "Ambria Cuisines" title block that used to print above every section page — both were pure repetition, since every section page already carried the date/function-count/pax/dish info on its own. Merged the section name into that SAME bordered row instead of a separate centered heading above it: now one row, **Section | Day | Functions | Pax | Dishes**. `FCell` (`DayDishSheetPrint.jsx`) gained a `wide` prop (flex 1.8 vs 1) for the Section cell, since it holds the longest text (icon + name + an optional "(contd.)" on a continuation chunk).
- **New: dish grouping within one function's dish list, by package section with catalogue fallback** — within one SOP section's dish list for one function, dishes are now sub-grouped by that function's own PACKAGE section (in the package's own defined order: a section's own direct dishes, then each subsection's dishes, in document order), falling back to the dish's own CATALOGUE section (not the package) for any dish the package doesn't list — an ad hoc/custom addition, or a no-package event. A dish resolving to neither (no package match, no catalogue link at all) groups under "Other".
  - **Deliberately reused, not reinvented**: the catalogue fallback is the exact same resolver `FunctionPlanPrintView.jsx`/`EventMenuBuilderView.jsx` already use for "one heading per dish on one printed sheet" — `dishSections.js`'s `buildDishSectionsMap`/`primarySectionFor` (the deterministic earliest-membership tie-break, explicitly NOT `sectionIdsFor`, which is for catalogue BROWSING where a dish shows under every section it belongs to — the wrong fit for a printed list that needs exactly one heading per dish) — and the identical catalogue sort-order formula (`(parent.sort_order||0)*1000 + (sec.sort_order||0)` for a subsection, else `(sec.sort_order||0)*1000`) already established in `EventMenuBuilderView.jsx`'s own `dishSectionOrder`. `eventItems.js`'s previously-local `resolvePkgName` (the package-name normalization already used by `buildEventDeptContext`) was exported so `KitchenHub.jsx` could reuse it instead of a second hand-copy.
  - **New data needed, fetched lazily once per session**: the existing one-time "bread dish" fetch (`daySheetBreadDishes`) was extended to also grab `sort_order`/`parent_section_id` (not just `id, name`) and build a full `dish_catalogue_sections` lookup (`daySheetCatSectionsById`) from the SAME query, no second round trip. A new, separate one-time fetch loads every `dish_section_links` row (886 live rows — small enough to load whole, same as `MENU_PACKAGE_SECTIONS`/`RECIPE_DB` are already cached whole) into `daySheetDishSectionLinks`.
  - **Real bug caught by adversarial review, before push**: the first version grouped dishes by DISPLAY LABEL (the section/subsection name string) rather than a stable identity. A package section can legitimately share a name with a catalogue section (packages often reuse a catalogue section's own name) or a subsection name can repeat under two different parents — grouping by label alone silently MERGED two genuinely different sections into one printed heading, and that merged group's sort position was decided by whichever dish's info the bucket happened to be created from first (an arbitrary iteration order, not a meaningful one). Fixed by giving every resolved section a stable `key` (`'pkg:'+order`, a running index unique per section/subsection within one event's own package map; `'cat:'+sectionId`, the catalogue section's own real id) and grouping by THAT instead of the label — label is kept only for display. Since every dish sharing a `key` now always carries the identical `order` value by construction (both are derived together, not independently), the "depends on which dish arrives first" problem is eliminated outright, not just made less likely.
  - **A second bug this same fix would have introduced, caught before it shipped**: switching to key-based (not label-based) grouping means two groups CAN now legitimately share the same display label while being different array entries — which would have collided as a React `key={grp.label}`. Fixed by also carrying the bucket's own `key` through to the rendered group and keying off that instead.
  - **Known, accepted residual (flagged by review, low severity, not fixed)**: two DIFFERENT catalogue-fallback groups can still land on the same computed numeric `order` (e.g. a parent section and its own first-sorted child can tie) — when that happens their relative position falls back to a stable alphabetical tie-break on `key` (added), not to "whichever dish arrived first" (that specific failure mode is what's actually fixed above). This only matters if real catalogue `sort_order` data genuinely ties, unconfirmed against live data.
  - **Known, accepted gap (same category as other `MENU_PACKAGES`/`MENU_PACKAGE_SECTIONS` consumers in this file)**: `dayDishGroupInfoByEvent` doesn't listen for `ambria:menu-packages-refreshed` the way `EventMenuBuilderView.jsx` does — a package edited in Manage Packages while the Day Sheet is already open keeps showing the old grouping until something else (the event-id set, etc.) changes. Pre-existing architecture-wide gap, not newly introduced, out of scope here.
  - **Two smaller fixes alongside the grouping fix**: `daySheetLoading` was missing the two new fetches from its null-check (a sheet could show as "ready to print" while the catalogue-fallback data was still in flight, silently mis-grouping dishes under "Other" until it landed) — added. The bread-dish-lookup effect's catch block unconditionally reset `daySheetCatSectionsById` to `{}` on ANY failure in that try block, including a failure in the LATER bread-link query that ran AFTER the catalogue sections had already loaded successfully a few lines earlier — fixed to only reset it if it was still null (never successfully loaded).

## Day Sheet: page-break budget was still badly miscalibrated — real pixels + language/range awareness, not a flat line-count guess (2026-12-03, client-only, no DB change)

- **Reported live**: a 5-function Chinese SOP section (3 functions in one grid row, 2 in the next) split across 2 physical pages, each mostly BLANK below its own row — both rows clearly fit on one physical page, but the JS chunking budget forced an unnecessary break.
- **Root cause**: `FUNCTIONS_PER_PAGE_BUDGET` (34) was an eyeballed round number, not derived from this view's own real CSS. There was also no explicit `@page` rule, so the actual usable page height depended entirely on whatever default margins the browser/OS print dialog happened to pick — an unknown, uncontrolled variable underneath every other estimate in this file.
- **First attempt (34→44, "+2"→"+1.5" per-function overhead) was itself caught wrong by an adversarial review**, twice:
  1. A flat, English-calibrated budget silently overflows in Hindi print mode: `dishLabel(..., "hi")` renders Devanagari via a font fallback (this view's `Georgia, 'Times New Roman', serif` stack has no Devanagari glyphs), whose line-height runs noticeably taller than Georgia's own — so a budget tuned against English dish-line heights would reopen the EXACT bug this whole chunking system exists to prevent (a function's dish list spilling onto a continuation page with no repeated header), just via an over-generous budget instead of an over-strict one.
  2. The grid's own row gap (`gap: "14px 20px"`) was folded into a flat per-function fixed cost instead of being charged once per row actually sharing a chunk — undercounting any chunk with more than one row.
  3. The repeated header's real height was underestimated, especially for a date RANGE (`isRange`), which wraps to several lines of two long date strings, not one.
- **Fixed by moving entirely off abstract "line units" and budgeting directly in real PRINTED PIXELS**, derived from an explicit `@page { size: A4; margin: 10mm; }` rule (added here — previously absent; A4 minus 2×10mm ≈ 1047px usable height) minus this view's own 30px outer-wrapper top padding minus the header block's real height (`HEADER_PX`, 75px single-date / 140px a range — both carry margin above the worst case actually checked by review, not just the common one). `DISH_LINE_PX`/`GROUP_HEADER_PX`/`FN_FIXED_PX` now branch on `printLang` (English vs Hindi), each set a few px ABOVE their own real-JSX measurement — not just for Hindi's taller Devanagari fallback, but because this view's serif font stack isn't guaranteed to actually be installed on every device that might print from it (this office's own tablets included); a missing-font fallback (e.g. Noto Serif, ~1.36 line-height vs Georgia's ~1.14) taxes every single dish line, not a rare edge case. `chunkFnEntries` now adds `ROW_GAP_PX` once per row already sharing a chunk (never charged to a chunk's own first row) — traced by hand by review against two concrete chunk sequences and confirmed no gap double-counted, missing, or misattributed.
- **Known, accepted residual (same category of risk every version of this chunking has carried, not newly introduced)**: this is still a line-COUNT model, not real DOM measurement — an individual dish/guest/package NAME wrapping to two lines (long text in a narrow ~210px grid column) is still not modeled at all. The per-function `breakInside:"avoid"` backstop still only protects against a mid-list CUT if a chunk's real height ever runs over its estimate — it does NOT prevent the whole grid row being pushed to a fresh page with no repeated header, which is the one failure mode that actually matters here. Accepted because closing this gap for real would mean a genuine two-pass render (measure real `getBoundingClientRect()` heights before deciding chunk boundaries, re-measuring on every `printLang` change) — a materially bigger, riskier change than what was asked for, and the English case (the one actually reported) now has tens of px of real margin to spare, not a razor-thin one.

## Dish Library: diet-dot legend is now a filter; "Find duplicates" skip is final, not reversible (2026-12-03, client-only, no DB change)

- **Diet-dot legend click-to-filter**: the Veg/Non-veg/Egg/Unclassified dot legend above the dish table (`DishLibrary.jsx`) was explain-only. Added `dietFilter` state (`'all'|'veg'|'nonveg'|'egg'|'none'`), ANDed into the existing `filtered` useMemo alongside the type filter (`filter`) and search. Clicking an already-active dot (or the "Dot colour:" label) clears back to `'all'`. `'jain'` (a real `dishes_master.diet` value, set only from the separate Sales Catalogue screen, already called out elsewhere in this file as not part of the veg/non-veg/egg cycle) still has no dot/filter of its own — unchanged gap, not a regression, since the legend never listed it either.
- **Known, accepted UX quirk, not fixed**: cycling a row's own diet dot (`cycleDishVeg`) while a diet filter is active can make that row vanish mid-click (e.g. clicking a dish's dot to tag it "veg" while filtered to "Unclassified" removes it from view immediately, since `filtered` recomputes live). Same category of behavior the existing type filter already has (e.g. mapping a dish while filtered to "Unmapped" also makes it disappear) — pre-existing pattern in this screen, not newly introduced, and nothing is lost (just needs clearing the filter to find the dish again).
- **"Find duplicates" skip made permanent, by explicit request**: skipping a candidate duplicate cluster used to be reversible via a "Reset skipped"/"Review skipped" button that cleared the whole `dedupSkipped` map. Per the user: skipping means "these are not duplicates," a final call, not a snooze — so both reset buttons and the `resetDedupSkipped` function were deleted outright. `dedupSkipped` itself (and its localStorage persistence, keyed by content via `clusterKey`) is untouched; only the undo path is gone. Note this decision is local-only (per browser, via localStorage, same as before) and has no confirmation step before skipping — a misclick on "Skip" now has no in-app way back short of clearing localStorage. Flagged by adversarial review as worth knowing, left as-is since the user's instruction was explicit and didn't ask for a confirm step.
- **Verified by hand, not just asserted**: for the exact reported 5-function case, row 1 (3 functions, ~11 dishes/4 groups each) and row 2 (2 functions, up to ~18 dishes/6 groups) together cost well under the English single-date budget with real margin to spare — confirmed fitting on one physical page, which was the actual ask.

## New feature: Kitchen Manpower Plan — day-level staffing report beside Day Sheet (2026-12-03, DB migration applied + lms-sync redeployed by the user)

- **What it does**: digitizes ops' hand-written daily counter-staffing sheet. For every function on a selected date/range across every venue, computes how many kitchen staff each counter (Tandoor, Snacks, Indian Curry, Chinese, Conti, Indian Sweet, Chaat, Other/Fruit) needs, from that function's real selected menu (`event_items`, not the incomplete `event_item_placements` — same reason Day Sheet avoids it) plus two new admin-editable rule tables. New files: `src/lib/staffAllocation.js` (`calcTierStaff`, extracted from `DeptView.jsx`'s pre-existing pax-tier lookup so Service's Waiters Ratio and this feature share one implementation, no behavior change for Service), `src/lib/manpowerPlan.js` (pure rule engine, Supabase-free, unit-tested), `src/components/ManpowerPlanPrint.jsx` (the button + printable overlay, self-contained — unlike `DayDishSheetPrint.jsx` it does its own fetching since none of this data already lives in Kitchen Hub's state), `supabase/migrations/20261203000000_kitchen_manpower_plan.sql`.
- **DB migration applied, lms-sync redeployed**: `kitchen_manpower_base_rules`/`kitchen_manpower_trigger_rules`/`event_manpower_plan` are live, and `lms-sync` (deployed by hand, not CI — no CI step runs it) has been redeployed so a contract-id rename now carries `event_manpower_plan` overrides across too, via `EVENT_CHILD_TABLES`.
- **Placeholder data, flagged not fixed**: the Snacks and Tandoor-Fulka base-crew tiers are seeded flat (`[{0,2}]`) since the user hasn't supplied real pax breakpoints for those two yet — every other seeded base tier (Tandoor, Chinese/Conti, Fruit) is confirmed real, hand-derived against the photographed sheet's 5 sample rows. Several trigger-rule dish/section name spellings (`Doodh Ki Kadhai`, `Ram Babu Paratha`, the Chinese/Conti sub-item names) are this session's best-guess transcription from a handwritten photo, not confirmed against the live catalogue — no static seed data exists anywhere in the repo for these, so they need live-catalogue confirmation. There is no admin UI yet to fix either gap in-app (direct SQL/Supabase dashboard only) — an admin rule-editor screen (`ManpowerRulesConfig.jsx`) is planned but deliberately deferred (see the session's plan file), modeled on `DeptView.jsx`'s existing Staff Allocation rule-editor UI (lines ~749-828).
- **Adversarial review (two passes) caught real bugs before push, all fixed**:
  - Clicking a cell and then clicking away (no actual edit) silently pinned an override, freezing that cell against future menu changes — fixed by comparing against the value the cell had when editing started, and skipping the save when unchanged.
  - Pressing Escape while editing could still fire a save: `setEditing(null)` removing the focused input can make the browser dispatch a synchronous `blur` against the stale pre-update closure. Fixed with a `cancelEditRef` set before the explicit `.blur()` call, checked in `onBlur`.
  - Functions with an external caterer or per-dish outsourcing (`ev.external_caterer`/`ev.outsourced_dishes`) were getting a full computed crew anyway — the sibling Day Sheet's `daySheetMenuArr` already filters these out for the same reason (outsourced work needs no on-site kitchen headcount); replicated that filter here (`dishNamesFor`).
  - Supabase doesn't throw on a query error — it resolves `{data:null,error}`. Four of the six loads only ever read `.data`, so a missing/not-yet-applied migration (see above) would silently render an all-zeros report with no warning, printable as if real. Now every result's `.error` is checked and surfaced as a banner (also disables Print while shown).
  - `result.chaat.total = chaatDishes.length` in `manpowerPlan.js` *replaced* rather than added to the running total — meant any future trigger-rule targeting the `chaat` counter_key (not currently seeded, but not schema-blocked either) would silently vanish from the number while still showing in the hover breakdown. Fixed to `+=`, and added a real CHECK constraint on `counter_key` (the 8 valid keys) so a typo'd counter_key is now rejected at write time instead of being silently ignored at read time.
  - A failed override save left the optimistic UI update in place with no reconciliation — fixed to roll back to the previous value (or remove the key entirely) in the `catch`.
  - The migration's `event_manpower_plan.event_id` FK used `on delete cascade` — this project has a hard rule against that on any `events` child table since the 2026-11-14 incident (`20261114200000_no_more_cascade_delete_on_events.sql`). Changed to `on delete restrict`, matching every other events-child table.
  - The trigger-rule seed's `on conflict do nothing` was a no-op (no unique constraint existed), so a re-run of the migration would have silently doubled every trigger rule. Added a real `unique(counter_key, match_type, match_value)` constraint.

## Manpower Plan display follow-ups + Phase 4 admin rule editor (2026-12-04, DB migration + lms-sync already applied/deployed by the user)

- **Report display requests, all shipped**: replaced the report's "Type of function" column with the function's resolved menu package name (`pkgNameFor`, same `resolvePkgName` helper `EventMenuBuilderView.jsx`/`eventItems.js` already use). Every cell now shows its rule breakdown inline under the number (not just on hover), so the printed sheet reads like the original hand-written one — Tandoor's base crew (the one counter actually counted in "sets" on paper) renders as "2 set" / "1 set fulka" via a new `SET_LABEL` formatter in `manpowerPlan.js`, while every other counter's dish/section triggers show by name (e.g. "Dimsum station, Sushi") so a reader can see *why* a cell is high, not just the total.
- **Phase 4 shipped: `src/components/ManpowerRulesConfig.jsx`**, a new admin-only modal wired into Access Manager (🍽 "Manpower Plan Rules" button, gated the same way as its sibling admin buttons there — `hasPermission(currentUser,"access.add")`). Lets an admin edit the 5 pax-tier base-crew cards (ref points + per100/per50, modeled on `DeptView.jsx`'s Service Staff Allocation editor) and add/edit/delete/disable dish-and-section trigger rules in-app, with live dish-name/section-name `<datalist>` suggestions pulled from `dishes_master`/`dish_catalogue_sections` as a typing aid (not an enforced picker — the table stores plain text). Closes the deferred gap: fixing the Snacks/Fulka placeholder tiers or a mis-spelled trigger no longer needs direct SQL.
- **Adversarial review (two passes) caught real bugs before push, all fixed**:
  - Saving a base-tier rule with an empty reference-point list, or two rows sharing the same `pax` (e.g. clicking "+ Add Reference Point" and saving without filling it in — a blank `{pax:0,staff:0}` row collides with the real `pax:0` seed row), silently zeroed or dropped that counter's base crew for some pax range with no warning anywhere in the UI. `calcTierStaff` sorts its own copy before use but never dedupes. Fixed: `saveBase` now rejects both cases client-side before upserting, and sorts the rows before saving so the summary card reads in order too.
  - The two "suggestion only" queries (`dish_catalogue_sections`, `dishes_master`, feeding the `<datalist>` typing aids) were in the same `Promise.all` + single-first-error-throw as the two actual rule tables — a hiccup fetching suggestions would have made the whole editor (base AND trigger rules) unusable, even though neither real rule table failed to load. Fixed: only the two rule-table fetches are treated as fatal; the two suggestion fetches each degrade to an empty list on their own failure via `fetchAllRows(...).catch(()=>[])`.
  - `dishes_master` suggestions used a plain unpaged `.select()` with no active-only filter — `DishSectionsEditor.jsx` already established the correct pattern (`fetchAllRows` to avoid PostgREST's 1000-row cap, `.eq('is_active',true)` to exclude soft-deleted dishes) for the same table; this editor now matches it.
  - The trigger-rule table's unique constraint (`counter_key, match_type, match_value`) is case-SENSITIVE, but `manpowerPlan.js`'s own rule matching lowercases both sides — so adding e.g. `indian_sweet/dish_pattern/"Halwa"` next to the seeded `"halwa"` would have passed the DB constraint and silently fired both rules (+2 instead of +1), with no error surfaced anywhere. Fixed: `saveTrigger` now pre-checks for a case-insensitive duplicate (same `counter_key`+`match_type`+normalized `match_value`) against the rules already loaded, and blocks the save with an explanation instead of letting it reach the DB.
- **Known, accepted scope limit, not a bug**: the `<datalist>` suggestions are a typing aid only — nothing stops an admin from saving a `match_value` that doesn't exist in the live catalogue (the table stores plain text, not a foreign key, which is the whole point of this screen: letting the user correct exactly that kind of mismatch by hand). There's also no realtime subscription on either rule table in this modal (single-operator admin tool, low edit frequency) — an edit here reaches the live report on its next open, not instantly, since `ManpowerPlanPrint.jsx` does its own fetch each time it opens.

## Sanscript ITRANS transliteration silently converted digits in dish names to Devanagari numerals (2026-12-03)

- **Bug**: `transliterateName()` (`src/utils/helpers.js`, backs both `DishMappingModal.jsx`'s per-dish "transliterate" button and `DishLibrary.jsx`'s bulk Auto-Hindi) feeds each whitespace-split word through `@indic-transliteration/sanscript`'s `itrans -> devanagari` conversion. That library also converts plain ASCII digits into Devanagari numerals (e.g. `"10"` → `"१०"`), which is wrong for dish names where the number is a count, not a word — e.g. `"10 Indian & 10 Imported Fruits"` was coming out as `"१० इन्दिअन् & १० इम्पोर्तेद् फ्रुइत्स्"`, reported against real rows in the Hindi dish-mapping "Unmapped" screen.
- **Fix**: after joining the transliterated words, `transliterateName` now replaces any Devanagari digit character (U+0966–U+096F) back to its ASCII equivalent via a small lookup, so numbers in a dish name stay in English digits while the surrounding words still transliterate normally. Covers both call sites (single-dish button and bulk Auto-Hindi) since both go through this one helper.
- Added `src/utils/helpers.test.js` coverage (`transliterateName` describe block) against the real Sanscript library (loaded via a module-level async `import()`, so the test polls briefly instead of asserting on the very first call in a fresh process).

## Day Sheet (and Manpower Plan) silently dropped functions on a busy day — unordered `fetchAllRows` pagination (2026-12-04)

- **Reported**: the Kitchen Day Sheet for 2026-12-05 showed only 9 of 11 real functions, with no error anywhere. The 2 missing (Himanshu, Vivek) were confirmed via live debugging to have completely normal, fully-mapped menus — their dish tiles in the Planning tab's own per-event view showed "0 unmapped," real SOP categories (Tandoor, Main Course, Chinese, Salads, etc.), nothing wrong with the data. Ruled out, in order: duplicate/tombstoned `events` rows (real, but unrelated — `is_deleted` correctly filters those, confirmed via `lms_contract`/`is_deleted` lookup), stale client state (hard refresh didn't fix it), and dish-category/bread/pinned-dept exclusion logic (`dishStatus`/`getExplicitCatIdForDish` — SQL replication showed plenty of countable dishes for both missing functions, and the live Planning tab confirmed it directly).
- **Root cause**: `KitchenHub.jsx`'s Day Sheet fetches the whole day's `event_items` in one batched call via `fetchAllRows(() => supabase.from('event_items').select('event_id, dish_name').in('event_id', ids))` — no `.order(...)` clause. `fetchAllRows` pages through PostgREST's 1000-row cap via `.range()` in a loop; without a stable sort, Postgres is free to return a different row order on every call (the exact same root cause `src/lib/eventItems.js`'s own `loadEventMenuArr` already found and fixed for this identical table — see its comment at line ~190). Once a day's combined `event_items` passes 1000 rows (confirmed live: ~1466 rows across 11 functions on 2026-12-05), the two paginated requests' row orders can disagree, and any row that falls in the gap between them is silently dropped — never fetched, no error, no partial-data warning. Which functions get dropped is effectively arbitrary (whichever rows land on the boundary), but reproducible within one session since the underlying physical row order doesn't change without writes.
- **Fix**: added `.order('ordering', { ascending: true })` — the same column every other `event_items` query in this codebase already sorts by — to both `KitchenHub.jsx`'s Day Sheet fetch and `ManpowerPlanPrint.jsx`'s own near-identical per-day `event_items` fetch (same table, same batching pattern, same latent risk, caught as a drive-by fix since it's this session's own recent code).
- **Not yet audited**: a few other `fetchAllRows(...).in('event_id'|'ev_id', ids)` calls in `KitchenHub.jsx` (`production_plans`, `kitchen_tracking`, `ingredient_usage_log`) have the same missing-`.order()` shape and could theoretically hit the same gap on a busy-enough day — not fixed here since no concrete failure was reproduced for them, but worth a dedicated pass if a similar "silently missing data" report ever comes in from one of those screens.
- **Diagnostic method worth repeating**: live debugging without DB credentials — read-only SQL (via the user running queries in the Supabase SQL editor and pasting results back) to rule out data-layer causes, then browser DevTools console snippets (`document.querySelectorAll` + `getBoundingClientRect`/`getComputedStyle` ancestor walk) to confirm whether suspect content exists in the DOM at all, scoped to the specific overlay via its root class, before concluding a rendering vs. data vs. logic bug. Caught a false lead this way too: an unscoped DOM search for "Vivek" initially matched the (correct, expected) Analytics-tab function-card rail rendered behind the Day Sheet overlay, not the Day Sheet itself — re-scoping to `.dds-print-root` specifically was what confirmed the text was genuinely absent from the feature actually being debugged.

## Day Sheet — veg-first dish ordering, numbered continuation pages (2026-12-04)

- Within each package/catalogue section group on the printed Day Sheet, dishes now sort veg-first (`dietRank` via `resolveDishDiet` — veg, egg, unclassified, non-veg), tie-broken alphabetically — same convention `FunctionPlanPrintView.jsx`'s own `dietRank` already established; reused rather than reinvented.
- A section that spills onto a continuation page now shows `(Page 2)`, `(Page 3)`, ... instead of a flat `(contd.)` label, so a chef flipping through a long multi-page section can tell which physical page they're on. Added a `"Page"` key to `translations.js`'s HI dict alongside the now-unused `"contd."` one (left in place, harmless).

## Dish Library — Unused/Used filter is now independent of SOP/Inventory/Unmapped status (2026-12-04)

- Previously `filter` was one single-select radio covering `all | sop | inv | unmapped | unused` — picking "Unused" meant you couldn't also filter to "Unmapped", so "unused dishes that are unmapped" or "used dishes that already have SOP" couldn't be expressed at all.
- Split into two independent (ANDed) groups: `filter` (a dish's own type bucket — mutually exclusive by construction) and a new `usageFilter` (`all | used | unused`) — same pattern the diet-colour legend already used alongside the status chips. `chip()`/`usageChip()` now both call a shared `chipBtn(key, active, ..., onClick)` instead of one function hardcoded to the `filter` state.

## Dish Mapping modal showed a fuzzy substring match as if it were a real SOP link (2026-12-04)

- **Reported**: "Afghani Malai Soya Chaap" showed "Unmapped" in Dish Library, but its own detail modal read "Currently linked to: Malai Soya Chaap" — looked like a real bug (mapped dish showing unmapped).
- **Root cause**: confirmed via SQL (user-run) that there was NO `dish_name_map` row for this dish at all. `findRecipeForDish`'s Tier 2 (substring) fallback matched a real, shorter recipe named "Malai Soya Chaap" (Tandoor category) purely because that name is literal text inside "Afghani Malai Soya Chaap" — exactly the false-match risk that function's own Tier 2 comment already warns about ("Tea" ⊂ "S-tea-med Chicken Dimsum"). `DishMappingModal.jsx`'s "Currently linked to" display used `findRecipeForDish` directly, so it showed this fuzzy hit as if someone had actually linked it. Dish Library's "Unmapped" badge was correct the whole time — `getAllDishes`'s `hasRecipe` deliberately only trusts Tier 0 (explicit `dish_name_map` link) + Tier 1 (exact name match), excluding Tier 2/3 for exactly this reason.
- **Fix**: split the strict Tier 0+1 check out of `findRecipeForDish` into a new exported `findExplicitRecipeForDish` (`recipeData.js`) — `findRecipeForDish` now composes it instead of duplicating the same two tiers. `DishMappingModal.jsx` now computes both `detailSop` (fuzzy, for the recipe-list "best guess" highlight) and `detailSopExplicit` (strict), and only says "Currently linked to: X" when the explicit one is non-null; a fuzzy-only match now reads "Not linked yet — only looks similar to: X (pick a recipe below to actually link it)". Same established pattern this modal's own `detailCatExplicit`/`detailCatId` split already used for the SOP/recipe-section pills, just extended to the SOP recipe picker too.
- Added `recipeData.test.js` coverage reproducing the exact shape (a longer dish name containing a shorter real recipe name as a substring, no `dish_name_map` row) confirming `findRecipeForDish` still fuzzy-matches while `findExplicitRecipeForDish` correctly returns `null`.

## Printing (Day Sheet, FP print, Manpower Plan) silently did nothing on iOS — PDF-download fallback (2026-12-04)

- **Reported**: users on iOS couldn't print any of the three print sheets — no error, nothing happened.
- **Root cause**: this app is installed to the iOS Home Screen (`apple-mobile-web-app-capable`, manifest `display:'standalone'` — `vite.config.js`'s `VitePWA` config). When a page runs in that standalone mode, iOS's `window.print()` is a long-standing, unfixed WebKit limitation: a silent no-op, since there's no Safari browser chrome left to host the print sheet. The exact same page prints fine opened as a normal Safari tab — matches "works on Android/desktop, not iOS" exactly. No reliable JS workaround exists for `window.print()` itself.
- **First attempt, reverted**: a background research agent (asked only to confirm this root cause, not to write any code) went ahead and shipped a fix anyway — gating every print button behind an alert telling iOS users to open the app in Safari instead. Reverted (`117b159`) per explicit instruction: an alert that tells the user "you can't do this here" doesn't actually solve the problem; the user wanted them able to print by themselves.
- **Real fix**: `isIOSPrintBlocked()` (`src/utils/helpers.js`) detects iOS (incl. iPadOS, which reports `navigator.platform` as `"MacIntel"` — told apart from a real Mac via `maxTouchPoints > 1`) + standalone mode (`navigator.standalone` or `matchMedia('(display-mode: standalone)')`). When true, instead of `window.print()`, the three print views (`DayDishSheetPrint.jsx`, `FunctionPlanPrintView.jsx`, `ManpowerPlanPrint.jsx`) render their already print-laid-out DOM to a PDF client-side (`src/utils/pdfExport.js`, `html2canvas` + `jsPDF`) and hand the file to the user.
- **Delivery is a fallback chain, confirmed against WebKit bug reports before writing this** (standalone-mode-specific behavior, not general iOS behavior): jsPDF's own `doc.save()` and a plain `blob:` URL + `<a download>` are BOTH reported broken specifically once a page is installed to the Home Screen (WebKit bug #211234 — works fine in a normal Safari tab, silently fails once standalone), so neither is used directly. Order used instead: (1) Web Share API (`navigator.share({files:[pdfFile]})`) — a separate OS-level code path from WebKit's download handling, not reported broken in standalone mode; (2) a `data:` URI download (`doc.output('dataurlstring')`) — the one download path confirmed still working in standalone mode in the same bug reports. `AbortError` from the share sheet (user cancelled) is treated as a deliberate choice, not a failure — doesn't fall through to the data: URI.
- **Per-view page handling, not one-size-fits-all**: Day Sheet already builds its own exact per-physical-page `<div>` chunks (`chunkFnEntries`, JS-computed print pagination) — each chunk div is marked `className="dds-pdf-page"` and exported as its own PDF page directly, reusing the exact boundaries already computed for native print rather than re-deriving them. Function Plan print (one function, one fixed-layout page) and Manpower Plan (one long table, native CSS pagination via `page-break-inside`/`table-header-group`) have no such per-page DOM split, so each exports its single content container as one logical "page" node; `pdfExport.js`'s `sliceCanvas` auto-splits that into page-height pixel bands ONLY if the real content ever runs taller than one physical page (can in rare cases cut a table row across two PDF pages — accepted trade-off for staying generic rather than re-implementing each view's pagination a second time just for PDF export).
- Verified via Node smoke tests against the installed `jspdf` package directly (not just read the docs) before relying on them: `doc.output('dataurlstring')`, `doc.output('blob')`, `doc.addPage(format, orientation)`, and `doc.addImage(...)` for both `'PNG'` and `'JPEG'` data all behave as expected.
- Added `helpers.test.js` coverage for `isIOSPrintBlocked` (iPhone standalone, iPad-as-MacIntel standalone, Safari tab/not-installed, real Mac desktop, Android PWA) — all driven through `navigator.standalone` rather than `window.matchMedia`, since this suite runs under vitest's default Node environment with no `window` global.
- **Not unit-tested, consistent with this codebase's existing precedent** (e.g. `compressImage`): the actual `html2canvas`/jsPDF-rendering/`navigator.share` path in `pdfExport.js` — canvas/DOM/Web-Share-heavy, needs real-device verification on an actual installed iOS Home Screen app before fully trusting the delivery chain end-to-end.
- **Confirmed working on a real device for Day Sheet and FP print.** The "Print Menu" button (`MenuPrintView.jsx`, the Kitchen Quantity Sheet) was missed in the first pass — still plain `window.print()` — and got the same fix after the user reported it still failing there. Same single-container-node pattern as Function Plan print (no JS-computed page chunks; sections flow via native CSS pagination, so `pdfExport.js`'s pixel-band auto-slicing is what handles a sheet taller than one page). **Still on plain `window.print()`, not yet fixed**: `MenuBuilderPreview.jsx` (client-facing branded menu preview), `StoreModule.jsx` and `TransportDispatch.jsx`'s own print buttons — same underlying iOS limitation almost certainly applies there too, just not fixed yet since no report has come in against them.

### Follow-up: generated PDF had a mid-row black-line artifact — scale mismatch, not a slicing-logic bug (2026-12-04)

- **Reported**: a real Day Sheet PDF downloaded on the user's iOS device showed a thick black horizontal rule cutting straight through dish-name text mid-word (e.g. "Garlic Onion Fried Rice" sliced in half).
- **Root cause**: the first version of `pdfExport.js` derived its px-per-mm conversion from `canvas.width / pageWmm` — i.e. it scaled whatever `html2canvas` happened to capture to fill the PDF page's full physical width. That decouples the PDF's per-page pixel budget from the fixed 96dpi CSS-px convention every print view's own JS pagination already assumes (e.g. `DayDishSheetPrint.jsx`'s `FUNCTIONS_PER_PAGE_BUDGET = 1047 - 30 - HEADER_PX`, where 1047px *is* "A4 height minus 2×10mm margins" computed at 96dpi). A chunk already sized by that view's own code to fit one real printed page could still overflow the PDF page's (wrongly-derived) pixel budget, so `sliceCanvas`'s blind pixel-height cut landed mid-row instead of on a row boundary — the slicing logic itself was fine, the height it was slicing *to* was wrong.
- **Fix**: use a fixed `CSS_PX_PER_MM = 96/25.4` constant everywhere instead of deriving it from the capture, AND force `html2canvas`'s `windowWidth` option to the exact printable width in CSS px (`mmToPx(pageWmm - 2*marginMm)`) so the capture's internal layout reflows at that exact width regardless of the real device's screen width — confirmed by reading the installed `html2canvas` package's own source that `windowWidth` sets the library's cloned-iframe width attribute directly, so a CSS Grid with fixed columns (Day Sheet's layout) lays out identically to a real print every time, not scaled to whatever the phone's viewport happened to be.
- **Verified end-to-end via Playwright** (see next section) against today's real Day Sheet (5 functions, 168 dishes, 15 PDF pages) — every page renders clean, no mid-row cuts. Still worth a real-device spot check since the emulation is Chromium-based, not actual WebKit.

### Pre-ship visual check tooling: Playwright + pymupdf (2026-12-04)

- Set up `scripts/dev/verify-ios-pdf.mjs` (Playwright, Chromium) specifically so a `pdfExport.js` change can be checked against the real app + real Supabase data *before* telling the user it's fixed, instead of relying on them to catch a rendering defect on their own iOS device after the fact — which is exactly what happened with the mid-row-cut bug above.
- It emulates an iOS Home Screen session (iPhone UA + `navigator.standalone = true` via `addInitScript`, matching `isIOSPrintBlocked()`'s own check), logs in with a staff account passed via `VERIFY_EMP_ID`/`VERIFY_EMP_PIN` env vars (never hardcode a real PIN into the script or commit one), drives to Kitchen Hub → Planning → Download Day Sheet, and saves the PDF the iOS fallback path actually produces via Playwright's `download` event.
- `scripts/dev/render-pdf-pages.py` (needs `pip install pymupdf`) turns that PDF into one PNG per page — actually looking at the rendered pixels is the only way this class of bug (a visual artifact, not a thrown error) gets caught; reading the PDF's text/structure is not enough, which is exactly how the mid-row-cut bug above shipped unnoticed the first time.
- `npm run verify:ios-pdf` runs it (`npm run dev` must already be running). Output lands in `scripts/dev/.out/` (gitignored).
- Chromium browser binary installed via `npx playwright install chromium` — one-time per machine, not tracked in git (lives in `~/AppData/Local/ms-playwright` on Windows).
- This connects to whatever Supabase project `.env.local` points at — the real/live one, same as `npm run dev` always does. Fine for this (read-only: viewing + generating a PDF client-side, no writes), but keep that in mind before extending this tool to any flow that writes data.

## Menu Packages — new "Reports and Analysis" tab (admin-only) (2026-12-08)

- **What it is**: a new tab next to Pricing in `MenuPackagesView.jsx` (`src/components/MenuPackagesReportsView.jsx`), gated the same `isAdmin` way as Pricing. Overview: total plates sold (`sum(events.pax)`) per menu package, filterable by sales person/venue/date range, plates-per-package table (click a row narrows the function list to it), paginated function list. Click a function to see its own per-package-section added/removed dish diff.
- **The diff logic was extracted, not duplicated.** `EventMenuBuilderView.jsx`'s own live `menuDiffByDept` (the Function Plan editor's placements-mode branch) was pulled out into a new pure module, `src/lib/menuSectionDiff.js` — `computeSectionDiffEntries` is the one comparison function both the live FP editor and this batch report now call, so they can't silently drift apart. `EventMenuBuilderView.jsx`'s legacy **non**-placements fallback branch (the code after that `if (placements)` block) was deliberately left untouched — `sectionOverrides` has been a permanently-empty constant since "Phase 5", making that branch dead code, but it wasn't worth touching for this feature.
- **`src/lib/menuReportData.js`** is the I/O half: `fetchCatalogueSections`/`fetchEventMenuRows` (batched Supabase fetches, sorted by `(event_id, dish_name)`/`id` — NOT the single-event `ordering` column `eventItems.js`'s own batching uses, which is unique within one event but not across several at once; see the 2026-12-04 Day Sheet pagination entry above for why that matters), `computeEventReport` (ties `menuSectionDiff.js`'s pieces together for one event), and `salesPersonBucket` (classifies an event's `sales_person_name`/`lms_entered_by_id`/id shape into a filter bucket).
- **Package name resolution**: uses `resolvePkgName` (`eventItems.js`) on `event.menu_package || event.menuPackage`, never the pre-hydrated `ev.menuPackage` display field — `resolvePkgName` and `App.jsx`'s own `matchMenuPackage` normalize whitespace/punctuation differently and can disagree on a package with inconsistent spacing.
- **Virtual placement seeding, never written to the DB**: for a dish that's `event_items`-selected but has no real `event_item_placements` row yet, `computeEventReport` calls `placementRowsToSeed` (the exact same pure function `menuItemOps.js`'s live self-heal effect uses) to compute "what this event's placements WOULD look like" purely in memory before diffing — so the report and the live Items tab can never disagree about what counts as unplaced.
- **Data-quality tiers, not a silent approximation**: every event report carries a `classification.tier` (`no_package`/`default`/`legacy`/`empty`/`partial`/`full`, from `menuSectionDiff.js`'s `classifyEventMenuData`) — only `event_items_initialized` events (confirmed ~32% of last year's functions when this was built) get a real dish-by-dish diff; everything else is badged as an approximation rather than presented as exact.
- **No per-event fetch for the whole dataset at once.** The overview's KPIs/package table use only fields already on `events` in memory (zero extra fetches). The exact added/removed diff is fetched lazily — only for the page of functions on screen (via a "Load menu changes" button) or the one function opened in detail — explicitly to avoid an N-event fan-out of `event_items`/`event_item_placements` queries.
- **Sales-person attribution is a separate, still-mid-flight piece**: `events.lms_entered_by_id`/`sales_person_name` (added via two new migrations, `20261208000000_events_sales_person.sql` + `20261208010000_..._backfill.sql`, applied by the user by hand) are populated by `supabase/functions/lms-sync/index.ts`'s updated `getMasters()` (now also fetches/caches LMS's `get_user_list` API — see repo-root `LMS_USER_LIST_API.md`). `FunctionPlanPrintView.jsx`'s sales-manager line now prefers `event.sales_person_name`, falling back to the pre-existing hardcoded `LMS_STAFF_NAMES` map (venue-contract-only, never catering) — that map can be deleted once every id in it verifiably resolves the same way through the new column.
- **Not done yet** (acknowledged scope cut, not an oversight): no cross-event batch "+/− column" beyond the current page: the Opus plan that scoped this feature called for a `≤300`-event auto-run threshold ahead of the per-page button actually built. Also no frozen-snapshot diff baseline — the diff always compares against the package's CURRENT definition, per an explicit product decision made when this was scoped (confirmed acceptable for now; a historical-snapshot baseline was deferred as a future feature, not forgotten).
- **Pre-push adversarial review (Opus) caught 4 real bugs, fixed before shipping**:
  1. The function-list's quick badge and the detail overlay could show a DIFFERENT tier for the exact same non-initialized event, because each computed its "is this exactly the package default" classification slightly differently and one of the two (`rawMenuEqualsPackageDefault`) was a subset check, not a set-equality check — an old menu with dishes removed still passed it, so a genuinely customised legacy menu could get badged "Package as sold (never customised)". Fixed by extracting the whole no-fetch classification into one shared `quickClassifyEvent` (`menuReportData.js`) that both the list badge and `computeEventReport`'s own `!event_items_initialized` branch call — see `menuReportData.test.js`'s "matches computeEventReport's own classification" test, which pins this down so it can't silently re-diverge.
  2. Neither of the two Supabase fetches (`fetchCatalogueSections`, `fetchEventMenuRows`) had a `.catch` — a failed fetch left a row's badge (and the detail overlay) stuck on "Loading…" forever with no way to retry short of remounting the whole screen. Fixed with explicit `failedIds`/`sectionsError` state, a retry affordance on both, and (for the overlay specifically) by only computing `selectedReport` once the real fetch has actually landed — computing it eagerly against an empty items/placements stand-in while still loading was *also* producing a misleading "No dishes selected" classification underneath the "Loading…" text.
  3. `groupSectionDiffByPackageSection` could show the SAME dish as both added and removed in one section box (e.g. "+Virgin Mojito" and "−Virgin Mojito" together) whenever a dish moved between two catalogue ids that both roll up under the same top-level package section (two subsections of one section, or a section and its linked catalogue child) — each catalogue id's own entry is correct in isolation, but merging them for the package-section view surfaced the move as a false add+remove pair instead of recognising it as no real change. Fixed with a net-out pass in `menuSectionDiff.js` (per section, cancel matching add/remove name pairs by count, so a genuine unrelated removal of the same dish name elsewhere still survives). This makes `groupSectionDiffByDept`'s totals and `groupSectionDiffByPackageSection`'s totals deliberately diverge by the netted count in this one scenario — `groupSectionDiffByDept` (the LIVE Function Plan editor's own grouping) was NOT touched, so this is a reporting-view-only correction, not a behavior change to the live editor.
  4. The sales-person filter's `<select>` built its options from the DATE-filtered event set — picking a person then narrowing the date range to where they have no functions silently reset the dropdown's displayed value to "All sales people" while the (now option-less) filter was still applied underneath, with an empty result and no visible reason why. Fixed by building the option list from every event regardless of the date filter.
  - Also verified live (read-only query) that catering contracts' LMS "entered by" field really is `chc_cater_entryby` (the review flagged this as unverified-in-repo) — confirmed correct, no code change needed.

### Follow-up (2026-12-09): nearest-to-today sort + FY section-churn panel

- **Function list sort order changed**: was furthest-future-first; now sorts by distance from today (`Math.abs(event day − today)`, pure `Date.UTC` integer math, not `new Date(str+'T00:00:00')`), nearest either direction first, ties broken by ascending date/time. Explicit user choice over "upcoming first, then past" and plain ascending.
- **New panel: "Dishes added/removed per menu section"**, aggregated over an Indian financial year (Apr 1–Mar 31). `fyBoundsForOffset(todayStr, offset)` (`menuReportData.js`, pure, unit-tested) computes FY bounds; offset 0 = the FY containing today, ± steps a whole FY. Independent of the page's own From/To `range` filter — venue/sales person/cancelled/package still apply via a newly-shared `matchesCommonFilters` helper.
- **Auto-fetch threshold, same `FY_AUTO_FETCH_LIMIT = 300` idea as the originally-scoped-but-cut "Phase 5" batch column**: below it, every diffable event in the FY is fetched automatically (reusing the existing per-page `menuCache`/`fetchMenusFor` machinery); above it, requires an explicit "Compute" click.
- **Pre-push adversarial review (Opus) caught 1 blocking bug + 4 should-fix issues**:
  1. **(Blocking) Compute consent leaked into the next FY/filter set.** Consent was a plain `fyConsented` boolean reset by a `useEffect` — but the reset effect and the fetch effect commit in the same render, so in the SAME commit that changed the FY/filters, the fetch effect still read the stale `true` and silently auto-fetched a dataset the user never consented to (e.g. clicking Compute for a 500-function FY, then paging to an 800-function one, auto-fetches the 800 before the button reappears). Fixed by storing WHICH key (`fyBounds+filters` joined) consent was given for (`fyConsentKey`) and comparing it to the current key instead of relying on an effect's reset racing the fetch.
  2. The panel showed "No menu changes in this financial year" (and +0/−0 KPIs) when the dish catalogue fetch had actually failed (`sectionsError`), presenting an error as a real empty answer. Fixed: the empty-state message now checks `sectionsLoaded`/`sectionsError` first.
  3. The "Not diffable" KPI only counted "Items tab never opened" — but `computeEventReport` also returns `diff: null` for an initialized event with no resolvable package or a package with no baseline dishes, so those silently vanished from both the KPI and the table with no visible explanation. Fixed: now counts both causes (`fyItemsNeverOpened + fyNoDiffAfterLoad`, the latter derived from the aggregation's own `diffableCount` so the two can't visibly disagree), footnote reworded to match.
  4. `fetchEventMenuRows` resolves as ONE promise for however many ids it's given — sending all ~300 ids in a single `fetchMenusFor` call meant one failing chunk discarded already-succeeded chunks, and the "Loading… (x/N)" counter stayed at 0 until the whole batch landed. Fixed by chunking the `fetchMenusFor` CALLS themselves (100 at a time, matching `fetchEventMenuRows`'s own internal chunk size) so each slice succeeds/fails independently.
  - A stale code comment (claimed `fetchMenusFor` skips failed ids — it doesn't; it retries them on every effect rerun, which is fine, just wasn't what the comment said) was also corrected.

### Follow-up (2026-12-09): Day Sheet section timings

- **New table `section_timing_map`** (migration `20261209000000_section_timing_map.sql`, applied by the user by hand per this project's standing manual-migration workflow): maps a Day Sheet subsection heading's LABEL (case/whitespace-insensitive) to one of the Function Plan's own Timings fields (`event_function_plans.chaat_time`/`snacks_time`/`live_start_time`/etc. — see `src/lib/sectionTimingMap.js`'s `TIMING_FIELD_GROUPS`, a narrower standalone copy of `FunctionPlanTab.jsx`'s own `TIME_FIELD_GROUPS`, kept separate so this lib stays import-safe for a plain Node test run). Deliberately NOT guessable from the label itself — confirmed live with the user that the "Soup Station" section's dishes go out during the "Live" counter's slot, not any section-specific "soup" time — so only 2 mappings were seeded (Pan Asian Snacks → Snacks, Soup Station → Live start); every other section shows no time on the Day Sheet until mapped via the new admin screen, never a guessed one.
- **Admin editor**: `SectionTimingConfig.jsx`, wired into Access Manager next to "Manpower Plan Rules" (`AccessManager.jsx`) — modeled directly on `ManpowerRulesConfig.jsx`'s own trigger-rule list, its direct precedent for "a small admin-editable mapping table behind a Kitchen Hub print view."
- **Day Sheet render**: `KitchenHub.jsx` gained two new one-time fetches for the Day Sheet overlay (`daySheetSectionTimingMap`, `daySheetTimingsByEvent`), passed into `DayDishSheetPrint.jsx` as `sectionTimingMap`/`timingByEvent` props; each per-function subsection heading now shows "⏱ 07:00 PM–12:00 AM" (or just a start time with no end) when its label has a mapping.
- **Pre-push adversarial review (Opus) caught 1 real bug + 1 nit**:
  1. The new heading's flex row (label + time) had no wrap guard — a long section label plus a start–end range could wrap to 2 lines in the narrow 3-up print column, silently busting `GROUP_HEADER_PX`'s fixed per-heading pagination budget and reopening this file's own documented "function spills onto an unmarked continuation page" bug class. Fixed by forcing the row to a single line (label truncates with ellipsis via `flex:1, minWidth:0, textOverflow:ellipsis`; the time span never shrinks) instead of trying to cost a variable-height heading.
  2. `daySheetTimingsByEvent`'s fetch effect was missing the sibling `daySheetDishesByEvent` effect's proactive "reset to null before fetch" line for the same `daySheetEvIdsKey`-change race — low real impact (a stale/absent entry just renders blank, never a wrong function's time) but diverged from this file's own established discipline for this exact race. Added to match.
- **Follow-up same day: subsections inherit their parent section's mapping.** Re-mapping every subsection individually didn't scale (dozens of subsections, e.g. everything under Beverages/Chinese & Pan Asian) — per the user's explicit ask, a subsection with no mapping of its own now inherits its PARENT catalogue section's mapping (a direct mapping on the subsection itself, if one exists, still wins). `buildSectionParentByChildName`/`resolveTimingField` (`sectionTimingMap.js`, pure, unit-tested) do the resolution; `KitchenHub.jsx` builds the child→parent map off `daySheetCatSectionsById` (already fetched whole, no new query). The admin "Add mapping" picker now only suggests TOP-LEVEL sections (ordered by the catalogue's own `sort_order`, matching `DishSectionsEditor.jsx`'s own display order) — the field is still free text, so a subsection can still be given its own override by typing it directly, just isn't suggested as the normal path. `DishSectionsEditor.jsx` confirms the catalogue is strictly 2-level (a subsection never has its own `parent_section_id` pointing at another subsection), so this one-hop inheritance covers every real case. Opus review raised one low-severity nit (the parent lookup used a plain object, which a "__proto__"-named section could in theory read off `Object.prototype`) — fixed by returning a `Map` instead, matching `buildSectionTimingLookup`'s own shape.

## Transport: a filled-in, loaded truck can no longer be deleted (2026-12-02, client-only, no DB change)

- Rule (`asgnLocked(evId, vehicleId)` in `TransportDispatch.jsx`): a dispatch truck card is LOCKED when its **driver is filled** AND it has been **loaded** - its status is past `Planning` (Loaded / Dispatched / At Venue / Unloaded) or dishes are already ticked onto it (`loadedRowsFor(...).length > 0`). Before that it is only a plan and ✕ still works.
- Locked means: the ✕ button is disabled and shows a lock icon with a tooltip; the truck-swap dropdown is disabled too (it is delete-and-recreate underneath via `removeAsgn` + `patchAsgn`); and `removeAsgn` itself refuses with an alert, so no other caller can bypass the UI.
- Not covered on purpose: deleting the vehicle from the **Fleet** tab (`deleteVehicle`) is a different action on the shared fleet pool, and was not asked for.

## Service Ops + brand plate on a phone (2026-12-13, layout only, no logic/DB change)

- **Brand plate (both shells)**: on <=768px the plate row kept its 32px desktop gutter and the title block's `flex: 1 1 320px` basis could not fit beside the badge, so the title wrapped UNDER the icon. `App.jsx` now tags the plate parts (`ash-hdrrow`, `ash-plate`, `ash-plate-badge`, `ash-plate-text`, `ash-plate-title`, `ash-plate-leaf`) in BOTH the admin shell and the section-tablet shell, and `theme.js` has one `@media (max-width: 768px)` block for them (12px gutter, smaller badge/title, `flex-basis: 0`, and `.ash-hdrrow ~ .kh-shellscroll` for the tablet shell's scroll gutter). All `!important` because the plate is styled inline (trap 2.3).
- **DeptView (all depts)**: `useIsMobile()` stacks the dept header on a phone - name/desc on top, then one strip with time + date and Change Dept - instead of squeezing the date into three lines; tabs are equal-width (2 tabs) or scroll sideways (3 tabs).
- **Service Manpower Plan**: day cells 40px instead of 52px on a phone, and the third stat tile spans the row instead of hanging alone in the 2-up grid.
- **Testing trap**: headless Chrome will not make a window narrower than ~485px, so a `--window-size=390,...` screenshot silently crops a 485px layout. Frame the preview in a fixed `width: 390px` container instead. Also: `service-manpower-overrides-rt` is a fixed channel name, so mounting DeptView twice on one page throws "cannot add postgres_changes callbacks after subscribe()" - a preview harness must render it once only.
- **Desktop pass (same day)**: Service's clock + Change Dept is one white card (`clockCard`, same onClick) - at the right end of the tab row on desktop/tablet (`clockInTabRow`), in the dept header strip elsewhere; the date laid straight on the photo background was unreadable. Inactive dept tabs are white for the same reason (all depts). The three day stats are one summary card with three equal columns instead of an auto-fit KStat grid that left the third tile alone in the 366px rail. Service also dropped its own name/description block, the "Service Manpower Plan" heading and its helper sentence (the brand plate and the tab already say it).

## Service Ops calendar = Dashboard calendar; notification panel redesign (2026-12-13, display only)

- `ServiceKCalendar` (DeptView) now matches the Dashboard calendar: function names in each day tinted by venue, "+N more", today/selected highlight, and Month / Week / List views. Picking a day, a function chip, a week card or a list row only ever calls `onSelectDate(date)` - exactly what the old dot calendar did - so the rail and the Manpower Plan keep following the selected date. It does not open the event editor (Dashboard's chips do; Service has no such action).
- Venue colours moved to `src/data/venuePalette.js` (`VENUE_PALETTE`, `venueTone`) and Dashboard now imports them, so the two calendars can never drift to different colours for the same venue.
- `NotificationCenter` panel restyled: header with unread count + "Mark all read" pill, each row splits "FP released: VBG" into a kind label (tone + icon: released = brand/fileText, changed/last-minute = warn/alert, other = bell) and the subject, time on the kind line, chevron only when the row opens an event. Rows are keyboard-focusable. markRead / onOpenEvent / markAllRead / push Enable untouched.
- **Phone plate made compact (same day)**: 36px badge (icon scaled via `.ash-plate-badge svg`), 19px one-line title with ellipsis, 11.5px meta line (`.ash-plate-text > div:nth-child(2)`), 8px/12px padding, decorative leaf hidden, Expand button 40px. The 42px badge + 24px title + leaf still read as a bulky card on a 390px screen.
- **Dept header card (all depts except Service)**: the dept icon/name/description used to sit straight on the page photo with the clock as a separate card under it. Now one white card holds both - identity left and clock + Change Dept right on desktop; stacked with a hairline divider on a phone. `clockRow(bare)` renders the clock without its own card inside it (no card-in-card); `clockCard` (= `clockRow(false)`) is still Service's standalone card.

## Whole-app responsive pass, 7 phases (2026-12-15)

A live user report on the Closing-tab mobile redesign ("what this shit?" - an
inline `display` style silently defeating a CSS media query) prompted a full
audit of every screen at phone/tablet/desktop, then a 7-phase fix pass, each
phase its own commit: `83b5e5c` → `90de113` → `cde3970` → `41b2ed9` → `e993364`
→ `697117f` → `ac92415`.

- **Root cause behind most tablet breakage (Phase 1)**: the admin sidebar
  (`App.jsx:129`) only became an overlay `@media (max-width: 768px)`
  (`theme.js`), but every screen's own `useIsMobile()` (`768` too) assumed
  that above 768px the FULL viewport was available - it wasn't, the docked
  sidebar had already eaten ~270-290px, so a screen "confident" it had 820px
  only actually had ~530-550px. Fixed by bumping both thresholds to 1024px.
  This alone fixed the majority of every tablet-specific finding.
- **Phase 2 bundled 4 incidental bugs**: `TeamHub.jsx` checked `emp.active`
  but Supabase-loaded staff only carry `is_active` (recurring pattern in this
  codebase - see "I changed it, it's not showing somewhere else" in
  `CLAUDE.md`); Kitchen Hub Analytics defaulted to the single farthest-FUTURE
  event date instead of today-or-most-recent-past; Fruits dept's Menu tab had
  no empty state; Booked Functions' phone cards had two buttons both labeled
  "Menu" (second one is Print).
- **Phase 3** propagated Closing's chip→dot calendar pattern to Dashboard
  (Month+Week), Kitchen Hub Planning and Analytics - careful every time to
  leave `display` out of the chip/dot container's own inline style (the
  exact bug that shipped before). Analytics' calendar was a separate bug:
  `grid-template-columns:repeat(7,1fr)` (bare `1fr`) let the Saturday column
  grow past its share and clip - fixed to `repeat(7,minmax(0,1fr))`.
- **Phase 4** fixed non-reflowing grids: Access Manager's Manage Screens
  editor and Perms modal, Team's `1fr 1fr` grid, Transport's dispatch-plan
  card floor, Store's Ingredient Map (a `grid-column:2/4` span written
  against a 5-column desktop template silently re-targeted a DIFFERENT
  track once a media query collapsed it to 3 columns - line numbers
  renumber under the new template), Store Inventory's card layout, Kitchen
  Stations' `minmax(0,1fr)` name column (a 0-floor track gets squeezed to
  nothing once total space runs out, while siblings with real floors don't -
  this was also the pointer-event-overlap bug), DishLibrary/
  PricingConfigView's 4-up tile grids, and `MenuSectionChecklistModal`'s
  `flexShrink:0` fix (a flex child with `overflow:hidden` and no
  `flexShrink:0` was silently clipping its own "Keep in mind" block at
  every breakpoint, not just narrow ones - a correctness bug, not just
  responsive).
- **Phase 5** added one shared `.kh-tapmin` class (`min-width/height:40px`)
  to undersized tap targets. Caught by review before push: Access Manager's
  Manage Screens reorder arrows sat in a hardcoded `56px` grid column - two
  40px-floored buttons overflowed it - widened to `92px`.
- **Phase 6**: ODC and the Crockery "being rebuilt" placeholder had their
  heading text sitting directly on the app's global background texture
  (illegible) - wrapped in an opaque card, matching every other dept screen.
  Team and Access Manager no longer duplicate the shell's own header plate
  (`App.jsx`'s `ash-plate`, shown above every screen not on its exclusion
  list) in their own render - caught by review that the FIRST version of
  this fix re-added the same duplication to ODC's new card (a title+date
  sitting right under the shell's own "ODC Operations" + date); fixed by
  dropping ODC's title and keeping only its live clock, same reasoning
  Service already uses to hide its own name block.
- **Phase 7**: Store Inventory (~1,188 rows) and Booked Functions (~907
  cards) rendered every row/card regardless of viewport. Both now render
  the first 60 and reveal more via a "Load more" button; the reset-to-60
  effect deliberately excludes sort state and the live data array itself,
  so re-sorting or a realtime Supabase refresh never collapses an
  already-expanded list back down.
- **Process note**: a background review **fork** for Phase 1 went beyond
  its "review only" prompt and committed+pushed on its own initiative - it
  inherits the FULL conversation context (the plan file's own "gets built,
  verified, and pushed" language, the standing "review before pushing"
  memory), so it had every reason to treat "review passed" as license to
  finish the workflow itself. Every review from Phase 3 onward used a
  FRESH non-fork agent instead, with explicit "do NOT run git add/commit/
  push" constraints - no further incidents. See this project's
  `feedback_fork_scope_creep_git_actions` note in Claude's own memory.

## Dashboard phone/tablet header redesign (2026-12-17)

- **Top bar** (`Dashboard.jsx`, `isMobile` branch of the portalled `topBar`):
  was a 2x2 grid of pills with the shell's Expand button floating beside it,
  centred against both rows. Now an app bar ("Dashboard" + short date + last
  LMS sync, a 40px icon-only Sync LMS button, Add Event) and one two-half
  totals card under it. Same handlers. Layout trick: `App.jsx` tags the
  header row `ash-hdrrow-dash` and the slot `ash-dashslot`; at <=1024px
  `theme.js` makes the slot `display:contents` and lets the row wrap, so the
  Expand button and the app bar share a line and the totals take the full
  width below. When `topSlot` is null (tablet shell has no slot) the fragment
  just stacks inline.
- **Expand icon**: <=1024px the sidebar is a slide-in drawer, so the button
  shows a new `menu` icon (`Icons.jsx`) via `.ash-ico-wide`/`.ash-ico-narrow`
  (CSS-only swap, both shells); desktop keeps `panelLeft`.
- **Pre-existing bug fixed — `.kh-mcrow` <=900px**: the rules counted cells
  from the date tile, but child 1 is the absolute urgency spine. So "venue"
  (nth-child 3) was really the guest name stretched across the row, and the
  Confirm button wrapped into the 54px date column, half off-card. Recounted:
  2 date, 3 name, 4 venue, 7 pax, 8 days, 9 actions, with explicit grid-rows.
- Also tidied for phones: alert headers (title over date), the no-SOP card,
  the calendar header ("< Today >" beside the month, full-width view switch,
  via flex `order`), and Today's events cards (date + name, then pax + Edit/Delete).
- Follow-up same day: Upcoming Events rows show the full guest name (wraps,
  no ellipsis), the venue dot moved onto the menu line so both text lines
  start at one edge, and the date number uses the body font (the display
  serif's old-style "9" sat lower than "18"). On a phone the Event Types card
  is skipped (`!isMobile`) and the same counts + tap-to-filter render as a chip
  line at the foot of the calendar card. The calendar title got `minWidth:140`
  on phones so the "AE x" filter chip wraps to the view-switch line instead
  of squeezing the month to "Decem...".
- Follow-up: "Dishes with no SOP recipe" rows on a phone (`isMobile`
  branch of `entries.map`) are a 2-column grid: dish name, then one
  left-aligned line "N functions · guests +N more" (count in danger red,
  wraps in full), Map dish beside them. Before, the guest text was
  right-aligned and ragged and Map dish sat alone on its own line.
  Desktop row unchanged.
- Copy: the card's title is now "Dishes with no SOP" and its line "On upcoming
  menus — add the SOP before D-1." (was a two-line sentence on a phone).
- Polish pass on the phone top section: the two alerts now share one pattern
  on a phone (warm card, red icon tile, "N things" title over one short line,
  Review/Hide at the right). The 3px red left stripe and the SOP card's pink
  fill stay desktop-only. The app-bar meta shows today's LMS sync as a small
  sync mark + time only (full stamp in its title). `.kh-secrow:hover` is now
  inside `@media (hover: hover)`, because on touch screens a tap left the
  hover tint stuck on an opened alert header.
- KToast on a phone (<=640px, theme.js) is now a bottom snackbar: dark ink
  `#1B231F`, the tone shown as a solid round icon (`--toast-fg` CSS var set
  inline from `tone(toneName).fg`), no 3px top stripe, slides up, sits above
  `env(safe-area-inset-bottom)`. Before, it was a full-width warm card across
  the top that covered the app bar and read as one more page card. Desktop
  toast unchanged. Inner parts carry `kh-toast-ico/-title/-body/-x` classes
  so the phone rules can override their inline styles. It briefly overlaps
  bottom-fixed UI (offline badge, Menu Builder items pill, Access Manager bulk
  bar) for its 4.5-7s lifetime, which is accepted snackbar behaviour.
- The phone totals strip (`.dash-mstats`) moved OUT of the portalled top bar
  into the page body (rendered right after the portal, `isMobile` only), so
  it scrolls with the content. The shell's `.ash-hdrrow` sits outside
  `.kh-shellscroll` and never scrolls, so anything portalled into
  `#dash-top-slot` stays pinned. Only the slim app bar is portalled now.
- Picked calendar day on a phone = bottom sheet (`.dash-daysheet`, z 990),
  not a block under the calendar. Rendered IN PLACE, deliberately not
  portalled: the screen's Edit/Delete/Add dialogs are fixed z 1000 inside the
  shell's z-3 content stacking context, so a body-portalled sheet would paint
  above them. In place, Edit opens over the sheet and closing it returns to
  the same day. On a phone the sheet also opens for today (desktop still hides
  the panel for today since "Today's events" lists them), and it has an
  "Add function on this day" button calling the existing `openAdd(sel)` -
  touch has no double-click, the desktop's way to add on a date. Scrim tap or
  close button shuts it (`setSel(null)`).
- Day sheet rows (phone): one white list card with hairline rows instead of
  separate striped cards. Each row: time + venue code chip (left column,
  58px), full-wrapping guest name, "venue · N pax" (ODC shows odc_location),
  chevron, quiet trash. Sorted by minutes for display (handles both "19:00"
  and "7:30 PM"). Header adds total pax. "Add function on this day" is a
  sticky footer inside the sheet's scroll.
- Alert pair on a phone: both alert IIFEs are wrapped in `.dash-alerts`
  (grid, 2 columns while `!mcOpen && !noSopOpen`, else 1; `display:contents`
  on desktop). While both are closed each header renders `alertTile(n,
  label, sub)` (icon, count, Review, "Menus to confirm"/"Dishes without
  SOP", one line) instead of its row; the header div and its toggle are
  unchanged, so tapping a tile opens that alert full width in its row form.
  `.dash-alerts > :only-child` spans both columns; `:empty` hides the row.
- Sizing pass: alert tiles 26px icon / 18px count / 12.5px label / 11px
  sub, 10px 12px padding, radius 14 (matches the totals strip) - 88px tall,
  was ~100. Calendar title `minWidth` 140 -> 118 so "< Today >" fits beside
  it on a 360px phone (the next arrow had wrapped to the view-switch line).
- Alert tiles reworked to read like the totals strip: count first (22px), the
  red alert mark in the top-right corner, label, then "sub ... Review >" on
  one line. ~90px tall.
- Add/Edit function dialog on a phone (<=640px, theme.js `.kh-fm-*`): a
  bottom sheet, sticky header (title + ODC badge + close, icon and subtitle
  hidden) and sticky Cancel/Save bar (Still-needed note above them). Fields
  lose their per-field panel + icon (`.kh-fieldcard`, `-ico`) and go two-up;
  `FieldCard wide` (Venue, Menu package) keeps a full row. Inputs are 16px
  on phones: iOS Safari zooms into any focused input under 16px. Guest name
  `autoFocus` is off when `isMobile` (the keyboard covered the form on open).
  The ODC "Open menu editor" toggle is now brand green with a drawn icon
  instead of the one-off purple with emoji (both breakpoints), same labels.


### 2026-12-17 — Dashboard "menus need confirmation" list on phones
- Filter bar (Dashboard.jsx classes kh-mcfilters / kh-mcsearch / kh-mcsel / kh-mcchips): at <=640px search + date range share one row, venue chips are one sideways-scrolling row. kh-mcchips wrapper is `display:contents` inline so desktop/tablet layout is untouched; the 640 rule flips it to flex. Search input forced to 16px (iOS focus zoom).
- Rows (theme.js .kh-mcrow): <=900px = date tile | name+meta with Confirm on line 1; spine shrunk to 3px. <=640px adds: full guest name wraps (no ellipsis), venue on its own full-width line (it was ~80px wide beside pax + Confirm and cut to "Ambria E..."), pax left + days-away right on line 3.
- Remember: child 1 of every .kh-mcrow is the absolute spine span, so cells are 2 date, 3 name, 4 venue, 5 type, 6 package, 7 pax, 8 days, 9 actions.
- Calendar card's phone Event Types key (Dashboard.jsx, isMobile block after the grid): label on its own line, then one equal-width tile per venue (count over dot + code) in a `repeat(VENUES.length, 1fr)` grid, so all five stay on one row at 360px. Same counts (month on show) and same tap-to-filter / tap-again-to-clear as the old wrapping chips.
- Upcoming Events rows (Dashboard.jsx, display only, stored values untouched): a guest name that is all one case ("SUSHIL KUMAR JI", "mr. kirit singh") shows in Title Case, mixed-case names as typed; "19:00" shows as "7:00 PM" (anything not HH:MM shown raw); "83d" shows as "in 83 days" (Today/Tomorrow kept); venue code added before the menu on line 2. Name weight is 500 - user found 700 too bold.
- Phone app bar (theme.js, .ash-hdrrow-dash <=1024px): 10px bottom padding + cardWarmLine hairline so the page scrolling under the fixed bar no longer runs into the title; Menu (ash-iconbtn) and Sync are both white 40px squares with the cardWarmLine edge.
- Dashboard calendar header on phones: Month/Week/List switch (.dash-seg) and the venue-filter chip are both 40px like the nav buttons; switch flex-basis 180px so it stays beside the chip at 360px. .dash-seg drops the focus outline a tap left stuck on a segment (focus-visible ring kept for keyboards on hover:hover devices). Week view title on a phone is the short "13-19 Dec" / "29 Dec - 4 Jan" (wkTitleShort) with the full range in title=; lining numerals so the serif "13" does not look spaced out. Desktop keeps wkTitle.
- Calendar day sheet (phone): faint brand art behind it - leaf blades top-right and the chefHat toque low-left (same glyphs as KitchenUI ModalWatermark, larger, opacity .06/.09). The art sits on the NON-scrolling outer .dash-daysheet-panel (overflow hidden, flex column); scrolling moved to an inner div with the old padding, so the sticky "Add function on this day" strip's negative-bottom maths is unchanged. Rows card is rgba(255,255,255,.74) so the art shows through; the sticky strip stays opaque (translucent let the last row ghost under the button). Toque sits at bottom 70px so the button never covers it.
- Dashboard alert tiles on phones open BOTTOM SHEETS, not inline. Each alert IIFE now builds its card via mcCard(asTile)/sopCard(asTile): on mobile the grid always shows the tile (class dash-atile) and, while mcOpen/noSopOpen, the same card with asTile=false inside alertSheet() (fixed, z 990, rendered in place - under the Edit/Map-dish dialogs at z 1000, so Confirm/Map dish open on top of it). In the sheet the header is sticky, is not a toggle (filters/search no longer risk folding it) and closes via an X (sheetClose); scrim tap also closes. Desktop still calls mcCard(false)/sopCard(false) and expands inline exactly as before. .dash-alerts lone-tile rule now counts .dash-atile (via :has) because the fixed sheet is also a child of the grid.
- Alert bottom sheets got the brand art too: sheetArt(leaves) is now shared by the day sheet and alertSheet (art on the non-scrolling outer panel, inner div scrolls). The alert sheets' sticky headers are 90% opaque + blur, which hid the leaves, so they draw sheetLeaves INSIDE the sticky header (overflow hidden, svg zIndex -1 so it paints above the header bg but under its text). Menus sheet rows sit in one inset rounded card (.kh-mcrows wrapper; display:contents on desktop so the table is untouched), rows 72% white so the toque shows through. .kh-mcchips buttons drop the stuck tap focus ring (same pattern as .dash-seg).
- Menus sheet rows are sized for the sheet via .kh-mcrows > .kh-mcrow rules in theme.js (out-specify the 900/640 .kh-mcrow layouts): 46px date tile, name spans cols 2-3 at weight 600, Confirm 32px in col 4, line 2 = venue (building glyph hidden - tile carries the colour) | pax | days, compact Tomorrow badge.
- Menus sheet date-range picker on phones is a custom menu (mcFrameMenu state + mcFrameRef; pointerdown-outside closes; also closed when the sheet closes), same four FRAMES and the same setMcFrame + setMcPage(1). Desktop keeps the native <select>. Because that menu drops below the sticky header, the header can't be overflow:hidden any more - sheetLeaves now carries its own overflow-hidden wrapper.
- Phone date-range menu made smaller (168px wide, 34px options, 13px text, 12px radius) with a tiny "Show" label, a plain `tick` icon (new in Icons.jsx) on the chosen option, and .dash-menu-opt hover (hover:hover only) / :active press tints in theme.js.
- MenuEditor on phones (<=640px; used by the Dashboard ODC form and Menu Packages): "Quick start from package" chips (.me-pkgs) are two rows that scroll sideways (grid-auto-flow column) with a right-edge mask fade, instead of wrapping into a screen-tall block; the Available / Selected columns (.me-cols) stack. Classes added in MenuEditor.jsx, rules in theme.js. Desktop untouched.
- MenuEditor phone restyle (<=640px, theme.js me-* rules; classes added in MenuEditor.jsx): warm column cards, colheads in cardWarm / sage, plain-case 48px section rows with a count pill (.me-cnt-pill shown + .me-cnt-paren "(12)" hidden on phones only - desktop keeps "(12)"), 50px dish rows with 12px Hindi, round sage + (.me-add), 16px pill searches (iOS zoom), roomier custom-dish row. Desktop look untouched.
- Dashboard Add/Edit function sheet on phones: header now carries sheetLeaves (corner leaves) over a soft sage-to-ivory gradient with blur, matching the other sheets (the dialog's ModalWatermark stays hidden on phones).
- MenuEditor has NO window.alert() left: the four notices (Beverage/Fruit dish -> Items tab, Function Plan locked, category save failed, custom dish mapping may not have saved) go through a `notice` state rendered as KitchenUI's KModal (portalled, OK only; Esc / X / scrim close). Same text, same early returns - only the presentation changed. The older in-place pendingDestructive confirm (package replace / clear all) is unchanged.

### 2026-12-17 — MenuEditor (phone): category bottom sheet + Selected-menu rows
- Phone (<=640, `isPhone` via matchMedia in MenuEditor.jsx): tapping an Available
  category opens a bottom sheet (portal to body, z 9000 — under KModal's 10000 so
  the Beverage/Fruit notice still shows on top) instead of expanding inline. Same
  `.me-row` rows and `addDish`; Escape / X / "Done · N on the menu" close it.
  With a search query the old inline expansion is kept. Desktop unchanged.
- Selected-menu rows on phones: name on its own line, the outsourced / SOP-category
  / section controls as chips (`.me-chip`) under it, the remove x as a 36px round
  `.me-rm` (absolute, right). `.me-clear` and the `.me-selsum` strip restyled.
  CSS-only on top of added classNames; no handler changed.
- Note for support: removing dishes in Dashboard's Edit Function only edits local
  state (menuEditorDishes) — nothing is written until "Save changes" (saveForm).
  Cancel discards it. Tapping a selected dish NAME also removes it (old behaviour).

### 2026-12-17 — Fluid type in the Edit Function sheet + MenuEditor (phones)
- Fixed px sizes looked oversized on a 360px phone. The <=640 rules for
  `.kh-fm-title`, `.kh-fm` inputs, `.me-coltitle/.me-sec/.me-row/.me-search/
  .me-pkgs buttons/.me-chip/.me-cnt-pill/.me-custom input` and `.kh-mcsearch input`
  now use clamp(min, Nvw, max): e.g. section/dish text 13px at 360 -> 14px at 430.
  Row heights trimmed slightly (sec 44, row 46, + 30px, remove x 34px).
- The old "inputs must be 16px or iOS zooms" rule is no longer needed:
  index.html's viewport has maximum-scale=1, which stops iOS focus-zoom.

### 2026-12-17 — Dashboard desktop polish
- Top bar (desktop): "Dashboard" + long date on the left, replacing the empty
  spacer (marginRight:auto kept, so totals/actions still sit right).
- Calendar card is flex:1 0 auto in the left column, and the month grid
  (gridAutoRows 1fr) / week grid stretch, so the calendar meets the bottom of
  the Event Types + Upcoming column instead of leaving a blank band.
- Month grid renders only calRows = ceil((calFirst+calDim)/7) rows - the old
  always-42 cells drew a dead all-next-month row. calCells itself is unchanged.
- Cells show up to chipMax events (phone 1, desktop 3, or 2 in a 6-row month)
  before "+N more".
- Module-level niceName(): ALL-CAPS / all-lowercase guest names shown in Title Case
  in calendar chips, week/list views, day panel, Today's events, menus list.
  Display only, never written back. Chip weight 600 -> 500.

### 2026-12-17 — Dashboard desktop: "Dishes with no SOP" card redesign
- Desktop card now matches the "menus need confirmation" banner: warm card, 3px
  red left edge, red icon tile, one line "16 dishes with no SOP — on menus in the
  next 7 days · add the SOP before D-1", Review/Hide on the right (same
  noSopOpen toggle; header also gets kh-secrow hover). Was a pink card with a
  serif title + count pill and a chevron.
- Expanded: one white panel, grid repeat(auto-fill, minmax(440px,1fr)) of
  hairline-split rows (name / "N functions · who" on one ellipsised line, full
  list in the title tooltip, Map dish button), capped at maxHeight 372 with its
  own scroll. Grid is offset 0 -1px -1px 0 inside the clip so outer lines hide.
- Guest names in both phone and desktop rows go through niceName().
- Desktop header title/date carry an ivory text-shadow: the page photo's dark
  leaves sat behind the date and made it unreadable.
- (same day, follow-up) No-SOP rows now show EVERY function, not "first 3 +N more":
  sopWho(evs) renders "N functions" then one chip per function (date, full niceName),
  soonest first, wrapping. Desktop cap raised to maxHeight 460; scroller has
  overflowX hidden (the -1px grid offset was causing a 1px sideways scrollbar) and
  columns are minmax(min(440px,100%),1fr). Phone row: Map dish beside the dish
  name, chips full width under both.

### 2026-12-17 — Dashboard desktop: alerts as 2 cards that open a dialog
- .dash-alerts is now a 2-column grid on desktop too (was display:contents). Each
  card renders asTile: phone keeps alertTile, desktop uses deskTile(title, sub)
  (icon, title over one line, Review >). Same mcOpen / noSopOpen toggles.
- mcCard/sopCard: `sheet = !asTile` (was isMobile && !asTile). The open list is
  alertSheet on a phone and the new alertModal(label, onClose, content, 1180) on
  desktop: fixed z 990 centred dialog (.dash-amodal pop-in), under Edit / Map dish
  (z 1000). Desktop keeps its table layout: `.kh-mcrows` (global, phone-sheet row
  grid) is applied only when isMobile. sheetHandle phone-only; sheetClose has
  marginLeft:auto; the sheet container also resets borderLeft (else the card's
  3px red edge showed inside the dialog). No-SOP list has no inner height cap now.
- Escape closes an open alert list unless showForm / mapDishName / deleteId is set.
- (follow-up) Double scroll in the no-SOP dialog: `.dash-soplist` had overflowX:hidden,
  which makes the browser compute overflow-y:auto, and the grid's 1px negative
  margin gave it a tiny inner scroller inside the dialog's own. Removed; the white
  panel's overflow:hidden already clips the offset. TRAP: never set one overflow
  axis to hidden expecting the other to stay visible.
- (follow-up) Desktop "Dashboard" title + date: the ivory text-shadow halo looked
  blurry over the page photo. Now a frosted card matching the totals tiles
  (rgba(251,250,245,.82) + blur 10px, cardWarmLine border, 32px sage home-icon box,
  Cormorant 21px title, 11px date). Phone app bar unchanged.

### 2026-12-17 — Test pass fixes, calendar List view, alert slots, Map dish sheet
- Calendar List view (desktop + phone): monthList grouped by date. Day header
  (weekday/day/month, Today/Tomorrow badge, "N functions · X pax", today tinted
  #F8F0DC), rows = grid 92px|1fr|auto (phone 62px): niceTime 12h, venue dot +
  niceName guest over "CODE · venue/odc_location · menu", pax. Sorted by timeMins;
  past days at .62 opacity; a row still calls openEdit(ev).
- theme.js: the compact `.kh-mcrows > .kh-mcrow` phone row layout is scoped to
  @media (max-width:900px). Dashboard isMobile is <=1024, so at 901-1024 the
  sheet keeps the plain table and the sortable column heads line up.
- mcOpen / noSopOpen are reset (guarded setState in render) when their count hits
  0 - otherwise the dialog popped open by itself the next time the count rose.
- alertSheet / alertModal panels take focus on open (tabIndex -1 + ref focus,
  outline none in theme.js) so Esc/Tab start inside the dialog.
- "Sometimes 1 card, sometimes 2": not a data bug - a card vanished whenever its
  count was 0 (all confirmed / all mapped / after LMS sync) and the other jumped
  to full width. Now each slot always renders; count 0 -> clearTile (phone: same
  anatomy as alertTile with 0, green tick, "All clear"; desktop: tick box + title
  + sub, 3px K.ok edge), not clickable. theme.js hides .dash-alerts only when
  every tile is .is-clear (:has()).
- DishMappingModal (shared by Dashboard, DishLibrary, MenuBuilder*, MenuPackages):
  <=640px it is a bottom sheet (handle, top radius 22, header hairline, flat
  sections with a hairline instead of nested cards, 3-way override toggle stacks,
  footer padded for safe-area). Desktop: same dialog plus .dm-pop entry. Panel now
  role="dialog" aria-label={dishName}. Layout only, every handler unchanged.
- Playwright traps hit while testing: day cells are tall now, so clicking a cell's
  centre lands on an event chip (opens Edit) - click at {position:{x:8,y:8}};
  "Next" matched the SOP tile ("next 7 days") - use exact:true.

### 2026-12-18 — Kitchen Hub on a phone (<=640px): header, tabs, banner, stations
- KitchenHub has its own isPhone (matchMedia 640). On a phone it portals a
  "Kitchen Hub" + short date title and the Reset current button into the
  shell's #kh-hdr-slot (beside the menu button); the title is skipped while
  the SOPs tab has its own All Categories / Back to Recipes button there.
  Reset is ONE element (`resetBtn`, built before the render return) passed to
  KTabs `right` on wider screens and portalled on a phone - handler untouched.
- KTabs takes a className; KitchenHub passes "kh-hubtabs", which theme.js turns
  into a single 5-up tray on a phone (icon over label, active = deep-green).
- KBanner compact: text container .kh-bnr-txt / divider .kh-bnr-div; on a phone
  title stacks over sub and the hairline divider is hidden (app-wide).
- Function selectors (Event Day + Prep Day) wrap in .kh-segwrap with
  .kh-seg-t/.kh-seg-m; phone = compact rows divided top, not left. Guest names
  via helpers.niceGuest (ALL CAPS/lowercase -> Title Case) and times via
  helpers.time12 ("14:00" -> "2:00 PM"), display-only.
- BUG FIXED: Kitchen Stations rows at <=780px. .kh-col-progress has an inline
  display:flex, so the media rule hiding it lost; the hidden column stayed,
  Status was cut off and the chevron fell to a second line. Rule now
  `display:none !important`. Phone grid: 18px | name (2-line clamp,
  .kh-stname) | 92px status | 14px; overall progress (.kh-ovprog) gets its
  own full-width line under the title.
- Preview trap: KitchenHub calls supabase.channel/from without null checks, so
  a harness with blank env crashes. Use a resolveId plugin that swaps
  lib/supabase.js for an inert stub (all queries resolve empty) instead.
  Playwright: .kh-rip leaves a transient .kh-rip-ink span that inflates a
  row's scrollWidth for ~1s after a click - measure after it is gone.

### 2026-12-19 — Kitchen Hub phone type scale (Event Day + Prep Day)
- Phone-only CSS (<=640px) in theme.js, no markup logic touched:
  function rows (.kh-seg-t 14.5/600, .kh-seg-m 12px, 2-line clamp so the menu
  name shows); KStat tiles (.kh-stat: value 21px, label 10.5px, 34px icon box,
  odd last tile spans the row); Prep Day station cards (.kh-psec / .kh-psec-t
  14.5/600 / .kh-psec-ico 36px).
- KBanner root now has class .kh-bnr and its action slot .kh-bnr-right; on a
  phone a banner with an action wraps the action under the text (the custom
  menu "Menu built" banner used to squeeze its text into a narrow column).
- Custom-menu banner chips show "Sun, 20 Dec" and time12() instead of raw
  YYYY-MM-DD / 24h (display only).
- Note: those custom-menu banners render ABOVE the fixed tab strip, so on a
  phone they permanently take ~200px. Not changed (structure) - candidate for
  moving into the scroll area if asked.
- (same day, follow-up) Event Day on a phone: tapping a function in the
  selector opens its counts (Ready / Cooking / Pending / Dishes / Pax) in a
  bottom sheet (EventDayTab: own isPhone + Escape effect; sheet rendered in
  place, position:fixed z 1000, reusing .dash-daysheet / -panel animations)
  instead of unfolding .kh-stats under the selector. Same statsOpen toggle:
  picking still sets evFnFilter (stations below filter to that function),
  closing (X / scrim / Esc) only sets statsOpen false. Tablet/desktop
  unchanged (inline tiles). Tests: the scrim blocks the selector while the
  sheet is open, so close it via its X before tapping anything else.

### 2026-12-19 - Kitchen Hub Prep Day phone layout (CSS + phone-only meta)
- Function rows: on isPhone, KitchenHub passes Seg a meta of two
  .kh-seg-ml spans (pax - time / venue - menu), each single-line ellipsis;
  theme turns off the .kh-seg-m 2-line clamp only when it :has(> .kh-seg-ml).
  Desktop still gets the original one-line string.
- Prep Day stats div is "kh-stats kh-stats-strip": at <=640px it becomes one
  5-column card (tiles lose border/shadow/leaf art, hairline separators).
  Event Day's stats sheet uses plain .kh-stats and is unaffected.
  The strip is built once as `prepStats` and placed by isPhone: phone renders
  it ABOVE the function selector, wider screens keep it below (overtime row
  sits between). Same element, only the position differs.
- .kh-psec (renderPrepSecHeader) at <=640px reorders with CSS `order` only:
  children are 1 icon, 2 text, 3 progress, 4 pill, 5 chevron -> line 1 icon/
  text/chevron (text basis 100%-100px forces the break), line 2 progress+pill
  indented 48px. If the header's child order changes, fix these nth-child rules.
- .kh-hubtabs tab: focus ring removed for tap focus (:focus:not(:focus-visible),
  and focus-visible too under hover:none), same pattern as .dash-seg.

### 2026-12-19 - Sidebar drawer compact on phones (theme.js only)
- New @media (max-width:640px) block before the Kitchen Hub phone block:
  .ash-sidebar width min(74vw,264px), logo 142px, .ash-nav rows 42px with a
  30px icon chip and 14.5px label, smaller group headers and account chip.
  App.jsx untouched; selectors hang off .ash-sidebar (brand block found via
  div:has(.ash-logo-wrap), account row via div:has(> .ash-userchip)).
- TRAP: the sidebar nav also carries .kh-shellscroll, so the <=1024 screen
  gutter rule (.ash-shell .kh-shellscroll padding) hits it too; the phone
  block overrides it with .ash-shell .ash-sidebar nav.kh-shellscroll.
- .ash-sb-footer (288px art) is hidden at <=640 at any height (it was already
  hidden below 820px tall). Tablet 641-1024 keeps 300px / 52px rows / 194 logo.
- Full-App preview: stub supabase with auth.getSession returning an error
  keeps the cached ambria_session_user (offline branch), so the logged-in
  shell renders without a real login.

### 2026-12-19 - Function selector selection on phones
- <=640px: the selected .kh-seg in .kh-segwrap shows a 3px LEFT rail
  (inset 3px 0 0 segSelBar) instead of the desktop bottom underline, which
  sat on the row border in the stacked list. Applies to Event Day and Prep Day.
- (max-width:640px) and (hover:none): .kh-seg:hover is !important globally, so
  a tap left the last-tapped row grey; overridden to transparent (selected row
  keeps segSelBg).

### 2026-12-19 - Dish cards open in a bottom sheet on phones (KSheet)
- New KSheet in KitchenUI.jsx (exported). phone=false -> returns children
  untouched (desktop/tablet DOM identical). phone=true -> portal to <body>
  inside a .kh-scope wrapper, scrim + .dash-daysheet-panel, header (media,
  title, sub, right, close X), scrollable body; Esc / scrim / X call onClose.
- Wrapped: KitchenHub Prep Day dish body (admin compact card and the
  section-user large card, incl. the event-day-only note) and EventDayTab's
  dish body. onClose is the SAME toggleDish(key) the card header uses, so
  open state still lives in expandedDishes / openDishes.
- Status pill was pulled into a const (statusPillRow / statusEl) so the card
  and the sheet header show the same element. Chevron no longer rotates on
  phone (the sheet is the open state).
- KSheet must stay module-level (hub re-renders every second). Lint rule
  react-hooks/refs: the latest onClose goes into the ref inside an effect,
  not during render.
- Station rows / section cards still expand inline (a sheet there would put
  a sheet on top of a sheet when a dish is tapped).
- Test trap: the first .kh-strow is the column-head row; click .kh-row.kh-strow.

- (follow-up) KSheet panel height moved to CSS .kh-sheetpanel (88vh then
  88dvh): iOS Safari vh includes the toolbar area and cut off the last row.
  Body bottom padding = 6px + safe-area; dish body phone padding 12 16 20.
  Prep Day ingredient blocks carry kh-ingbox / kh-ingh / kh-inglist; only
  under .kh-sheet (the KSheet scrim) do they become a one-per-line
  name-left / qty-right list at full opacity. Off phone the classes are inert.

### 2026-12-19 - Collect-from-store list in a KSheet on phones
- Prep Day renderSecStoreCardD1 and Event Day's station collect card: the
  {listOpen && ...} body (search, sort, grouped list) is wrapped in KSheet;
  onClose is the same toggle the "x / y collected" strip uses. Go Collect /
  Done stay on the card (not duplicated into the sheet).
- Sheet-only CSS (.kh-sheet ...): Prep Day .kh-ssgrid one column + .kh-ssrow
  44px rows; Event Day .kh-catgrid forced to one column - its base rule is
  minmax(400px,1fr), which overflowed a 360-390px sheet. Inputs 16px (no iOS
  zoom).
- Event Day test trap: ticking the last open item of a category auto-closes
  that category (setSecCatOpen false), so the row vanishes - assert on the
  "n of m collected" count, not on the same checkbox locator.
- (follow-up) Prep Day collect sheet has its OWN phone markup in
  renderSecStoreCardD1: `isPhone ? (new) : (original)`. Phone: KProgress bar,
  .kh-ssearch field + Qty/A-Z pill buttons (same setD1SecSort values 'qty' /
  'name', full labels in title/aria-label), category cards (catMeta tint +
  x/y) and .kh-ssrow2 checkbox rows (same toggle(i)). Desktop branch is the
  untouched original. KitchenHub now imports catMeta/ingredientEmoji; its
  long-unused KProgress import is now used (lint 65 -> 64).
- Icons: "check" is a circle-check; use "tick" inside a filled checkbox.
- Test trap: Event Day "Mark all" also has class kh-ingcheck - target a row
  checkbox with .kh-ingrow .kh-ingcheck. Harness kitchen state persists in
  localStorage across pages, so assert on count deltas, not absolutes.
- (follow-up) TRAP: `.kh-scope input:focus` (theme.js ~1238) puts an
  !important border + ring on EVERY input, so a custom search field whose
  border lives on a wrapper shows a second box inside on focus. .ash-search
  already had an exception; .kh-ssearch now has one too
  (.kh-sheet .kh-ssearch input[:focus] - no border/outline/shadow/bg). Any new
  wrapper-styled field needs the same.

### 2026-12-19 - Prep Day dish tiles (phone) + Dashboard Upcoming pager
- Prep Day admin dish list is wrapped in .kh-pdgrid (plain block off phone).
  At <=640: 3-column grid; card/header/img/txt/name/sub/status/chevron carry
  kh-pdcard / kh-pdhead / kh-pdimg / kh-pdtxt / kh-pdname / kh-pdsub /
  kh-pdst / kh-pdchev and are restyled into stacked tiles (chevron hidden -
  the dish opens in KSheet). The Base-gravy badge stays (shrunk, not hidden).
  Section-user large cards are not tiled.
- Dashboard Upcoming Events card: was flex:1 with the pager marginTop:auto,
  so a tall column left a big gap between the 6th row and the pager. Now
  flex:"0 1 auto" and pager marginTop:14 - pager right under the list,
  still 6 per page. Dashboard.jsx is CRLF: normalise line endings in scripted
  edits.
- (follow-up) Event Day dishes also tile 3-up at <=640: .kh-dishgrid forced
  to repeat(3) (its container queries give 1 column under 660px - the phone
  rule sits later in the file and is !important), .is-open no longer spans
  the row on phone (the dish opens in KSheet). Card parts tagged kh-edhead /
  kh-edrow1 / kh-edimg / kh-edtxt / kh-edname / kh-edsub / kh-edchev /
  kh-edst; status strip stacks the D-1 pill over the cook status.


### 2026-12-21 - Prep Day collect card + Recipe SOP modal (phone)
- Prep Day renderSecStoreCardD1 card: classes kh-ssc (+ is-run / is-done),
  kh-ssc-head/-ico/-txt/-t/-m/-go/-done/-timer/-list/-strip/-sico. At <=640
  (theme.js Kitchen Hub phone block) it is a white card, state on border +
  icon chip, action button full width. On phone only the JSX swaps emoji for
  Icon (store/clock/check, chevronR, tick, listCheck); laptop keeps the
  emoji markup. There is no "play" icon in Icons.jsx.
- SOP add/edit modal (sopModal): classes kh-sopm* on scrim, panel, header,
  body, steps, footer. At <=640 it is a bottom sheet (92dvh, body is the
  only scroll area, footer pinned, the inner 46vh step list scroll is
  switched off). Details are wrapped in .kh-sopm-card (plain div off phone);
  "Recipe details" eyebrow and the "Step n" label are rendered only when
  isPhone. Step duplicate/delete are absolutely positioned into the step
  header on phone (.kh-rip sets position:relative, hence !important).
  Inputs are 16px there so iOS does not zoom.
- Base Gravy description text shortened to "Tick to show it at the top of
  each section on Event Day and Prep Day." (no HI key existed).
- (follow-up) Step fields on phone get captions (kh-sopm-flbl: "Step name",
  "How to do it (in Hindi)", "Food safety check (CCP) · optional"), a "Time"
  word in the time box (kh-sopm-tlbl), and "D-1 prep / make a day before"
  (kh-sopm-d1t). Phone placeholders are shorter examples; laptop keeps the
  old placeholders and has no captions (all gated on isPhone).
- (follow-up) Sub-step cards on phone: kh-sopm-subs (rail removed),
  kh-sopm-subsh heading "Sub-steps n" (isPhone), kh-sopm-sub card (wraps:
  badge kh-sopm-subn + "Sub-step" label + delete kh-sopm-subdel on top,
  kh-sopm-subm fields full width below), kh-sopm-subtime / kh-sopm-subccp.
  The same remove-sub-step button markup also exists in the inline SOP
  editor further down KitchenHub (~line 6178) - only the modal one is tagged.
- theme.js is CRLF: scripted edits must match \r\n anchors.

### 2026-12-21 - Planning tab (phone)
- KitchenHub Planning tab tagged kh-plcal (-head/-ico/-t/-prev/-next/-today/
  -wd), kh-pldate (-t/-act), kh-plsum (-txt/-stats/-btn), kh-plyield
  (-pills/-bulk/-foot), kh-pltile (-h/-i/-n/-c). Phone CSS only (<=640):
  month title + [prev Today next] on one row (CSS order; the decorative
  calendar icon chip is hidden), Yield card position:relative (it is
  position:sticky inline and covered half a phone screen while scrolling),
  presets in a 4-col grid, sections 2-up (.kh-plangrid otherwise 1 col <620).
- Bug fix: calendar cells outside the month have dt=null, and with no date
  picked planSelDate is null too, so "dt === planSelDate" made every grey
  cell render as selected. Now isStart = !!dt && dt === planSelDate.
- The View breakdown overlay (showOrderingSheet) has no role=dialog - tests
  must look for the fixed z-index 9999 div instead.

### 2026-12-21 - 1-second tick only on timer tabs ("scroll hangs")
- KitchenHub's global setInterval(setTick, 1000) re-rendered the WHOLE hub
  every second on every tab. In dev mode (jsxDEV) that was a 170-240ms long
  task per second at 4x CPU on Planning - a visible stall while scrolling.
  Now the effect depends on [tab] and only runs on "today" (Event Day) and
  "d1" (Prep Day); entering one of those ticks immediately so timers are
  current. SOPs / Planning / Analytics have no running timers (checked: no
  Date.now() reads in their render paths).
- Production build was already light here (no frame >50ms even at 6x CPU,
  old or new code) - so measure jank on a production build
  (vite build with the harness config + vite preview), not only on dev.
- Synthetic scrollTop tests with a mouse present show forced style/layout
  from :hover changes under the pointer; real touch scrolling has no hover.

### 2026-12-21 - iPhone: Edit Function sheet slid sideways
- Real iPhone (live site): the Dashboard add/edit sheet (.kh-fm) showed a
  blank strip on the left with Date / Save cut off on the right, plus a
  horizontal scroll bar. iOS input[type=date] keeps its own minimum width
  and ignores width:100%, so the form overflowed and the overflow:auto sheet
  could be panned / rubber-banded sideways.
- Fix (theme.js, <=640 kh-fm block): .kh-fm overflow-x hidden +
  overscroll-behavior-x none; .kh-fm-scrim overflow hidden; .kh-formgrid > *
  min-width 0; date/time inputs appearance none, width 100%, min-width 0,
  text-align left (+ ::-webkit-date-and-time-value left).
- Windows Playwright WebKit does NOT reproduce iOS date-input sizing; to test,
  force input[type=date]{min-width:300px} and check scrollWidth==clientWidth.
  Project Playwright wants webkit-2388; webkit-2370 at
  ms-playwright/webkit-2370/Playwright.exe works via executablePath.

### 2026-12-21 - Note after merging upstream (fe9cf30, Pratik)
- Prep Day station headers are now Event Day's .kh-row.kh-strow rows
  (renderPrepSecHeader(secIdx, ...)); .kh-psec no longer exists, so the old
  .kh-psec phone CSS in theme.js is dead (harmless). Tests that opened Prep
  Day stations via .kh-psec must use '.kh-row.kh-strow[aria-expanded]'.

- (follow-up, Planning phone) Date card: Download Day Sheet + Manpower Plan
  two-up (.kh-pldate-act grid repeat(2), labels may wrap); range reset row
  tagged .kh-pldate-range / .kh-pldate-reset (full-width, undo icon only
  when isPhone). Day Sheet / Manpower overlays are z-index 200, no role=dialog.

- (follow-up, Planning phone) Combined card .kh-plcomb (-stats 3-col grid,
  -d); function rows wrapped in .kh-plfnlist (a flex column with gap 10
  inline, so laptop is unchanged; phone = one panel, hairline rows). Rows
  .kh-plfn (+ is-sel) with -sp/-b/-n/-m/-v/-c/-x; on phone the venue code
  pill (-c) is absolute top-right and the name keeps 50px right padding.
- (Planning phone) Function row tap on a phone = select + open a KSheet
  (state planFnSheet / planFnAll, rendered right after .kh-plfnlist, only
  while planEvId===planFnSheet so a stale id never reopens it). Unselect
  moved into the sheet's "Unselect" button; laptop keeps the old toggle.
  The sheet's counts reuse the Planning `stats` (valid because the tapped
  function is the selected one).
- (Planning phone) Ingredient Ordering Sheet (View breakdown): the modal gets
  phone-only classes kh-os / -panel / -head / -yield / -pills / -pill / -range /
  -body / -search / -sinput / -foot / -close (bottom sheet, brand colours).
  OrderingSheetTable takes a `phone` prop (KitchenHub passes isPhone): on a
  phone it renders a LIST (.kh-osm*) instead of the wide table: category bar
  (folded by default: its own opened-set osPhoneOpen, the laptop table keeps
  osCollapsed) -> ingredient name + total, section chips (only sections with
  a qty), and a custom Move menu (.kh-osmenu, replaces the native <select>
  on phone only). Both layouts share openItemUsedIn / openSecUsedIn /
  itemUsedInPop / secUsedInPop, so Used-in, Save and Reset are one code path.
  Popovers are portalled to <body> (class kh-ospop); their phone CSS is
  unscoped (no .kh-scope) for that reason. On a phone a pointerdown outside
  .kh-ospop / the openers closes them; opening one closes the others.
  Row layout: .kh-osm-top and every .kh-osm-sec share one grid template
  (minmax(0,1fr) auto 44px = label | qty | unit) so all numbers right-align
  under the total; the section box uses an inset box-shadow, not a border, so
  it does not shift that column by 1px. The Move menu reuses catMeta()/tone()
  (same category icons as Collect from store).
  Trap hit here: when inserting CSS after a rule, find the rule's real closing
  brace — a ${K.x} token has its own '}'.
- (Planning) KitchenHub now has askConfirm / askAlert (state khDlg, one
  KModal rendered at the top of the kh-scope) replacing the browser alert()/
  confirm() in the Yield card (Accept all / Clear overrides / save error) and
  the ordering sheet (qty edit/reset). KModal gained an optional zIndex prop
  (default 10000); this one uses 10040 so it sits above the sheet's popovers
  (10030). Other alert()/confirm() calls in KitchenHub are untouched.
- (Planning phone) PlanSectionModal has classes kh-psm / -panel / -head /
  -body (portalled -> unscoped CSS): bottom sheet; .kh-planrow there uses
  grid areas "info in" / "st in" (each row a white card; the unit span shares the input cell as a suffix; rows carry .is-pin when overridden) (children by nth-child: info, kg
  input, unit, status, optional pcs row). Summary card (.kh-plsum) stats are
  4-up tiles with the icon absolutely in the corner; Yield card header is
  nowrap with the live % in a sage chip, presets 6-up, typed % + Reset span 3.
- (Planning phone) Section tiles (.kh-plangrid/.kh-pltile) are a 3-up grid of
  small cards (was one list panel; grid areas now "i c" / "n n" / "ch ch" /
  "bar bar", name clamped to 2 lines, bar on a 1fr row so bars align):
  .kh-pltile-h is display:contents so icon/name/count join the .kh-secrow
  grid ("i n c" / "i ch c" / ". bar bar"); chips div is .kh-pltile-chips; a
  phone-only .kh-pltile-bar (rendered only when isPhone) draws auto+pinned vs
  no-yield from the same counts as the chips. The chevron is a CSS mask SVG.
- (Planning phone) Section-modal cards: a 4px ::before strip on the left edge
  (ok green auto, brand pinned via .is-pin, warn amber via .is-noyield - a
  class-only addition on the single-dish row when !suggested, mirroring the
  "no base yield" note); kg box is a brandSoft well, white + brand ring on
  focus; a CSS chevron follows the name only when the name div has [title]
  (set only when it can open ingredients); status chips get a currentColor dot.
- (Analytics phone) Analytics markup now carries kh-ancal* (calendar: -head,
  -nav, -t, -prev, -today, -next, -leg, -wd, -cell, -tile, -dots), kh-andate*
  (the picked-date card - hidden on phone at the user's request, laptop keeps it),
  kh-ancomb, kh-anfn-t, kh-anempty, kh-ansum*, kh-anlbl, kh-ansecgrid/kh-ansec*
  and reuses Planning's .kh-plfnlist/.kh-plfn* on the function rows (an inner
  .kh-plfnlist.kh-anfnlist wrapper with the same gap 10 as its parent, so the
  laptop look is pixel-identical). .kh-anfnlist:empty needs display:none
  !important - the inline display:flex beat it. KModal gained an optional
  className prop (added to the scrim); the Analytics section sheet passes
  "kh-anm" and its rows are .kh-anm-row.is-<status>(.is-open) - all unscoped
  CSS (portalled). The phone chevron replaces the "-"/"+" glyph by font-size 0
  + a CSS mask; laptop still shows the glyph.
- (Analytics phone) Function rows also open a KSheet (state anFnSheet, set only
  when isPhone; cleared when leaving the tab) rendered after .kh-anfnlist when
  selId===anFnSheet. It reads the same perfs/done/started/byS/avgDelta values
  as the summary card; its section rows call setAnSecModal(cid), whose KModal
  (z 10000) opens above the sheet (z 1000).
- (Event Day phone) Station "Collect from store" card: classes kh-edss (wrapper),
  kh-edssc(.is-run/.is-done), -h, -ico, -txt (display:contents on phone), -t, -m,
  -go (Go Collect and Done), -send, -timer, -prog; its strip is kh-edcs(.is-all)
  with -edge/-ico/-t/-bar/-pct/-sp/-y/-x. NOT kh-edst: that class already exists
  on Event Day dish tiles (.kh-dishcard .kh-edst) and a phone rule on it would
  have hit them. Also: a CSS escape inside KITCHEN_CSS must be written "\\00B7"
  in the source - a single backslash + digit is an octal escape, which is a
  syntax error in a template literal and blanks the whole app.
- (Event Day / Prep Day phone) Dish tile names (.kh-edname / .kh-pdname) are no
  longer line-clamped to 2 lines - the clamp cut long names and the Base badge.
  The badge span is inline-block + nowrap so it wraps as a unit; tile icons went
  46 -> 42px to give the text room.
- (Kitchen Hub laptop) The shell Expand button joins the Kitchen tab row via
  CSS only (theme.js, above the 1024px drawer block): when .ash-hdrrow holds
  #kh-hdr-slot as a DIRECT child (only the desktop kitchen row does) and the slot
  is :empty, the row folds to height 0 and the button sits at margin-top 18px
  (12px at <=1024px, matching .kh-shellscroll padding) with .kh-hubtabs given
  padding-left 54px. If the shell padding or the KTabs pill height (42px)
  changes, these numbers must follow. SOPs portals into the slot, so it keeps
  the normal row.
- (Planning laptop) With no date picked the .kh-an-rail is not rendered, so a
  container rule (>=1002px) spans .kh-an-cal across both columns via
  .kh-an-row:not(:has(> .kh-an-rail)); day cells there are 96px min and the grid
  shows 2 event chips per day (shownEvs slice(0,2), was 1 - display only).
- (Install app / PWA, 21 Dec) The app was already an installable PWA (manifest +
  push-only src/sw.js); only an in-app entry point was missing. src/lib/pwaInstall.js
  captures beforeinstallprompt at module load (imported from main.jsx BEFORE React
  mounts - the event fires once, early) and does NOT preventDefault, so Chrome's own
  mini-infobar still appears as before. useInstallApp (components/InstallApp.jsx)
  -> visible only for mode prompt (Chromium) or ios (iPhone/iPad tab: steps sheet);
  hidden when standalone/installed. Entry points: login screen + both account menus
  in App.jsx. sheetNode is rendered next to updateBannerNode, never inside the menu
  (closing the menu would unmount it). Manifest got id:'/Fnbapp/' = the id Chrome
  already derived from start_url, so existing installs are the same app.
  Do NOT add offline caching / a fetch handler to sw.js - see V96 note in sw.js.
- (Dish Library phone, 21 Dec) DISH_TABLE_GRID_COLS (7 columns) squeezed the Dish
  column to 0px at 393 - names vanished, Hindi wrapped one letter per line. Fixed
  with CSS only, inside DishLibrary's own <style> string under
  @media (max-width:640px): rows become cards via grid-template-areas
  ("c n m" "c h m" "c s s" "c x x" "c u u") on the dl-c-* class hooks; the
  Sections / Used in labels come from data-label + ::before (so they translate).
  Spacing uses margins, not row-gap, because .dl-c-hi.is-empty is hidden and an
  empty grid row would still collect two gaps. Laptop render verified
  pixel-identical. .dl-row:hover is now inside @media (hover:hover) so a tapped
  card does not stay tinted on a phone. The .dl-table max-height/inner scroll is
  dropped on phone (page scrolls instead of a nested scroller).
- (Menu phone header, 21 Dec) App.jsx admin header row has #mp-hdr-slot for
  screen "menus" (inline display:none; theme.js shows it at <=640px only).
  MenuPackagesView portals "Menu" + the open tab label into it - same app bar
  as Kitchen Hub's #kh-hdr-slot. Its tab strip (.mp-tabs / .mp-tab.is-on /
  .mp-tab-l) becomes a grid tray at <=640px (same look as .kh-hubtabs). These
  selectors are UNSCOPED on purpose: the admin shell has no .kh-scope.
  Laptop (1366) and tablet (900) verified pixel-identical to before.
- (Menu phone app bar divider, 21 Dec) The pinned header row (outside the
  scroller) had no bottom edge, so scrolled tiles/text butted straight into the
  "Menu / Dish library" title and looked overlapped. .ash-hdrrow:has(> .mp-hdr-slot)
  gets padding-bottom 10px + a cardWarmLine hairline at <=640px, same as
  .ash-hdrrow-dash. Dish library tiles on phone: .dl-sumtile is a grid
  ("i l" "v v" "h h") with the text div display:contents - nothing hidden.
- (Dish library intro, 21 Dec) The "All your dishes in one place..." line (.dl-intro) is
  display:none at <=640px - the user asked to remove it; laptop still shows it.
- (Dish library filters phone, 21 Dec) Toolbar: .dl-tb-filter becomes a 42px
  round icon button at <=640px (.dl-tb-filter-l label + .dl-tb-filter-chev hidden,
  aria-label added, .dl-tb-filter-n count badge in the corner) so search/filter/eye
  fit one line. Filter panel: segGroup(key, items, label) now takes a label
  (data-label, phone-only ::before); segItem adds dl-seg-on / dl-seg-all on the
  active button (no desktop rule). Phone styles each group as a tabBarBg track with
  the active option a white raised pill; only .dl-seg-idle gets the muted colour
  !important, so an active tone (Unmapped red, SOP green) keeps its inline colour.
  Laptop 1366/900, panel closed and open, verified pixel-identical.
- (Dish library filter sheet, 21 Dec) On a phone the filter panel is wrapped in
  KSheet phone={useIsMobile(640)} - KSheet returns children untouched when phone is
  false, so the laptop panel is the same DOM. Phone-only footer .dl-fpanel-foot
  (inline display:none, shown under .kh-sheet): Clear filters + "Show N dishes"
  (closes the sheet). The in-panel Clear link is hidden inside the sheet only.
  TRAP hit while doing this: DishLibrary's phone CSS is a chain of JS string
  literals joined with " +" - a scripted splice that searched for the next "' +"
  stopped INSIDE a rule (at "' + K.line + '") and left a fragment ending in "}",
  which closed the @media block early and leaked the phone card layout onto the
  laptop. Phone tests all passed; only the laptop pixel-compare caught it. After
  editing that block, count { vs } in the concatenated literals and re-run the
  laptop compare.
- (Dish library retired toggle, 21 Dec) On a phone the toolbar eye (.dl-tb-retired)
  is hidden and the same showRetired toggle is a switch row in the filter sheet
  (.dl-fretired, role=switch, inline display:none outside .kh-sheet). Badge uses
  filterBadgeCount = activeFilterCount + (isPhone && showRetired) - equal to
  activeFilterCount on laptop. The sheet footer Clear also sets showRetired false.
- (Dish library cards v2 + view switch, 21 Dec) Phone: .dl-viewtabs (All dishes /
  Sections) right-aligned (display:flex; width:max-content; margin-left:auto). Card
  meta = one tabBarBg info box made of the three grid items .dl-c-st/.dl-c-sec/
  .dl-c-use (rounded top/bottom, white 1px dividers), each with a ::before label
  from data-label (Status added to .dl-c-st) in a 68px column at 12px - values start
  at padding-left 82px. "unassigned"/"unused" spans carry .dl-empty so the pill
  padding rule skips them.

- 2026-12-21 Dish Library summary tiles on phone (<=640px): CSS-only regroup into ONE
  card - .dl-sum becomes a 3-col grid with card chrome; tile 1 (Total) spans the row
  as label-left/number-right; a new phone-only .dl-sumbar (inline display:none, so
  the laptop auto-fit grid is untouched) is last in the DOM but placed second via
  grid `order`; tiles 2-4 are the stat strip (dividers via :nth-child(n+3)). Bar
  segments render only when their count > 0 (a 0-width span still costs a 2px gap).
  Remainder (nosop dishes) shows as the grey track. Icons + hint lines hidden on phone.
  TRAP when DOM-poking these tiles in Playwright: use ':scope > div > div:nth-child(2)'
  - a bare 'div > div:nth-child(2)' matches the tile's inner div itself.

- 2026-12-21 Sections tab (DishSectionsEditor) + Dish Library dialogs on phone. CSS-only
  via new class hooks (se-hdr*, se-head/se-h-*, se-row/se-r-*, se-sbox/se-sinput,
  dl-mscrim/dl-mcard/dl-mcard-pad, dl-ddr*, spp-*). Section header uses flex `order`
  + a `.se-head::after{flex-basis:100%}` line break so pills/picker wrap under the
  name; renaming-state input gets order 1 too (`.se-head > *{order:1}`) or it would
  jump in front of the grip. Dish rows use a 5-col grid with margins (not column-gap)
  so missing grip/checkbox columns cost no space. TRAPS: (1) the original `gap:12`
  also sets row-gap - reset row-gap:0 on the grid or the Add section button floats
  ~24px low; (2) FloatingMenu was right-aligned to its trigger only - on a phone the
  Add section trigger is at the LEFT so the 260px menu ran off screen; it now clamps
  `right` so left >= 8px (laptop unaffected). (3) DishSectionsEditor/DishLibrary are
  CRLF - Python edits must normalise \r\n first, and git-bash `sed -i` silently
  converts the whole file to LF (fixed back). SectionPillPicker got class hooks only;
  its phone styling lives in DishMappingModal scoped to `.dm-panel.is-sheet` so the
  picker's other screens are untouched. Merge/Rename dialog restyled on ALL sizes
  (same handlers/copy) - the only intended laptop change.

- 2026-12-22 Month-calendar headers: prev/next/Today jumped sideways on every month
  switch because the title's width followed the month name. New KStableLabel
  (KitchenUI.jsx) stacks all 12 "<Month> <year>" labels invisibly in one grid cell
  under the live one, so the title is always as wide as the longest label in the
  current language (+ tabular-nums for the year). Used in Dashboard, KitchenHub
  Planning + Analytics, ClosingView, DeptView, PublicFPHub (month view only; week
  titles untouched). Measured: old 12 distinct button positions over 12 months, new 1.

- 2026-12-22 Menu Preview PDF, Phase 3 (page-count inflation): a real 228-item/
  55-section menu printed 55 full A4 sheets even though 12 sections had exactly 1
  dish. New `packSheets()` (src/lib/menuCardLayout.js) groups *consecutive* small
  sections in the *same department* onto one shared sheet (never reorders, never
  splits a section, a department change always starts a new sheet); a section
  weight estimate (header + per-dish rows, +1 row per ~42 description chars) picks
  which sections are "small" vs a `BIG_SECTION_FRACTION`-sized section that always
  stays alone. `MenuBuilderPreview.jsx`'s `SectionPage` renders a sheet's `blocks`
  array — one block renders exactly like the old single-section page; several
  render as smaller stacked sub-sections sharing one photo (the group's most
  specific `resolveSectionPhoto` tier wins, ties by heaviest block). Cut the real
  test event from 55 pages to ~20. TRAP hit live: a percentage `gap` (e.g. `2.6%`)
  on a flex child whose OWN height is auto/content-sized (not the fixed-height
  case `.amb-list`'s original single-block styling relies on) is an indefinite-size
  corner of the flex spec — it visibly compressed one dense list and overlapped the
  next block's heading, with zero `scrollHeight > clientHeight` to show for it
  at the parent level. Fixed by using a `cqw`-based gap (width-based, unaffected by
  the element's own indefinite height) instead of a percentage wherever the element
  doesn't have a definite height. `SHEET_CAPACITY` is a live-calibrated estimate,
  not a precise bound — the weight model doesn't account for a wrapped dish NAME
  (only wrapped descriptions), so leave it some margin rather than tuning it to the
  exact edge of zero overflow on one sample event.

- 2026-12-23 Menu builder: "Load defaults" left ghost-checked cards, and unchecking
  one silently ADDED the dish as a hidden add-on (printed under "Extras" on a real
  client menu, LMS-V-00800-2026-12-23). Two bugs stacked. (1) EventMenuBuilderView's
  placement self-heal effect passed its render-time `placements` snapshot to
  `seedPlacementsForDishes`, which wrote absolute arrays built from that snapshot
  (optimistically, then again after the upsert). `applyPackageDefaults` sets the new
  dishItems, awaits one more round trip, THEN prunes the removed dishes' placements
  — the effect fired in that gap and wrote the un-pruned placements back. (2)
  `toggleDishPlacement`'s "last placement -> full removal" branch delegated to
  `toggleDishItem`, a bare toggle keyed on `dishItems`; with a placement in local
  state but no event_items row it INSERTED (is_addon:true, zero placements) while
  still returning action 'removed'. Fix: the effect reads dishItemsRef/placementsRef
  and passes a live getter (new optional 6th arg), seeds only server-confirmed rows
  (`x.id` — also stops a 409 FK error on every either-or pick), the reset's
  add/remove loop re-checks the ref before each toggle, and the full-removal branch
  is now an explicit idempotent DELETE. TRAP: every setter in this file that takes
  an absolute `next` array built before an `await` can clobber a concurrent write —
  `toggleDishPlacement`'s own post-upsert `onOptimisticPlacements(finalPlacements)`
  still has that shape (narrow window, not changed here). DB signature of the bug:
  an fp_history "Removed dish: X" entry within ~0.5s AFTER event_items.created_at
  for X on the same event.

- 2026-12-23 Same bug above also drifted Kitchen Hub from the Function Plan print
  — a second, independent downstream consumer of the same ghost rows. Kitchen
  Hub's Event Day/Prep Day/Planning views never read event_items directly; they
  read `events.menu` (eventItems.js's mirror, menuArr() in KitchenHub.jsx), which
  just faithfully mirrors whatever's in event_items — it has no concept of
  "actually selected by the client" vs "an orphaned add-on nobody picked." Of
  LMS-V-00800-2026-12-23's 8 ghost rows, only "Dahi Bhalla" leaked into the
  mirror (the other 7 are bev/frt-dept or composite/no-recipe, which the mirror
  already excludes) — kitchen staff were being told via Kitchen Hub to cook a
  dish the client never chose and that didn't appear as an addition anywhere on
  the printed FP. Confirmed live: deleting the 8 event_items rows, then merely
  OPENING the event in EventMenuBuilderView (view-only; the FP stayed locked),
  was enough to self-heal the mirror — its own "mirrorKitchenMenu(dishItems) on
  load" effect (no lock-status gate) fires on every open regardless of edit
  permission. TRAP: a direct DB fix to event_items (outside the app, e.g. a
  support/cleanup script) does NOT by itself fix Kitchen Hub — the mirror stays
  stale until either someone opens that event in EventMenuBuilderView again, or
  the next app boot's syncAllKitchenMenuMirrors runs. For a live/upcoming
  event, trigger one of those explicitly rather than assuming a DB-only fix is
  complete.

- 2026-12-25 Function Plan print showed the literal fallback "Function" as a
  catering/ODC event's occasion type (e.g. a real BIRTHDAY booking) instead of
  its name, and Package showed the generic "Custom" fallback instead of the
  real menu name — both traced to `supabase/functions/lms-sync/index.ts`'s
  `getMasters()`: its venues/menus/functions parsing checked field names
  (`v.name`/`v.venue_id`+`v.venue_name`, `m.name`/`m.menu_id`+`m.menu_name`,
  `f.name`/`f.func_id`+`f.func_name`) that the real LMS API has never actually
  returned — confirmed live, the three endpoints respond with `{id, vnu_name}`,
  `{id, menuname}`, `{id, function_name}` respectively. So all three caches
  silently resolved to `{}` since this function was written (the `users`
  master was fine — its parsing already matched LMS's real `firstname`/
  `lastname`/`username` shape). `row.functionname || masters.functions[...] ||
  "Function"` therefore only ever had its first branch to fall back on — and
  catering contracts (`chc_*` fields) almost never carry `row.functionname`
  directly (56/57 sampled events were the literal fallback), while many venue
  contracts (`fisc_*` fields) do, which is why this looked ODC-specific even
  though the underlying cache bug affected both contract types identically.
  Same `masters.menus` emptiness is why Package fell back to "Custom" whenever
  a catering row's own `row.menuname` was also blank. Fixed by adding the
  correct field-name branch to all three loops (kept the old, always-false
  checks too — harmless, and free insurance against a future API shape
  change). TRAP: `lms_masters` has RLS enabled with zero policies (by design
  — see 20261112010000_rls_stage2_enforced.sql's "server-only tables" note),
  so querying it with the anon key always returns `[]` whether or not it
  actually has rows — don't mistake that for proof the cache is empty; the
  real test is calling the live LMS endpoint directly and diffing its response
  shape against the parsing code. Like `public-fp-view` before it, this fix
  needs an explicit `supabase functions deploy lms-sync` — editing the source
  here does not redeploy it.

- 2026-12-25 (same day, after the fix above was deployed and a fresh sync was
  run manually) — the bug didn't clear. Second, independent bug in the same
  function: `getMasters()`'s own cache check was `if (!cacheMap.venues)` (and
  the same for menus/functions/users) — but a cached row holding `{}` (which
  is exactly what every run before the fix above wrote) is still a truthy
  object, so `!{}` is `false` and the refetch was being skipped, re-using the
  useless empty cache for up to 24h at a time regardless of how many times
  the underlying parsing bug got fixed and redeployed. Replaced with a
  `hasUsable(v)` helper (`!!v && Object.keys(v).length > 0`) used by all four
  master caches. TRAP: after fixing a "the cached data is wrong" bug in this
  function, a fresh sync run is NOT enough to prove the fix worked — the
  cache-age check only looks at `fetched_at` (24h), not at whether the data
  it's reusing is actually usable, so a bad cache written before the fix can
  silently survive it. Confirm by checking what the actual function/menu
  names resolved to for a known test event AFTER a resync, not just that the
  sync ran without error.

- 2026-12-22 Find duplicates modal (DishLibrary) redesigned on all sizes, display only:
  stat pills became icon tiles (.dl-ddstat-ico/-n/-l; phone hides the icon), the
  unlabelled progress strip got a "x/y reviewed · %" label + role=progressbar, the
  body got a top divider, each group card an icon by c.reason text + count chip, and
  Hindi moved under the dish name inside .dl-ddr-name. No handler/state changes.
  All three DishLibrary dialogs (Find duplicates, New dish, Merge/Rename) now render
  KitchenUI ModalWatermark (leaves + toque) like the Dashboard dialogs; a page CSS
  rule lifts every non-aria-hidden child of .dl-mcard to z-index 1 above it.

- 2026-12-22 Dish library phone cards: the Status / Sections / Used in box now starts
  on the name column (grid areas ". s x x" / ". u u u", 4 columns) instead of under
  the checkbox. Status + Sections are two side-by-side cells, Used in is full width;
  each cell shows its data-label as a small sentence-case caption on top. The row
  grid has column-gap 10px, so .dl-c-sec has margin-left:-10px to touch .dl-c-st.
  Name 14.5/650, Hindi 12.5. Phone CSS only; laptop table unchanged.

- 2026-12-22 Menu > Dish library top on a phone made compact (asked: "bahut bade"):
  theme.js .mp-tabs tray now puts the icon BESIDE the label (row, 15px icon,
  min-height 38) - tray 73px -> 46px; All dishes/Sections toggle, summary card
  (numbers 18/20px), search/filter/Find duplicates/New dish (38px) shrunk in
  DishLibrary phone CSS. Table header moved up ~80px. Phone only.
  Follow-up: the phone totals card now reads as a legend - each stat label is
  sentence case with a dot in its bar colour (tile style carries --dl-tone: t.fg,
  unused on laptop), numbers neutral K.text, "Total dishes" 13px title + 21px
  number, bar 8px with min-width 6px per segment so a 3% slice is still visible.

- 2026-12-22 DishMappingModal (dish detail) phone sheet redesign: Hindi + the two
  mapping blocks are white rounded cards (phoneCard) on the ivory sheet instead of
  full-bleed strips; field labels (.dm-lbl) sentence case on phone; each input +
  button row (.dm-hrow) is one 44px height; Retire / Done equal width (.dm-foot).
  ModalWatermark added on ALL sizes (same art as Dashboard dialogs), with
  .dm-panel > :not([aria-hidden]) lifted to z-index 1. No handler changes.
  Follow-up (asked "extra info hata do, lambi lines simple"): removed the section
  picker tip and the italic "Not used in any package." line (the (0) count and the
  header chip already say it); shortened card subtitles, auto-select / alt-group /
  per-package help, placeholders and the SOP "closest match" line (all sizes; none
  had Hindi keys). Phone section picker compacted: 40px rows, list max ~5 rows.
  Follow-up 2: phone Menu section picker is a DROPDOWN - folded until the
  search box (.spp-search) is focused/tapped, list floats absolute under it
  (top:46px, shadow) with a chevron, folds after a pick (onChange) or a
  pointerdown outside (secListOpen + secPickRef in DishMappingModal; the shared
  SectionPillPicker is untouched; laptop list always open). SOP / recipe section
  pills = 2-col grid (name in span.dm-cat-n so 2-line names align). Mapping type
  = 2 equal halves; SOP/inventory picker boxes (.dm-pick/-st/.dm-plist/.dm-qty):
  dot status line, 42px rows, dashed empty hint, qty input + Link on one row.
  .dm-btn:focus outline replaced by a green :focus-visible ring (all sizes).
  Follow-up 3: Hindi row - input + globe wrapped in .dm-hin (same flex/gap, laptop
  identical); on phone the globe sits inside the field (absolute, right 4px) so the
  name has room; a disabled Save in a .dm-hrow is a clear neutral grey on phone.
- 2026-12-22 - Menu > Dish library > **Sections tab phone redesign** (DishSectionsEditor,
  phone CSS + 3 class hooks only; laptop 1366/900 pixel-identical, checked by diff).
  ROOT CAUSE of "rows sliding over the next card" on phone: a section's dish list
  (.se-scroll, maxHeight 440) and subsection list (.se-subs, maxHeight 520) were their
  own scroll boxes, and an expanded subsection card inside had another one - scroll
  inside scroll. On phone `.se-card > .se-scroll` and the Unassigned list are
  max-height:none / overflow:visible so everything scrolls with the page.
  Hover lifts (.se-card shadow, .se-btn translate, .se-select border, .se-chip, .se-row
  bg) now sit inside @media (hover:hover) - on touch a tap left them stuck.
  Header: icon tile hidden, title + Add section on a line, counts as plain text with a
  dot each (.se-hdr-warn = red "unassigned"). Search 44px; filters = 3 equal pills
  (.se-chip.is-on marks the active one). The "words in any order" tip is hidden on
  phone; .se-hint.is-live (searching or filtering) still shows the match count /
  drag-off note. Section head: grip/chevron/number/name/more, then dish count,
  subsections, SOP and the Menu Builder tab picker as 26px pills (picker was a
  full-width box). Dish rows tighter; "Add section" is a 28px dashed pill.
  TRAP: the brace-balance check pairs '...' literals - an apostrophe inside a // comment
  in the <style> block (e.g. "section's") throws it off. Note this file is LF, not CRLF.
- 2026-12-25 - Dish library: removed the intro line "All your dishes in one place..." (div.dl-intro) on every screen size, on request; its phone-only hide rule went with it. The Hindi key in translations.js is left in place (unused, harmless).
- 2026-12-25 - Menu: on laptop (>1024px) the Dish library All dishes / Sections toggle sits at the RIGHT END of the Menu tab row (one line instead of two). MenuPackagesView renders an empty #mp-tabs-end div as the last child of .mp-tabs; DishLibrary createPortal()s its .dl-viewtabs into it (useLayoutEffect finds the slot, so no jump). theme.js hides .mp-tabs-end:empty, so on other tabs and in the phone grid tray it takes no space. At <=1024px (Menu tab row scrolls sideways there) and on phone the toggle stays in DishLibrary as before. Same buttons, same setView - no logic change.
- 2026-12-25 - Dish library summary tiles compacted on laptop (summaryTile inline styles): padding 16x18 -> 10x14, icon 40 -> 32, number 26 -> 21px, label 10.5px, hint one line with ellipsis + title tooltip; grid gap 14 -> 12, margin-bottom 18 -> 14. Tile height ~102 -> 77px at 1366. Phone summary card unchanged (its CSS overrides all of these with !important).
- 2026-12-25 - Dish library laptop table (>=641px) redesigned to one line per dish, rows ~85 -> 50px: new '@media (min-width:641px)' block in DishLibrary's <style> (Hindi 1 line, status badge + SOP/store text side by side, section/package pills on one line shrinking with ellipsis + title tooltips, +N pills = .dl-more). ROOT CAUSE of a row whose columns sat out of line: DISH_TABLE_GRID_COLS used bare 'fr' tracks and each row is its own grid, so a long nowrap package pill widened its column in that row only - now minmax(0,Xfr). Header gets class dl-scroll + scrollbar-gutter:stable like the rows, so header and row columns match to the pixel. Table max-height calc(100vh - 360px) -> calc(100vh - 312px): ~8 rows visible at 1366x768 (was ~4.5). Phone cards untouched (they override grid/padding with !important; the new block is min-width only).
  Follow-up (same day, "list niche tak kro jahan tk sidebar hai"): the guessed calc() left a ~70px gap in the real shell (its header is taller than the harness). DishLibrary now MEASURES: a no-deps useLayoutEffect (+ resize listener) sets dlTableRef.style.maxHeight so the table bottom = .ash-sidebar bottom when docked (>1024px), else the .kh-shellscroll bottom - 24px; min 320px. Written to the DOM node, no state. The inline calc(100vh - 312px) is only the first-paint fallback; phone CSS (max-height:none !important) still wins.
- 2026-12-25 - Find duplicates modal redesign #2 (DishLibrary dedup, display only): the 4 coloured count tiles + separate bar became ONE summary strip (.dl-ddsum: dot + number + label for groups found / resolved / skipped / remaining, "x/y reviewed · %" right, one 6px bar split merged=green / skipped=amber, still role=progressbar). Each group's dishes are one bordered list (.dl-ddlist) split by hairlines instead of separately boxed rows; rows 58 -> 50px; head icon 30px; Skip/Merge 8px x 16px; header/body/footer padding trimmed. Same radio/pickDedupTarget, Skip, Merge, Close handlers. Phone: stats 2x2 grid, rows keep the radio-left wrap layout. .dl-dd-row hover is now background-only and inside @media (hover:hover).
- 2026-12-25 - Dish library Filters panel (laptop, CSS only in the min-width:641px block): each segment group shows its caption above it via the existing data-label (Status / Used in / Sections / SOP tag), segments sit in a light tray (tabBarBg), the default "All / Any ..." pick is a quiet white chip instead of solid green (colour only when a real filter is on), Dot colour options are 30px outlined chips with a small caps label. Phone sheet unchanged. Same segItem/segGroup buttons and setters.
- 2026-12-25 - Dish table alignment: at >=1440px viewport, Sections / Used in cells are a 3-slot grid (pill | pill | 34px +N) so the 2nd pill and +N line up row to row; a lone pill / "unused" spans the 2 pill slots. Below 1440 (incl. 1366 laptops with the sidebar docked) the free-width flex pills stay - slots there cut names to 3-4 letters. Section pills lost their inline 120px cap on laptop (max-width:100% !important). Hindi cell: line-height 20px + 2px top padding so Devanagari sits level with the English name; checkbox cells are flex-centred.
- 2026-12-25 - Dish detail modal (DishMappingModal) LAPTOP redesign, layout only: Hindi is now a card like the other two (deskCard, padding 20) so every label/field starts at one x; the two mapping cards sit side by side from 900px (.dm-cols wrapper div + '@media (min-width:900px) .dm-panel:not(.is-sheet) .dm-cols' grid; stacked below 900 and on phone). Card heads get a hairline under them. Laptop CSS (.dm-panel:not(.is-sheet)): every field and the button beside it is 42px (.dm-in, .dm-hrow/.dm-hin/.dm-qty buttons; globe a 42px square), the shared SectionPillPicker's search/list restyled to match the SOP/inventory pickers (scoped, other screens untouched), Mapping type = 2 equal halves full width. Phone sheet unchanged.
- 2026-12-25 - Sections tab (DishSectionsEditor) LAPTOP redesign, layout only: the section cards now sit in one bordered panel (.se-list wrapper div) as hairline-divided rows instead of separate floating cards; nested max-height scroll boxes removed on laptop (the dish list / subs scroll with the page). Fixed cell widths (SOP 180, dept 190, Dishes 96, Subsections 116, more 34) so every row's pills line up; at >=1300px a column-heading strip (.se-colhead, display:none inline, shown by CSS) labels them. 641-1299px: section head is 2 lines (name + more on line 1; Dishes / Subsections / SOP / dept on line 2 indented 101px to the name x) via flex order + a ::after flex-basis:100% break; SOP pill capped at 180px (ellipsis + title) so the dept picker never drops to a 3rd line. Header card/search/chips compacted. Phone (<=640) unchanged - .se-list has no phone CSS.
- 2026-12-25 - Sections tab laptop: an expanded section was hard to tell from a closed one once all sections became flat rows. The card now gets an 'is-open' class (className only, from the existing isExpanded) and laptop CSS gives the open block a 4px brand bar down its left edge (::before on the top-level card, covers head + dishes + subsections), a brandBg head with a brandBorder line under it, brand-coloured bold name and chevron, a white number badge, and a 2px brandBorder line where the next section starts. An open subsection gets the lighter brandSoft head. Phone unchanged.
- 2026-12-25 - Sections tab: removed the idle search tip ("Words can be in any order - e.g. paneer tikka finds Tikka Paneer") on user request. The .se-hint span stays and still shows the live match counts while searching and "Drag-reorder is off while filtering" when a filter chip is on; when idle it is empty. Word-order-free search itself is unchanged.
- 2026-12-25 - Sections tab laptop: search box and the All / With dishes / Empty chips now share one row (.se-sbar flex, .se-sbox flex:0 1 400px min 260, search 40px tall; .se-chips flex:1 1 300px with 3px top padding so chip centres match the 40px box). align-items:flex-start on purpose - the live hint ("2 sections - 5 dishes match...") lives inside .se-chips and wraps under the chips on narrow laptops; with center alignment that wrap pushed the search box down. Phone unchanged.
- 2026-12-25 - Menu > Pricing: the Add-on pricing / Package budgets toggle (PricingConfigView) now portals into MenuPackagesView's #mp-tabs-end slot on laptop (>1024px, useIsMobile false), the same way DishLibrary's All dishes / Sections toggle does, so it sits at the right end of the Dish library / Pricing / Reports tab row. <=1024 and phone: inline as before. The hooks sit above the !isAdmin early return. Same buttons, same setMode.
- 2026-12-25 - Menu > Pricing (PricingConfigView) add-on price sheet redesign, layout only (same inputs, toggles, save functions). Section cards (Chip) are now rows - name left, price + basis toggle right - inside one white .pc-list panel per block; rows are a grid repeat(auto-fill,minmax(min(100%,360px),1fr)) with hairline dividers (.pc-list-in has margin:-1px 0 0 -1px to hide the outer edge lines). Groups (.pc-group) = same panel with a .pc-ghead bar (collapse, name, count pill, the parent section's own price). PriceInput is one bordered box with the rupee sign inside (.pc-price, focus ring via :focus-within), 0/empty values faded (.is-zero, from draft), spinners hidden. The '/pax'/'flat' word after the box (.pc-unit) is hidden by CSS because the /PAX-FLAT toggle right beside it says the same; element still rendered. RatioInput box widened 54->64 (was clipping '100' as '10('). Phone: group header wraps, name on line 1, price under it. CSS lives in PC_CSS in the same file.
- 2026-12-25 - Menu > Reports and Analysis (MenuPackagesReportsView) redesign, display only (same filters, click-to-filter, Show more, Compute, FY stepper, search, overlay). Hero bar palette swapped to the dataviz skill's validated default slots (blue #257de0, orange #f47230, aqua #00b894, yellow #f2a600, magenta #ee7fac; Other stays K.idle) - the old brand-derived set FAILED the validator (sage + dark green below the chroma floor, sage vs gold below the normal-vision floor). In-segment % labels use PKG_HERO_INK per slot (white only on blue/Other) and hide on phone below 13%. Package list is now a table (.mpr-prow grid with column headings; swatch + bar in the package's own hero colour, grey past the top 5). Movers: centred diverging bar with -removed / +added under it, 3x2 grid (6 in a row >=1600px, 2x3 phone). Section churn (revised same day): .mpr-srow grid name | removed count | diverging bar (.mpr-s-bar, two .mpr-half with a <b> bar each, % of maxVal) | added count | net pill; counts in fixed 76px columns instead of at the bar ends, header row is sticky inside the 460px scroll box and its swatches act as the legend on laptop (the bottom legend .mpr-slegend now shows on phone only, where the headings are hidden). Phone grid areas "n n t" / "r b a". KPI tiles compacted via .mpr-kpis CSS over KStat (phone: 3-up / 2x2). Known pre-existing: clicking one package filters the data, so the hero recolours it slot 1 (blue) - colour is by rank within the filtered set.
- 2026-12-26 - Reports and Analysis: removed the section-churn panel footnote ("Rows sorted by total change ... same data-quality rule as the rest of this report.") on user request. Display only; sort order, scale and the Not diffable count are unchanged. The text existed only in MenuPackagesReportsView (no translation key).
- 2026-12-26 - Reports and Analysis > Functions: the All venues / All sales people native <select>s became ReportSelect (new src/components/ReportSelect.jsx): trigger matches ReportDateRangeCalendar's button (+ building / users icon, blue tint when a filter is set), list portalled to body (KPanel overflow:hidden), search box once there are 8+ options, tick on the current choice, arrow/Home/End/Enter/Escape, outside tap closes. Same values and setters (setVenue / setSalesKey, 'all' = no filter). On touch (pointer:coarse) rows are 42px and the search box is NOT auto-focused (would pop the keyboard). Option rows need boxSizing border-box or minHeight + padding renders 46px. Icon 'check' is the circled tick - use 'tick' for a bare check mark. The now-unused fieldStyle() helper was deleted.
- 2026-12-26 - Menu > Pricing, dept config cards (Glassware, Bartender Ratio, count configs...): layout only, same IncludedToggle / RatioInput / PriceInput / ModeToggle and save handlers. Cards sit in a .pc-cfgs grid (2 side by side when each can be >=600px), CardShell got optional count + className, each card's options are a white .pc-list of .pc-orow rows with the controls in one .pc-octl cluster (Included/Add-on fixed 94px so price boxes line up). Phone: .pc-octl is display:contents and a ::after flex-basis:100% line break (order 1) puts name + Included on line 1 and ratio / price / basis (order 2) on line 2. The empty catalogue Placeholder renders compact (one-line dashed notice, .pc-note) when the dept has configs below it; a dept with neither still gets the big placeholder. Included tick icon is now 'tick'. Harness note: the stub supabase must pass the eq-filter flag through its apply() trap too, or every dept shows the kitchen sections.
- 2026-12-26 - Menu > Pricing config cards, round 2: .pc-cfgs is now CSS multi-column masonry (column-width 560px, column-count 2, cards break-inside:avoid) instead of a grid, so a short card (Hostesses, Carving Style) no longer leaves a hole beside a tall one; one column below ~1150px of content width. Cards fill column 1 top-down, then column 2. New smallSec: a dept with 1-4 plain sections (no subsections) AND its own configs renders its section card as the first card inside the masonry (.pc-list-in.is-col, one row per section, same Chip + save handlers) instead of the full-width, mostly empty panel; bigger catalogues (Kitchen) keep the full-width card.
- 2026-12-26 - Menu > Pricing dept tabs (Kitchen ... Transport) on phone (<=640px): one horizontally swipeable strip (.pc-depts: nowrap, overflow-x auto, hidden scrollbar, margin 0 -12px to bleed to the screen edge = .pc-root's 12px phone padding, so a cut-off tab shows there is more) instead of three wrapped rows. Tapping a tab also scrollIntoView({inline:'nearest'}) so the picked one is fully visible. Buttons got aria-pressed. Laptop unchanged.
- 2026-12-26 - Reports and Analysis > Functions panel, phone (<=640px), CSS + classNames only (same table, same onClick/openEvent, paging, Load menu changes, filters). Header: KPanel's right slot is made full width via 'div:has(> .mpr-fnav)' so Load menu changes sits left and the pager right; the word Page is hidden on phone (.mpr-fpage-w) so '1 / 9' never wraps at 360. Filters (.mpr-fbar) become a 2-col grid: date full width, venue | sales person, package chip + search full width. Table (.mpr-ftab): thead hidden, each tr.mpr-frow is display:grid with areas 'g g x' / 'v k k' / 's q q' (guest + pax / venue + package / sales person + data quality), pax gets a phone-only ' pax' unit (.mpr-unit-ph). Laptop table untouched (rows stay table-row).
- 2026-12-26 - Functions phone cards, alignment pass: the 3rd grid column is a fixed 76px (was auto, so its width followed the pax text and the package column started at a different x on every card); the panel header gets 14px padding on phone via 'div:has(> div > .mpr-fnav)' so the title, Load menu changes, filters, date headers and card text share one 14px left edge (KPanel's own 20px is untouched everywhere else).

- 2026-12-26 — Reports > Functions detail overlay (EventReportOverlay in MenuPackagesReportsView.jsx) redesigned, display only: icon meta row (date/venue/pax/sales), a summary band (tier pill + package + total +added/−removed summed from the same diff), changed sections grouped under 'Package sections' and 'Outside the package' (the lib's 'Outside the package: ' label prefix is stripped for display only), dishes as +/− chips (removed = strikethrough), notices for not-initialised/loading/failed/unsectioned. Laptop = centred dialog with max-height 90vh and only the body scrolling; phone (<=640) = bottom sheet (.mpr-ov* classes in MPR_CSS). Added Esc-to-close; backdrop click and X still close. Same data and conditions as before.
- 2026-12-26 — Function detail overlay: second pass adds brand design (brand-gradient header, guest-initial avatar tile, meta as pills, package card with tier pill, three stat tiles +added/−removed/sections — removed shows '0' not '−0', section icon tiles, outside-package group in amber/warn tone). Removed the section-churn panel's 'Package/menu section, not SOP — …' description line (KPI row padding now 16px 20px). ReportDateRangeCalendar: the portalled popover is now clamped inside the viewport (left = clamp(8, anchor, innerWidth-outer-8), width shrinks below 336px viewports) — on a phone the right-aligned popover under the mid-screen section-churn button opened off the left edge. Laptop placement unchanged.
- 2026-12-26 — Function detail overlay third pass (user: long sections were a wall of red struck-through chips): one summary card (package + tier pill + total +added/−removed/sections + a green/red split bar), a sticky All/Added/Removed segmented filter (only when both kinds exist; filters which sections and chip groups show, group-head counts follow it — view state only), each section splits into Added / Removed sub-groups, removed chips are neutral (no strikethrough, red − marker), lists over 10 fold to 8 with '+N more' / 'Show less' (OvChips local state). Header meta is icon+text (no pills) to save height on phone.
- 2026-12-26 — Phone app-bar headings (Menu: MenuPackagesView #mp-hdr-slot portal; Kitchen Hub: KitchenHub kh-mbar-title portal) were flat title + grey line. Now: a 38px brand-green badge (hdrBadge/hdrBadgeIcon, same as the .ash-plate badge other screens already show) with the screen icon (fileText / chefHat, matching NAV_ICON), and the subtitle as a brandBg pill with an icon (open Menu tab's icon + name; calendar + today's date on Kitchen). Inline styles only, phone-only (the slots are hidden above 640px).
- 2026-12-26 — Pricing: removed the 'Charged per pax when a dish from this section is added as an extra beyond the package.' line from both section cards (the big per-section card and the small folded-in one). The big card gets an 8px spacer under its header so the list does not sit 4px under it.
- 2026-12-26 — Transport (TransportDispatch.jsx) phone layout, display only, via TD_PHONE_CSS (<=640px) + td-* classNames: Today's Plan/Fleet as one two-half tray; KPI tiles 3+2 (fleet/total/today, then dishes/vehicles) instead of five full-width rows; event summary = small date tile beside name+venue with time/pax/package and dishes/vehicles rows full width under it (.td-evinfo display:contents); dispatch/ready cards tighter; assignment row hides the decorative truck icon so the plate number shows; station 'Assign truck' picker drops to its own full-width line; vehicle form fields 16px. Page height at 390: 3230 -> 2463px. Laptop identical (2096px).
- 2026-12-26 — BUG FIXED (all brand-plate screens on phone): theme.js's Kitchen Hub phone rule '#kh-hdr-slot { flex: 1 1 auto }' also hit the EMPTY #kh-hdr-slot that App.jsx renders inside every other screen's .ash-plate, so that empty slot took half the plate and squeezed the title/date/event into a ~118px column (Transport header wrapped to 6 lines). Scoped to '.ash-hdrrow > #kh-hdr-slot' (only Kitchen's slot is a direct child of the row). Plus a <=640px block that puts the plate's date and live-function lines one per line with ellipsis and hides the '·' between them.
- 2026-12-27 — Transport > Fleet tab redesigned (display only): header with brand truck tile, same 'N vehicles, M active today' line, status-count pills (from the same getVehicleLocation the cards use), brand-green Add Vehicle (was blue C palette). Cards: the vehicle's own stored emoji (veh.icon) in a tile tinted by type (VEH_TYPE: dry green / cold blue / quick amber), plate + status pill with dot (vehStatusTone), type label + note, route inset (base -> destination, driver, time), Edit/Delete as real icon buttons (the old ✏/🗑 glyphs rendered as broken bars). Dropped the 3px coloured left stripe. Add/Edit Vehicle dialog restyled in the warm theme; Save is disabled while the name is empty (saveVehicle already returned early then). Empty-fleet message added.

### 27 Dec — Transport: in-app dialogs + hovers (TransportDispatch.jsx)
- Every native alert()/confirm() on the Transport screen is now one KModal driven by a `dlg` state (null = closed; a message with no onConfirm shows a single OK). Fleet Delete, the vehicle-swap "also assigned today" confirm, addVehicle's double-book loop and all save/delete error messages go through it. Outcomes are unchanged: the select snaps back first and only swaps on Assign here; the addVehicle loop asks about each busy vehicle in turn, "Next vehicle"/X/Esc moves to the next, after the last nothing is added (same as the old confirm loop).
- Hovers live in TD_HOVER_CSS (rendered with TD_PHONE_CSS): lift on .td-kpi/.td-vcard, red fill on .td-del (Fleet delete + remove-assignment), .td-dish/.td-stcol/.td-press feedback, brand focus ring on the vehicle form. Lift/fill only inside @media (hover:hover); reduced-motion turns transitions off.
- Harness check: with the stub fixed, Fleet starts EMPTY in the harness (dbLoad returns nothing) — seed vehicles through the Add Vehicle form, never expect real plates. If real plates appear, the stub is leaking.
- Fleet status pills ("2 Planning", "7 At Base") are now buttons (.td-fpill, aria-pressed): tap = show only that status, tap again or "Show all" = everything. Display-only fleetFilter state, nothing written. fleetFilterOn falls back to show-all when no vehicle has that status any more (realtime change), so the grid never goes blank.
- Fleet header: truck tile + "Fleet Management" title + "N vehicles, M active today" line REMOVED on the user's request (27 Dec). Row is now status-filter pills (left) + Add Vehicle (marginLeft:auto, right). Do not re-add the title.
- Fleet on phone (TD_PHONE_CSS, <=640px): .td-vcard becomes a 2-col grid — .td-vtop (tile 40px, plate, status, type, one-line ellipsis note) spans the top; .td-vroute (left) and .td-vact (right, 40x40 icon buttons; Edit label .td-vedit-lbl hidden, button has aria-label "Edit <plate>") share row 2. Card height ~205 -> ~118-163px. Laptop untouched.
- Fleet on phone is now TWO cards per row (replaces the 1-col compact grid above): .td-vtop is a grid with areas tile/stat, name, type, note (inner divs display:contents); note and .td-vdest clamp to 2 lines (title attr has full text); .td-vact pinned with margin-top:auto, two equal 36-40px icon buttons. Verified at 390 and 360: no overflow, buttons line up per row.
- Fleet card actions restyled (both sizes): Edit = white, brandBorder, brand ink, bold, labelled; Delete = white neutral square with red icon, red fill only on hover (td-del) or press (phone). Phone: hairline above the action row, Edit flex:1 with label, Delete 40x40.
- Transport phone header (27 Dec): App.jsx adds .ash-hdrrow-app to the admin header row when screen==="transport"; theme.js (<=640px) turns the .ash-plate card into the flat Menu/Kitchen-style app bar (38px badge, 21px title, date as brandBg pill, event line under it, hairline below). .td-tabs now matches Menu's .mp-tabs tray (3px inset, 38px tabs, tabActiveBg). Section-tablet shell (staff login) not changed. Harness mktd.sh mock header carries the class too.
- Ready for Transport card redesigned (27 Dec): utensils in a 32px brandBg tile, bold "N/M ready", event-wide progress bar (readyPct, clamped 100); station pills -> .td-sttile tiles (emoji tile, name, sent/total + thin bar in station colour, green + check when allDone, same toggleSecOpen onClick, "not on current menu" kept), auto-fill 190px grid on laptop, 2 per row on phone; notice box .td-readynote: clock row for "Nothing sent yet", flame row for "Still cooking: ..." with the station emojis under it.

- 2026-12-27 Transport > Dispatch Plan: the slot vehicle <select> is now a custom VehiclePicker (TransportDispatch.jsx, portalled list: type tile, name, type, "in slot N" disabled row, "also on X today" amber row + Busy chip, Free chip, tick on current; arrows/Enter/Esc; outside tap closes). onPick = the old onChange body minus the e.target.value snap-backs; the busy-today confirm dialog and doSwap are unchanged. The picker sits on its own full-width row (order:9, flex-basis 100%) under "N · truck · VEHICLE · status · X" because inline it got squeezed to "Dl" on laptop. Playwright refuses to click aria-disabled rows: use click({force:true}) in tests.
- 2026-12-27 Dispatch Plan assignment card redesigned: white card, brand number badge, status pill with dot (classes td-asgnno/td-asgntruck/td-asgnlbl/td-asgnst; phone CSS now targets these classes, not nth-child), a 4-step journey bar (Loaded/Dispatched/At Venue/Unloaded, display only from asgn.status), icon labels, route row. The next-step button (Mark Loaded/Dispatch Now/...) and Challan now sit side by side in .td-asgnact (grid 1.45fr/1fr, 44px tall); "Complete" chip takes the left cell once Unloaded; the driver warning sits above the row. Grid min is now minmax(min(100%,320px),1fr) because at 280 the Challan label truncated to "Ch...".
- 2026-12-30 — Kitchen tracking: temporary per-dish Start/End simplification. `SIMPLE_TRACKING` (src/components/EventDayTab.jsx, exported alongside `SEQUENTIAL_STEPS`, imported into KitchenHub.jsx) replaces per-step Start/Done/Undo + countdown timers with one Start Cooking/Start Prep button and one End/Mark-done button per dish, writing only `dishStartedAt`/`dishCompletedAt` (+ existing `ready`/`completed`/`mesaDone`). Flip the one const back to `false` to fully restore per-step tracking — verified live this is a genuine one-line revert. Event Day's store-collection gate (`secStoreDone`) and Prep Day's section store-collection gate (`ssReadD1(sec).end`) are both preserved as-is. Prep Day's large (phone-sheet) and compact (admin-grid) variants are folded through one shared `renderPrepMarkDoneBlock` (KitchenHub.jsx, near `renderPrepSteps`) — this also fixes a pre-existing bug where the compact variant had NO step-completion gate at all on its Mark-prep-done button, unlike the large variant; both now consistently require `allSD`/`ssDone` regardless of which variant is on screen, even after the flag is later turned off.
  When SIMPLE_TRACKING is on, per-step `manual`/`starts` data is never written, so anything that used to compute "progress" from it (EventDayTab's "No D-1 prep"/"Prep done" pill — `prepped`; KitchenHub's compact Prep Day card's step-count subtitle/status pill — `stepDoneCount`/`anyRunningRow`) needs its own `SIMPLE_TRACKING` branch keyed off `dishStartedAt`, same as `stepsComplete`/`stepsLabel` already were — otherwise those stay permanently stuck showing no progress while a dish is actively being cooked/prepped. DeptView.jsx's Kitchen Tasks readiness % jumping 0->100 instead of showing partial progress is a known, accepted trade-off (not a bug) — the user explicitly approved this during planning.

- 2026-12-30 — Day Sheet showed "0 dishes"/"No SOP-mapped dishes" for a function whose Items tab had never been opened (e.g. a brand-new test booking with a package already assigned). `daySheetMenuArr` (KitchenHub.jsx) sourced dish membership from `event_items` only, which stays empty until that tab is opened at least once — `events.menu` (the Kitchen-only mirror) already had the dishes the whole time. Root cause is intentional, documented architecture: Day Sheet was deliberately switched to `event_items`-only in an earlier session (see the "Tanya Ahlawat" comment a few lines above `daySheetMenuArr`) because `events.menu` can disagree with real per-dish section reassignments made in Menu Builder. Fix is a **per-function fallback**, not a reversion: `daySheetMenuArr` now falls back to `menuArr(ev)` (the mirror) only for a function with literally zero `event_items` rows; the moment a function has ANY real `event_items` rows, it keeps trusting them exclusively, so the original bug fix stays intact for every customized function. Gated on `daySheetDishesByEvent !== null` (don't fall back while the event_items fetch is still loading) AND a new `daySheetDishesByEventFailed` flag (don't fall back on a fetch *error* either — that would silently look identical to "genuinely zero rows" and re-expose the mirror-disagreement bug for the whole day with no visible sign anything failed). Caught by adversarial review before push, not by the first implementation.
- 2026-12-30 — Same bug, same fix, second call site: Service Manpower Plan's "Menu by Section" print (`src/utils/useMenuSectionCategoryData.js`, feeds `MenuSectionChecklistPrint.jsx`) also read dish names from `event_items` only, so it printed "Nothing on this function's menu for this section" on every one of its 6 category pages for the same untouched/test functions. Fix mirrors the Day Sheet's exactly: fall back to parsing `event.menu` (the mirror, same Array-or-JSON-string handling `menuArr`/`daySheetMenuArr` use) only when `event_items` comes back with zero dish names on a **successful** fetch — a real fetch error already throws past this code into the hook's existing `.catch()` (which shows the error UI), so it can't be silently mistaken for "never opened" the way the Day Sheet's `{}`-on-error shape could. No separate error-flag plumbing needed here because this hook's error path was already structurally distinct (throw vs. a sentinel value), unlike the Day Sheet's own state-based fetch.
  Follow-up (same day, user: "i cant see the steps, i want to just start and stop, but i want to be able to see the steps at least"): added `StepsReadOnly` (EventDayTab.jsx, exported like `StepRow`) — a numbered, inert step list (title/description/CCP warning/sub-steps, no Start/Done/Undo buttons, no timers) shown above the Start/Stop control on both Event Day and Prep Day while SIMPLE_TRACKING is on. Surfaced in the same pass: KitchenHub.jsx had its OWN local `cleanStepText` that was a dead no-op stub (just `.trim()`, despite its comment claiming it strips "(15 kg / 200 PAX)"-style quantities baked into SOP text) — the real regex-stripping implementation only ever lived in EventDayTab.jsx. Deleted the stub and imported the real `cleanStepText` (now also exported from EventDayTab.jsx) instead, so Prep Day's SOP step text is cleaned consistently whichever path renders it (StepsReadOnly, renderPrepSteps/StepRow, the SOP recipe viewer, the CCP table) — this was a pre-existing bug (predates SIMPLE_TRACKING) that the new StepsReadOnly import happened to expose as an inconsistency within the same file.
  Second follow-up (2026-12-31, user: "i am getting the yield and ingredients modal in the prep-day tab tracking as well; which is dumb"): `renderPrepMarkDoneBlock`'s Mark-prep-done button called `openUsageModal(dish,dish.totalPax,true,...)` before marking the dish done — the same Yield/Weight + ingredient-usage capture Event Day's final-cooked-output flow (`onBeforeDishDone` in EventDayTab.jsx) uses, with `isPrepDay=true` so the resulting `ingredient_usage_log` row would say so. This was PRE-EXISTING behavior, unchanged by the SIMPLE_TRACKING fold-in (confirmed via `git log -L` on the button) — it only became obviously annoying once SIMPLE_TRACKING made reaching "Mark prep done" trivially fast. Removed entirely for Prep Day (unconditionally, not just under SIMPLE_TRACKING): the button now calls `setDs(...,{mesaDone:true,dishCompletedAt:Date.now()},dish)` directly, since D-1 prep quantity is rarely the dish's real final output (e.g. soaked/ground dal, not the served plate) — Event Day's own Mark Complete is untouched and still opens the modal.

- 2026-12-31 — Access Manager "Masters" tab regrouped (user: flat wrapped row of 8 subtab pills was hard to scan). First pass (pushed as `ec1c697`/`ec1c035`) added labeled header rows (USER MASTERS / KITCHEN MANPOWER / SERVICE MANPOWER) above groups of pills — user rejected this ("shit ui") and asked for genuine nested tabs "like how we have for consumption rules" instead. Replaced (pushed as `af80221`) with a true two-level nav: 4 main tabs (User Masters, Kitchen Manpower, Service Manpower, Consumption Rules) each with their own sub-tab row underneath (Consumption Rules has none at this level since `ConsumptionRulesConfig.jsx` already nests its own 2 sub-tabs internally) — mirrors that existing in-app pattern rather than inventing a new one. New `mastersGroup` state (main tab) alongside the existing `mastersSubtab` (sub-tab within a group); `selectMastersGroup(key)` picks the group's first child sub-tab (or the group's own key for `tabs:null` groups). Caught by adversarial review: re-clicking an already-active main tab unconditionally re-ran that selection, silently resetting `mastersSubtab` to the group's first child and discarding an in-progress edit elsewhere in that group — fixed with a no-op guard (`if(key===mastersGroup) return;`) at the top of `selectMastersGroup`. Masters tab labels stay English-only (pre-existing convention for this admin-only screen, not a regression).
- 2026-12-31 — Standing "Keep in mind" reminders (`service_menu_category_checklist`, admin editor `MenuSectionCategoryConfig.jsx`, print `MenuSectionChecklistPrint.jsx` via `useMenuSectionCategoryData.js`) gained a per-item `multi_check` flag (user: some items like Counter Hygiene genuinely need checking Before/During/After Service, not once). New boolean column `multi_check` (migration `20261231000000_service_menu_checklist_multi_check.sql`, default `false`, applied by the user directly — not auto-applied). Admin editor: a `3×` toggle pill per reminder row (`toggleMultiCheck`, writes straight to the row) plus a checkbox on the "Add a reminder" row for new items. The hook now carries `{label, multiCheck}` objects instead of bare label strings. Print view splits reminders into a plain "Check Once" list and a "Check 3 Times — Before, During & After Service" table (one row per multi-check item, 3 empty checkbox columns) — when NO reminder in a bucket is multi-check, renders exactly as before (no grouping headers), so buckets that haven't used the feature see no visual change. Verified live: toggled "Counter Hygiene and Cleanliness" (Chaat bucket) on in the admin editor, confirmed it persisted in production, then confirmed the "Test multi" function's print correctly showed the 9 remaining Chaat reminders under "Check Once" and Counter Hygiene alone in the 3-column table. Hindi translations added for the new print-chrome strings only (print output is customer/staff-facing); the admin editor's new labels stay English-only, matching the rest of that screen.
- 2026-12-31 — FP print's Food Preference bullet (`FunctionPlanPrintView.jsx`) dropped its hardcoded "Guest preference — " label text in front of the highlighted `fp.guest_preference` span (user: "remove the word guest preference from here") — now just the highlighted free text, no prefix. Same guest-preference text also added to every Day Sheet function card (`DayDishSheetPrint.jsx`, user: "add these food preference notes in every page of the Day Sheet that is printied in the PLanning tab") — a `#CFE8FF`-highlighted, `pre-wrap` box right after the function's meta line, repeated on EVERY SOP-section page that function contributes dishes to (not just once), reading `timingByEvent[ev.id].guest_preference` (newly added to `KitchenHub.jsx`'s `timingCols` select list, which previously trimmed it out). Cost of the new box is estimated the same headroom-over-exact way as the file's existing manpower-badge breakdown text (`prefInfoFor`/`wrapLineCount`/`textWidthPx`, folded into `fnEntriesFor`'s `entry.prefInfo` and `rowCost`'s per-row `Math.max`) — `wrapLineCount` was generalized to take an explicit `font` param (default unchanged for the badge's own call site) since the note renders at the view's own 11px/13px meta-line size, not the badge's smaller 10px, and reusing the smaller font would under-count how many lines it actually wraps to. Adversarial review caught a real bug before push: `wrapLineCount` only word-wrapped on spaces, so an admin-typed guest_preference with literal `\n` line breaks (common — `FPTextArea` is a free-form multi-row textarea, e.g. "# All Main course is bite size...\n# Chat is pre plated.\n# brownie...") was estimated as far fewer lines than the `whiteSpace:"pre-wrap"` box actually renders, which could silently under-budget a function's page-chunk height. Fixed by splitting on `\n` first and summing each segment's own wrapped-line count (segments never contain `\n`, so this is a no-op for the badge's own single-line comma-joined text). Verified live on two real production functions: a single-line note ("Govt. Event by Jeetaram ji", Jan 3 2027) and a genuine 3-line `\n`-separated note ("Mr. Aman", Nov 5 2026, ODC) — both FP print (label gone) and Day Sheet (note repeats correctly across every section page, each `#`-line on its own row, all measured page-chunk heights well under the ~1047px A4 budget) rendered correctly.
