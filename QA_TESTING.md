# QA Testing — updates of 17–18 Dec 2026

**App:** Ambria FnB Operations — https://Eat-Ambria.github.io/Fnbapp/

This round has two kinds of change:

- **Sections 1–5: UI only.** Look, layout and sizing changed; no business logic, data or permissions changed, and no button or option was removed. If anything *behaves* differently from before (saves something different, a button is missing, a number is wrong), report it as a bug.
- **Section 6: behaviour fixes** (Day Sheet print, Reports and Analysis, LMS badge, dish merge, data loading). These *are* meant to change results. Check the new result is correct.

## Before you start

- Log in with your own PIN. Do not share PINs in bug reports.
- Hard refresh once (or close and reopen the app) so you get the new version.
- Test on **one phone** (Android or iPhone) **and one laptop/desktop**. A tablet is a bonus.
- **Do not confirm destructive actions on real data.** For **Reset current**, **Delete function**, **Retire dish** and **Mark as no SOP**, open the dialog and press **Cancel**. Only confirm on a test function made for QA.

## How to report a bug

For each issue send: screen name, device + browser, screen size (phone/laptop), steps, what you expected, what happened, and a screenshot.

---

## 1. Kitchen Hub — phone view (new, 18 Dec)

Open **Kitchen Hub** on a phone.

