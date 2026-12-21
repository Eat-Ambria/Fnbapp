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
| 1.16 | Prep Day dishes as tiles (phone, 19 Dec) | Open a station on Prep Day. Dishes show as small cards, **three per row**: photo/icon, name (up to 2 lines), "pax · steps", status (**Not started / In progress / Prep done**). A base-gravy dish still shows its **Base** tag. Tapping a tile opens the dish sheet. Tablet/laptop: dishes stay as full-width rows. |
| 1.21 | Edit / New Function form on iPhone (21 Dec) | Dashboard → tap a function (or **Add Event**) on an **iPhone**. The form fits the screen: no blank strip on the left, **Date**, **Total pax** and **Save changes** fully visible. Try dragging the form sideways — it must not move. Tap **Date**: the iPhone date picker opens and the picked date saves as before. |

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
