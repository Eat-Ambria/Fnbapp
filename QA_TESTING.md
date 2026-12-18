# QA Testing — UI updates (17–18 Dec 2026)

**App:** Ambria FnB Operations — https://Eat-Ambria.github.io/Fnbapp/
**What changed:** look, layout and sizing only. No business logic, data or permissions changed, and no button or option was removed. If anything *behaves* differently from before (saves something different, a button is missing, a number is wrong), report it as a bug.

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
| 1.5 | Function list (Combined + each function) | Names in normal case (e.g. "Pankaj Malhan", not "PANKAJ MALHAN"); time as "2:00 PM", not "14:00". Tapping a function shows its counts (Ready / Cooking / Pending / Dishes / Pax); tapping it again hides them. |
| 1.6 | Kitchen Stations | Title, then **Overall progress** bar on its own line. Each station row shows number, station name (full, may use 2 lines), "x of y dishes cooked", status pill (**Pending / In Progress / Complete**) fully visible, and the arrow on the same line. Tapping a row opens its dishes. |
| 1.7 | SOPs → open a category | Top row shows **All Categories** (and Reset) — the "Kitchen Hub" title hides here. **All Categories** goes back. Same for **Back to Recipes** inside a recipe. |
| 1.8 | Prep Day | Function list looks the same as Event Day (normal-case names, 12-hour time). |
| 1.9 | Whole screen | No sideways scrolling; nothing cut off at the right edge. Check on a small phone too if available. |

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

## Sign-off

| Area | Phone | Laptop | Tester | Date | Notes |
|---|---|---|---|---|---|
| 1. Kitchen Hub | ☐ | ☐ | | | |
| 2. Dashboard | ☐ | ☐ | | | |
| 3. Menu editor | ☐ | ☐ | | | |
| 4. Map dish window | ☐ | ☐ | | | |
| 5. Regression | ☐ | ☐ | | | |