| # | Check | Expected |
|---|---|---|
| 1.1 | Top row | Menu button, then **Kitchen Hub** with today's date under it, then **Reset current** on the right — all on one line (Reset only shows for admins). |
| 1.2 | Tabs | **Event Day, Prep Day, SOPs, Planning, Analytics** all visible in one row (icon above name). Selected tab is dark green. Each tab opens its screen. |
| 1.3 | Reset current | Opens the reset dialog / function picker for the day you are on. Press **Cancel** — nothing is deleted. |
| 1.4 | D-1 banner ("No D-1 prep was done yesterday" or "x/y dishes had D-1 prep") | Heading on top, message below it, no stray "\|" line. The **×** closes it. |
| 1.5 | Function list (Combined + each function) | Names in normal case (e.g. "Pankaj Malhan", not "PANKAJ MALHAN"); time as "2:00 PM", not "14:00". **Phone:** tapping a function opens a sheet from the bottom with its name, pax/venue/time and counts (Ready / Cooking / Pending / Dishes / Pax). **×**, tapping outside, or Esc closes it. The function stays selected and Kitchen Stations below show that function. Tapping the selected function again reopens the sheet. **Tablet/laptop:** counts open under the list, and tapping again hides them (as before). |
| 1.6 | Kitchen Stations | Title, then **Overall progress** bar on its own line. Each station row shows number, station name (full, may use 2 lines), "x of y dishes cooked", status pill (**Pending / In Progress / Complete**) fully visible, and the arrow on the same line. Tapping a row opens its dishes. |
| 1.7 | SOPs → open a category | Top row shows **All Categories** (and Reset) — the "Kitchen Hub" title hides here. **All Categories** goes back. Same for **Back to Recipes** inside a recipe. |
| 1.8 | Prep Day | Function list looks the same as Event Day (normal-case names, 12-hour time). |
| 1.9 | Whole screen | No sideways scrolling; nothing cut off at the right edge. Check on a small phone too if available. |
| 1.10 | Text sizes (19 Dec) | Function names, numbers in the count tiles (Prepped / Pending / Dishes / Pax / Progress, Ready / Cooking …) and station names use one consistent, comfortable size — nothing oversized. Function details show the full menu name (may take 2 lines). A single leftover count tile stretches full width. |
| 1.11 | "Custom menu — verify" banner (phone) | Text uses the full width; **Menu built** sits under the text (admin only). Date shows like "Sun, 20 Dec", time like "10:30 AM". Press **Menu built** only on a test function — otherwise just check it opens and **Cancel**. |
| 1.12 | Prep Day layout (phone, 19 Dec) | Each function row shows two lines: "pax · time", then "venue · menu" — every row the same height, long text ends in "…". The five counts (Prepped / Pending / Dishes / Pax / Progress) sit in **one strip at the top, above Combined**, not five big cards; picking a function updates them. Each station card: icon, name and arrow on top; under the name, progress bar, % and status pill. Tapping a card still opens/closes its dishes; tapping a function still filters the stations. The selected function has a light green background with a **green bar on its left edge** (no thick line under it), and a row you tapped earlier does not stay grey (same on Event Day). The tapped tab shows no dark outline. Laptop view unchanged. |
| 1.13 | Side menu on a phone (19 Dec) | Tap the menu button (top left). The menu takes about two-thirds of the screen, not three-quarters; logo, rows and text are smaller but easy to tap. Open **Operations / Sales / Management** — every item is visible by scrolling the menu. The green artwork at the bottom no longer shows on phones. Tapping an item opens that screen and closes the menu; **<** closes it; your name opens the account menu. Tablet/laptop menu unchanged. |
| 1.14 | Dish opens in a sheet (phone, 19 Dec) | **Prep Day:** open a station, tap a dish. **Event Day:** open a station, tap a dish. On a phone the dish opens in a sheet from the bottom: photo/icon, dish name, "pax · steps", status pill, **×**. Inside: ingredients, steps, timers, **Done**, **Mark prep done** / sign-off, same as before. Start a step timer — the status in the sheet header changes live. **Prep Day ingredients** show as a list (name left, quantity right, one per line). On an iPhone the **Mark prep done** button is fully visible above the home bar after scrolling to the bottom. **×**, tapping the dark area above, or Esc closes it; the dish stays as it was. Tablet/laptop: the dish still opens inside the card (unchanged). Use a test function for **Mark prep done**. |
| 1.15 | Collect from store list (phone, 19 Dec) | **Prep Day** and **Event Day:** open a station, tap the "x / y collected" bar under **Collect from store**. On a phone the ingredient list opens in a sheet from the bottom, titled "Collect from store — [station]" with the live count. Search and sort work (Prep Day phone: two buttons **Qty ↓** / **A–Z** instead of a dropdown, plus a progress bar). Prep Day phone shows each category as a card with its own "x/y" count, and each ingredient as a row with an emoji, name + Hindi, quantity on the right and a checkbox. Tapping an ingredient (Prep Day) or its checkbox (Event Day) marks it collected (green row, ticked box) and the count in the sheet header goes up; **Mark all** works (Event Day). Nothing is cut off on the right. **×**, tapping above, or Esc closes it. **Go Collect / Done** stay on the card. Tablet/laptop: list still opens inside the card. |
| 1.16 | Prep Day dishes as tiles (phone, 19 Dec) | Open a station on Prep Day. Dishes show as small cards, **three per row**: photo/icon, name (up to 2 lines), "pax · steps", status (**Not started / In progress / Prep done**). A base-gravy dish still shows its **Base** tag. Tapping a tile opens the dish sheet. **Event Day** (open a station): dishes are the same three-per-row tiles, with **No D-1 prep / D-1 prep done** and the cook status (**Pending / Cooking / Ready** or a timer) under each. Tablet/laptop: Prep Day dishes stay as full-width rows; Event Day keeps its 3/2/1-column grid. |
| 1.17 | Prep Day "Collect from store" card (phone, 21 Dec) | Open a station on Prep Day. The **Collect from store** card is a white card: store icon, "Collect from store — [station]", "One lot for all N dishes · 30m", then a full-width blue **Go Collect ›** button and the "0 / N collected" bar. Tap **Go Collect**: the border and icon turn amber (clock icon), a full-width green **✓ Done** button and the timer show. Tap **Done**: border and icon turn green, every item is ticked (N / N). Tapping the "collected" bar still opens the list sheet. Tablet/laptop: the card looks exactly as before (▶️ Go Collect, 🏪). |
| 1.18 | Add / Edit Recipe SOP (phone, 21 Dec) | SOPs → open a category → **Add Recipe** (or edit a recipe). On a phone the form slides up from the bottom as a sheet: **Recipe details** card (Name, Sub-label, Category, Base Gravy with the tick box on the right and a short line "Tick to show it at the top of each section on Event Day and Prep Day."), then **Steps**. Each step is a card headed "Step 1" with the drag handle, **duplicate** and **delete** buttons on the right; title, instructions, then **min** and **D-1 prep** side by side, **CCP** full width, **Add sub-step** full width. Each field has a small caption on top: **Step name**, **How to do it (in Hindi)**, **Food safety check (CCP) · optional**; the time box reads "**Time** 0 min" and the D-1 box reads "**D-1 prep** / make a day before". Ticking D-1 also shows a **D-1 prep** tag next to "Step 1". Tap **Add sub-step**: a **SUB-STEPS n** heading appears and each sub-step is its own card ("1a · Sub-step" with the delete button on the right), then **Sub-step name**, **How to do it (in Hindi)**, **Time … min** and **Food safety check (CCP)**, all full width. Delete removes only that sub-step. **Cancel** and **Save recipe** stay pinned at the bottom while you scroll. Save, Cancel, ×, tapping outside, Add step / sub-step, duplicate, delete all work as before. Laptop: same modal as before (only the Base Gravy line is shorter). |
| 1.19 | Planning tab (phone, 21 Dec) | Kitchen Hub → **Planning** on a phone. Calendar header is one line: "December 2026" on the left, **‹  Today  ›** on the right (all three work). With no date picked, the grey days of the previous/next month are **not** highlighted (they used to show green). Pick a date: the date card shows **Download Day Sheet** and **Manpower Plan** side by side (two equal buttons; a long label may wrap to two lines) — both open as before. Pick a range (tap a start day, then an end day): **Reset to 1 day** is a full-width button with an undo icon and goes back to the first day. Below it, **Combined — all functions** shows functions / pax / dishes in three equal boxes, and the functions are one list panel (venue colour on the left, name with the venue code on the right, time · pax · dishes, venue). On a laptop, tapping a function selects it (green outline) and the summary below shows that function; tapping again unselects. On a phone, tapping a function selects it and opens a bottom sheet: time / pax / dishes, venue, the four planning counts, the menu (first 12 dishes, "+N more" shows all), and **Plan this function** (closes and scrolls to the summary), **View breakdown** (opens the ordering sheet) and **Unselect** (clears the selection). The X, tapping outside and Esc close it and keep the function selected. **View breakdown** (Ingredient Ordering Sheet) on a phone opens as a bottom sheet in the green kitchen colours with no sideways scrolling: the six yield pills sit in one row, then search, then the ingredient categories (Vegetable & Fruit, Dairy, Grocery…), folded by default; tap one to open it. Each category bar shows its icon (🥬 🥛 🍗 🛒). Each ingredient shows its name and total (with unit) on the first line, then a box with one line per section that uses it ("🔥 Indian Tandoor   78 gm"); every number sits in one column under the total. Tapping the name shows Used in; tapping a section line shows Used in · section with the quantity box, Save and Reset to original. **Move…** (always under the box) opens a menu with the ingredient name, the current category (ticked, "Current category") and the other categories with their icons; picking one moves the ingredient there. Searching opens every category with a match. Tapping outside a popup closes it. On a laptop the sheet is the same table as before. In the Yield Adjustment card on a phone, **Accept all suggestions** and **Clear overrides** sit side by side (two equal buttons) with "Auto-saves on blur" under them; both still ask before changing anything, now in the app's own dialog (not the browser's "localhost says" box): "Accept all suggestions?" (Cancel / Accept all), "Clear overrides?" (Cancel / Clear overrides), and "Nothing to accept" / "Nothing to clear" with OK. The ordering sheet's Reset to original asks the same way. On a phone the Yield card shows the live % on its title line, the six presets in one row, and the typed % and Reset side by side. The summary card above it shows its four counts in one row of small tiles. A section tile's modal (e.g. Base Gravies) opens as a bottom sheet where each dish is a small white card: name, note and its Auto / pinned chip stacked on the left, the kg box on the right with "kg" inside it (and the Pieces box under it for dishes counted in pieces); a pinned dish's card is tinted green; the section tiles themselves show on a phone as one list (icon, section name with its auto / pinned / no-yield chips, dish count and an arrow, and a thin bar: green = ready, light orange = no yield); tapping a row opens its sheet; typing a kg value and leaving the box still saves it. Pick a function or Combined: the summary shows the 4 counts (auto-planned / overrides / from store / unmapped) in a 2×2 grid and a full-width **View breakdown**. **Yield Adjustment** no longer sticks to the top while scrolling; presets 90–150%, the number box and Reset sit in a 4-column grid; Accept all suggestions / Clear overrides / Apply are full width. Sections show as 2-per-row tiles; tapping one opens its dish table as before. Tablet/laptop: same as before (only the month-grey-days fix applies there too). Section sheet cards: a thin colour strip on the left edge (green = auto, dark green = pinned, amber = no base yield), the kg box is a soft green well that turns white with a ring while typing, a small › after a dish name means tapping it opens its ingredients, and the Auto / Pinned chip has a dot. Sections on a phone show three tiles per row: icon and (count) › on top, the name (up to 2 lines) under them, then the auto / pinned / no yield chips, and a thin ready bar along the bottom of each tile; tapping a tile opens that section sheet. |
| 1.20 | Scrolling + timers (21 Dec) | On a phone, scroll **Planning**, **SOPs** (also the Add Recipe form) and **Analytics** — no small freeze every second. Timers still run: start **Go Collect** on Prep Day (or a dish timer on Event Day), watch the seconds count, switch to Planning for a few seconds and come back — the timer shows the full elapsed time straight away and keeps counting. Overtime siren on Prep Day / Event Day works as before. |
| 1.21 | Edit / New Function form on iPhone (21 Dec) | Dashboard → tap a function (or **Add Event**) on an **iPhone**. The form fits the screen: no blank strip on the left, **Date**, **Total pax** and **Save changes** fully visible. Try dragging the form sideways — it must not move. Tap **Date**: the iPhone date picker opens and the picked date saves as before. |
| 1.22 | Analytics tab (phone, 21 Dec) | Kitchen Hub → **Analytics** on a phone (360 and 390 wide). Calendar header is one line: "December 2026" on the left, **‹  Today  ›** on the right, nothing cut off; the venue key (AP, AE, MKT, AR, ODC, AM, Tracked) is one line under it (swipe sideways if it does not fit). Day cells are shorter with the date centred and venue dots under it; tap a date → its functions list updates right under the calendar (the separate date card with the day name, date and "N functions" is not shown on a phone; laptop still has it). Functions are one list panel (venue colour strip, pax, dishes, tracked chip, venue, code, ›); tap one → it highlights, the numbers below change, and a sheet slides up with that function: pax / dishes / tracked tiles, venue, Kitchen progress (X / Y dishes done, bar, done · in progress · not started), Timing tiles (when logged) and its sections (tap a section → its dish sheet opens on top); **View full analytics** closes the sheet and scrolls to the summary, **Close** / × / tapping outside closes it. On a laptop a click only selects, as before. A date with no functions shows only "No events on this date" and the empty analytics box (no stray line). Summary: tick icon beside "X / Y Dishes done" with its bar, and the timing stats as equal tiles in one row. **Dishes by Section** is one list panel: icon, name, done / in progress / not started, a ›, the progress bar and the steps-timed pill. Tap a section → its sheet slides up from the bottom: each dish a card with a coloured left strip (green done, amber in progress, grey not started); tap a dish with data → its steps open and the arrow turns; **Close** is full width. Tablet/laptop: unchanged. |
| 1.23 | Event Day collect card (phone, 21 Dec) | Kitchen Hub → **Event Day** on a phone (360 and 390 wide) → tap a station to open it. The **Collect from store — <station>** card: the full title is readable (wraps to two lines, never cut with …); "One lot for all N dishes · 30m" sits under it with **▶ Go Collect** on its right instead of on a row of its own. Tap Go Collect → the button becomes **Done** in the same place and the timer bar shows under it. Tap Done → the card turns green with no button. The "N of M collected" strip: the count on top (not cut), the bar with % and "· TARGET x KG" under it; when everything is collected it reads "All collected · M" with the target under it. Tapping the strip opens the ingredient list sheet as before. If the station is fully cooked, **Send to transport** is a full-width button on its own row. Tablet/laptop: unchanged. |
| 1.24 | Dish tiles show the full name (phone, 21 Dec) | On a phone, open a station in **Event Day** and in **Prep Day** whose dishes have long names (e.g. "Corn and Sweet Pepper Salad", "Macaroni with trio Pepper Sauce", "White Sauce (Base)"). Every tile shows the whole name — no "…" — and the "🥘 Base" badge of a base gravy is fully visible (it drops under the name if needed). Tiles in a row are the same height and their pills (No D-1 prep / Pending, Not started) line up along the bottom. Tablet/laptop: unchanged. |
| 1.25 | Kitchen Hub sidebar button (laptop, 21 Dec) | On a laptop, open **Kitchen Hub** and close the sidebar. The sidebar button is no longer alone on its own row above the tabs: it sits at the start of the tab row, left of **Event Day**, as a round pill the same height as the tabs, and the page starts higher (no empty band at the top). Click it → the sidebar opens; close the sidebar again → the button comes back in the same place. Check at full screen and with the window narrowed (~900px). SOPs → open a category: "All Categories" / "Back to Recipes" shows on the row above the tabs with the round sidebar button beside it, as before. Phone: unchanged. |
| 1.26 | Planning calendar size (laptop, 21 Dec) | On a laptop open Kitchen Hub → **Planning** with no date picked. The calendar fills the whole width (no empty column on the right), each day is taller, and a day shows up to **two** function names before "+N more". Click a date → the day card and its functions appear on the right and the calendar narrows beside them, as before; click the same date again → the calendar goes back to full width. Phone: unchanged (dots, no names). |
| 1.27 | Install app (PWA, 21 Dec) | **Android Chrome / laptop Chrome**: open the site in the browser (not the installed app). The login screen shows **Install app on this device** under Sign In, and the account menu (bottom of the sidebar) shows **Install app** between Reset PIN and Sign out. Tap it → Chrome's own install dialog → Install → the app icon is added and the button disappears. **iPhone Safari**: the same button opens a sheet with 3 steps (Share → Add to Home Screen → Add); Got it / X / Esc close it. **Already installed** (opened from the home-screen icon): no Install button anywhere. Hindi mode shows the Hindi labels. Internet is still required — no offline mode, on purpose. |
| 1.28 | Dish Library on phone (21 Dec) | Phone: Menu → **Dish library** → All dishes. The All dishes / Sections switch sits on the right. Each dish is a card: checkbox, veg dot + **full dish name**, Hindi under it, then a soft grey box with three lined-up rows - **Status** (pill + SOP/store text), **Sections**, **Used in** - labels in one column, values in the next, same text size. Tap the card → dish details; tap the dot → veg/non-veg/egg cycles (admin); tap a package pill → jumps to that package; **...** → Edit mapping / Deactivate. Tick cards → the bulk bar (Merge/Rename, Auto-Hindi, Retire unused, Clear) works as before. Toolbar: search full width, Filters + eye on one line, Find duplicates + New dish side by side; the Filters panel fits the screen. No sideways scrolling. Laptop: unchanged table. |
| 1.29 | Menu header + tabs on phone (21 Dec) | Phone: open **Menu**. Beside the menu button: **Menu** with the open tab's name under it (changes when you switch tab, and stays on screen while you scroll). Below: one tray with every tab visible - icon over label (Dish library / Pricing / Reports and Analysis; Kanishk/Pratik also see Packages) - no sideways scrolling, nothing cut off. Tapping a tab opens it as before. Scroll down: the app bar has a thin line under it and the page slides under that line - nothing runs into the title. Dish library's intro line ("All your dishes in one place...") is hidden on a phone (asked for; still shown on laptop). Its 4 count tiles are one card: **Total dishes** with the number on the right, a coloured bar under it (green SOP / teal Inventory / red Unmapped, in proportion), then SOP mapped / Inventory / Unmapped side by side with number + % - no wrapping at 360px, English or Hindi (icons and the one-line hints are laptop-only). Laptop/tablet: unchanged. |
| 1.30 | Dish library search + filters on phone (21 Dec) | Phone: search, the round **Filters** button and the eye sit on **one line** (Find duplicates + New dish below). Tap Filters -> a **bottom sheet** opens over the list (the list does not move): title "Filters" with "N / total dishes", then Status, Used in, Sections, SOP tag and Dot colour, each a name over small chips (chosen chip highlighted; Unmapped stays red). Pick filters -> the footer button reads **Show N dishes**; tap it -> sheet closes, list filtered, a count badge on the Filters button. **Clear filters** in the footer resets all (sheet stays open). X, Esc and tapping the dimmed area close it. The eye button is gone from the phone toolbar: at the bottom of the sheet a **Show retired dishes** switch does the same job (on -> retired dishes appear faded with "(retired)", the Filters badge counts it; Clear filters also turns it off). Laptop: unchanged (inline panel, "Filters" text + chevron, joined pill groups, eye button still in the toolbar). |
| 1.31 | Dish library Sections tab on phone (21 Dec) | Phone: Menu > Dish library > **Sections**. Top card: Dish catalogue + **Add section** on one line, counts under it. Search box shows the whole placeholder (no `/` hint on phone). Each section card: grip, arrow, number, name and **...** on one line; SOP / dish count / subsection pills under it; the **Kitchen tab** picker full width under those. Open a section: each dish shows its full name (no "Dahi Bhalla..." cut), **+ Add section** under the name - tap it, the section list opens fully on screen. Drag, select, diet dot, ... menu, rename, merge, delete, Add section dialog all work as before. Laptop/tablet: unchanged. |
| 1.32 | Dish library dialogs + dish cards on phone (21 Dec) | Phone: **Find duplicates**, **New dish** and **Merge/Rename** (select 2 dishes > Merge) open from the bottom with a grab handle. Find duplicates: the 4 counts sit in one row; every dish name is on its own full line with KEEP / type / Hindi / pkgs under it; picking another radio changes the Merge button text. Merge/Rename has a proper header, round close, readable text (also on laptop - it was the one dialog still in 11px text). Tap a dish: in its sheet the Menu section list has big tap rows, 20px tick boxes and a round arrow for subsections. Dish cards: the Status / Sections / Used in box runs the full card width with small uppercase labels. Laptop/tablet: unchanged except the Merge/Rename dialog's new look. |
| 1.33 | Calendar month buttons stay still (22 Dec) | Open any month calendar - Dashboard, Kitchen Hub Planning, Kitchen Hub Analytics, Closing, a Dept view, the public function-plan page. Tap **>** / **<** through all 12 months: the arrows and **Today** never move left or right (before, they jumped with each month name's length, e.g. May vs September). Same in Hindi. Week view titles are unchanged. |

**Bug fixed — please confirm:** on phones and small tablets the Kitchen Stations table used to cut off the status pill and push the arrow to a second line. It should now fit on one line.

**Laptop/desktop:** Kitchen Hub should look the same as before (tabs in a row with Reset on the right). Only change: names in normal case and 12-hour times.

---

## 2. Dashboard (17 Dec)

### 2a. Laptop/desktop

| # | Check | Expected |
|---|---|---|
| 2.1 | Top bar | "Dashboard" with today's full date in a card on the left; totals, **Sync LMS** and **Add Event** on the right. |
| 2.2 | Alert cards | Two cards side by side: **"N menus need confirmation"** and **"N dishes with no SOP"**. Each has **Review ›**. |
| 2.3 | Menus to confirm | Clicking the card opens a pop-up list. Filters (venue chips, date), search, column sorting and paging work. **Confirm** opens Edit Function on top; **Cancel** returns to the list. **Esc**, the **×** and clicking outside close the list. |
| 2.4 | Dishes with no SOP | Pop-up lists every dish with **every** function it is on (date + guest name). **Map dish** opens the mapping window on top; closing it returns to the list. Only one scrollbar. |
| 2.5 | Nothing pending | If either count is 0, that card shows a green **All clear** card instead (it does not open anything). Both cards stay side by side. If both are 0, the row is hidden. |
| 2.6 | Calendar — Month | Fills the panel height; 5 or 6 week rows depending on the month; up to 3 function names per day plus "+N more". Names in normal case. |
| 2.7 | Calendar — List | Functions grouped by day. Day header shows date, **Today/Tomorrow** badge, "N functions · X pax". Rows: time (12-hour) · guest + venue/menu · pax. Past days look faded. Clicking a row opens Edit Function. |
| 2.8 | Calendar — Week, Prev/Next/Today | Work as before. Clicking a chip opens Edit; clicking a day opens its panel; double-clicking a day opens Add Event. |
| 2.8b | Upcoming Events (19 Dec) | Pagination (**Showing 1–6 of N**, page numbers, arrows) sits right under the last event — no empty gap above it. Still 6 per page; arrows and page numbers work; delete (bin) works as before. |

### 2b. Phone

| # | Check | Expected |
|---|---|---|
| 2.9 | Alert tiles | Two small tiles side by side. When something is pending: big number, label, **Review ›**. When nothing is pending: **0**, label, green **All clear**. Text not cut off. |
| 2.10 | Tapping a tile | List opens as a bottom sheet; **Confirm** / **Map dish** open on top; **×** closes. |
| 2.11 | Calendar | Dots per day; tapping a day opens that day's functions. List view fits the screen. |
| 2.12 | Add Event | Opens the form; text sizes comfortable; **Cancel** closes. |

---

## 3. Edit Function → Menu editor (17 Dec)

Open any function → **Edit** → menu section.

| # | Check | Expected |
|---|---|---|
| 3.1 | Phone: tap a category | Dishes open in a bottom sheet. Adding a dish works; **Done** / Esc closes. |
| 3.2 | Selected dishes | Each row shows the dish with its tags (outsourced toggle, section, recategorise) and a round **×** to remove. **Clear all** asks before clearing. |
| 3.3 | Messages | Notices (e.g. "Menu is locked", beverage notes) appear as in-app pop-ups, not browser alerts. |
| 3.4 | Text size | Form and editor text scale with the screen — not oversized on a phone. Tapping an input does not zoom the page on iPhone. |
| 3.5 | Undo a removal | Before saving: **Cancel** and reopen restores the menu. After saving: re-add with **+**. |

---

## 4. "Map dish" window (17 Dec)

Used in **Dashboard (Dishes with no SOP)**, **Dish Library**, **Menu Builder** and **Menu Packages**. Check it from at least two of these.

| # | Check | Expected |
|---|---|---|
| 4.1 | Phone | Opens as a bottom sheet with a grab handle; dish name + "Used in N package(s)" at the top; sections run full width; **Done** always visible at the bottom. |
| 4.2 | Laptop | Opens as a centred window, same content as before. |
| 4.3 | Controls (cancel/undo after testing) | Hindi name + translate + **Save**, menu section ticks, **Add to package** / remove, **Don't auto-select by default**, alternative group + **Save**, SOP / recipe section chips, **SOP recipe / Inventory** switch, recipe search + **Mark as no SOP**, inventory **Link**. All present and working. |
| 4.4 | Close | **Done**, the **×**, Esc and tapping outside all close it. |

---

## 5. General regression (quick pass)

- Open every main screen once on phone and laptop: Dashboard, Kitchen Hub, Store, Transport, Team, Menu Packages, Proposals, Booked Functions. Nothing should be blank or broken.
- Yellow/green notice banners anywhere in the app: on a phone, heading should sit above the message (no "|" divider).
- Hindi language: switch to Hindi and glance at the changed screens. Some new labels may still show in English. That is known, so only report anything that breaks the layout.

---

## 6. Behaviour fixes (17 Dec)

### 6a. Kitchen Day Sheet — a dish in two sections prints under both

Where: **Kitchen Hub → Planning** → pick a date → **Download Day Sheet**.

| # | Check | Expected |
|---|---|---|
| 6.1 | A function where one dish is placed in **two sections** in Menu Builder (e.g. both "Pan Asian Snacks" and "Assembly Menu") | The dish prints under **both** section headings. Before, it printed under only one. |
| 6.2 | A normal function (each dish in one section) | Prints exactly as before: same sections, same order, nothing doubled. |
| 6.3 | Long menus | Pages still break cleanly; no section is cut off or lost between pages. |

### 6b. Kitchen Day Sheet — no duplicate heading for an extra (ad hoc) dish

| # | Check | Expected |
|---|---|---|
| 6.4 | A function whose package has a section (e.g. **Chaat Station**) and an extra dish added to that same section that is not in the package (e.g. "Dahi Bhalla") | One **Chaat Station** heading containing all its dishes. Before, a second "Chaat Station" heading appeared lower down (e.g. after "Assembly Menu"). Known example: the Dec 23 Luxury Veg function. |

### 6c. Reports and Analysis — LMS duplicates no longer double-counted

Where: **Menu Packages → Reports and Analysis** (admin only).

| # | Check | Expected |
|---|---|---|
| 6.5 | Function and plate counts for a period | Each real function counted once. Before, an LMS sync could insert the same function twice and inflate the counts. |
| 6.6 | Same contract with two **different sessions** (e.g. lunch + dinner) | Both still counted (they are genuinely separate functions). |
| 6.7 | Manually created (non-LMS) functions | Still counted as before. |

This is a display fix only: the duplicate rows still exist in the functions list. It does not delete anything.

### 6d. Dashboard — "LMS" badge in the day popup

| # | Check | Expected |
|---|---|---|
| 6.8 | Calendar → click/tap a day (laptop panel and phone sheet) | Functions that came from LMS show a small **LMS** badge; manually created ones show none. Same badge as in Today's events / upcoming list. Useful when the same guest appears twice to tell which row is the manual one before deleting. |

### 6e. Dish Library — merging duplicate dishes

Where: **Dish Library → Find duplicates → Merge**. This needs a database update that the developer applies by hand, so **confirm with the developer before testing**. **Use test dishes only**, because a merge changes real data.

| # | Check | Expected |
|---|---|---|
| 6.9 | Merge two test dishes where the source dish is used on a function that does not yet have the target dish | Merge succeeds. Before, it failed with an error mentioning "violates foreign key constraint". The function's menu now shows the target dish in the same section. |

If you still see the "foreign key constraint" error, report it to the developer. It most likely means the database update has not been applied yet.

### 6f. Data loading (background fix, nothing visible)

| # | Check | Expected |
|---|---|---|
| 6.10 | Dashboard totals (Events this month, FY total), calendar, Booked Functions list | All functions load; counts match what you expect; no function missing or shown twice after a reload. Reload 2–3 times and compare. |

---

## Sign-off

| Area | Phone | Laptop | Tester | Date | Notes |
|---|---|---|---|---|---|
| 1. Kitchen Hub | ☐ | ☐ | | | |
| 2. Dashboard | ☐ | ☐ | | | |
| 3. Menu editor | ☐ | ☐ | | | |
| 4. Map dish window | ☐ | ☐ | | | |
| 5. Regression | ☐ | ☐ | | | |
| 6a–b. Day Sheet print | — | ☐ | | | |
| 6c. Reports | ☐ | ☐ | | | |
| 6d. LMS badge | ☐ | ☐ | | | |
| 6e. Dish merge | — | ☐ | | | |
| 6f. Data loading | ☐ | ☐ | | | |
