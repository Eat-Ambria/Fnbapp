// Ambria FnB — Kitchen Hub design tokens
//
// PURPOSE
// -------
// Single source of truth for the "Kitchen Hub" visual language (the clean
// white-card + blue-accent system). It is ADDITIVE: nothing here overrides
// `C` in data/constants.js, so every screen that has not been migrated keeps
// rendering exactly as before.
//
// HOW TO RETHEME
// --------------
// Change the values in `K` below — every migrated surface follows. The same
// values are also published as CSS custom properties (--k-*) so future CSS /
// className-based components can read them without importing anything.
//
// HOW TO MIGRATE A NEW SCREEN
// ---------------------------
//   import { K, tone } from '../utils/theme.js';
//   import { KPanel, KStat, KPill } from './KitchenUI.jsx';
//   ...wrap the screen root in <div className="kh-scope"> to pick up the
//   hover / focus / responsive-grid helpers defined at the bottom of this file.

const K = {
  // ── Surfaces ──
  canvas:      "#F6F8FC",   // page background behind cards
  surface:     "#FFFFFF",   // card / panel background
  surfaceAlt:  "#FAFBFE",   // table header, zebra, inset blocks
  surfaceHover:"#F1F5FD",   // row hover

  // ── Lines ──
  line:        "#E5EAF3",   // default border
  lineSoft:    "#F0F3F9",   // internal dividers
  lineStrong:  "#D4DCEA",   // emphasised border

  // ── Text ──
  text:        "#111C33",   // headings, primary values
  textBody:    "#374867",   // body copy
  textMuted:   "#61708C",   // labels, secondary
  textFaint:   "#96A2B8",   // column heads, hints

  // ── Accent (blue) ──
  accent:       "#2563EB",
  accentHover:  "#1D4FD8",
  accentSoft:   "#EAF1FE",
  accentBorder: "#C5D8FB",
  accentText:   "#FFFFFF",
  accentGrad:   "linear-gradient(135deg, #3B82F6 0%, #1D4FD8 100%)",

  // ── Status tones ──
  ok:        "#129A6C",  okBg:      "#E6F7F0",  okBorder:      "#B4E8D3",
  warn:      "#C4790C",  warnBg:    "#FDF3E2",  warnBorder:    "#F5DBA6",
  danger:    "#D9463F",  dangerBg:  "#FDECEB",  dangerBorder:  "#F6C6C3",
  info:      "#0EA5E9",  infoBg:    "#E4F5FE",  infoBorder:    "#B6E5FB",
  idle:      "#61708C",  idleBg:    "#F1F4F9",  idleBorder:    "#E1E7F1",
  // Teal exists so a neutral-but-coloured tile does not collide with the
  // blue accent or the green "ok" tone.
  teal:      "#0E9488",  tealBg:    "#E3F6F4",  tealBorder:    "#B2E5E0",

  // ── Brand deep-green ──
  // The same green as the sidebar pill, header badge and active tab. Use this
  // (not `accent`) for chrome that belongs to the brand plate rather than to
  // the blue data accent — modals, brand chips, selection states in dialogs.
  brand:     "#1C3D2B",  brandBg:   "#E7F1EA",  brandBorder:   "#C9DFD1",
  brandSoft: "#F1F7F3",  brandText: "#24503A",
  // Sage — a muted, greyed green beside the brand's deep forest one. For a
  // panel that should read as calm and secondary: it belongs to the same family
  // without competing with a brand-green primary button in the same dialog.
  // sageText, not sage, for anything carrying words: sage alone is about 3:1 on
  // sageBg, which is fine for an icon and not for a sentence.
  sage:      "#5E7355",  sageBg:    "#EDF2E8",  sageBorder:    "#D3DFC8",
  // A picked surface. Darker than sageBg, which is the panel wash - side by
  // side down a list the two were too close to tell apart.
  sageSel:   "#D7E4CB",
  sageText:  "#44543D",  sageBgHover: "#E3EBDB",
  // Hover shades. Tokens rather than literals buried in the stylesheet, so a
  // palette change cannot leave the hover states behind on the old colour.
  brandHover:   "#14301F",   // solid brand button, pressed-darker
  brandBgHover: "#DFEDE4",   // selected picker row on hover
  dangerHover:  "#C13B35",   // solid destructive button

  // ── Sidebar chrome ──
  // A pale blue wash, lightest at the top so the brand reads first and the colour
  // settles towards the footer. Kept low-saturation on purpose: the solid blue
  // active pill has to stay the loudest thing in the sidebar.
  sidebarGrad:   "linear-gradient(180deg, #FFFFFF 0%, #F7FAFE 42%, #EAF1FB 100%)",
  sidebarLine:   "#DDE6F4",
  sidebarDiv:    "#EAF0F9",
  // Active nav is a SOLID blue pill with white text — pair with navActiveText.
  navActiveGrad: "linear-gradient(135deg, #3B82F6 0%, #1D4FD8 100%)",
  navActiveText: "#FFFFFF",
  navHover:      "rgba(255,255,255,.82)",

  // ── Sidebar: ivory + deep green + gold (same family as the header plate) ──
  // 272, not 312. On a 1366-wide laptop the wider panel ate a fifth of the
  // window and pushed table columns into truncation; the nav labels still fit
  // comfortably at this width.
  sbWidth:      272,          // expanded
  sbWidthMin:   84,           // collapsed icon rail
  // Sampled from the artwork PNGs: sidebar-bg ivory is #FBF9F4, sidebar-footer
  // ivory is #FBFBF7. The base has to sit in that range or the footer image's
  // opaque ivory meets a darker panel and you get a visible seam across the
  // sidebar. (The old #F8F6F0 was ~4 levels darker — that was the band.)
  sbBg:         "#FBFBF7",
  sbEdge:       "#1C3D2B",   // narrow strip down the far-left window edge
  sbLine:       "#E9E4D6",
  sbLabel:      "#8C8C83",
  sbTagline:    "#3E5246",   // muted deep green — readable without competing with the title
  sbText:       "#1F2A24",
  sbChipBg:     "#FFFFFF",
  sbChipLine:   "#E7E2D6",
  sbActiveBg:   "#1C3D2B",
  sbActiveText: "#FFFFFF",
  sbGold:       "#C69A3E",
  sbGoldSoft:   "#D9A93C",
  sbBadgeBg:    "#F0EBDD",
  sbBadgeText:  "#6B5626",
  sbFooterBg:   "#1C3D2B",
  // Sits behind the floating sidebar. Must be a touch deeper than sbBg or the
  // rounded corners have nothing to read against; and warm, or the gap around
  // the ivory panel looks like a white hole.
  shellBg:      "#EFEDE4",
  // Footer artwork is 1151x1367 — at full width it renders ~371px tall. Cropped
  // from the top (bottom-anchored) only as far as the wave's HIGHEST point, so
  // the artwork's own curve stays whole and just the blank white above it is
  // trimmed. Going lower than this cuts into the wave and leaves a broken notch.
  sbFooterH:    288,
  // Two layers: a tight one for the edge definition, a wide soft one for depth.
  // A single large blur alone just looks like grey haze.
  sidebarShadow: "3px 0 6px rgba(17,28,51,.06), 10px 0 30px rgba(17,28,51,.11)",

  // ── Page header band ──
  // Deliberately its own warm ivory + deep-green + gold set rather than the app
  // accent: it is the brand plate at the top of every screen. Retint here.
  hdrBg:       "linear-gradient(135deg, #FCFBF8 0%, #F8F7F2 58%, #F4F2EA 100%)",
  hdrLine:     "#EBE8DE",
  // Warm ivory card face, for grids that are mostly card. The app's default
  // card is a cool white, and a wall of a dozen of them reads as blank paper;
  // this is the same ivory family as the header plate they sit under.
  cardWarm:    "#FBFAF5",
  cardWarmLine:"#E8E3D6",
  hdrBadge:    "#1C3D2B",
  hdrBadgeIcon:"#D9C08A",
  // Gold for hairline rules and the script tagline on the header plate.
  // NOT C.gold — that key is historical and actually holds the blue accent.
  // And not hdrBadgeIcon either: #D9C08A is sized for an icon on deep green,
  // and on ivory a 1px rule in it all but disappears. Same hue, taken down to
  // where it still reads at one pixel and as small italic text.
  gold:        "#A8852F",
  goldSoft:    "#DFD3B4",
  hdrEyebrow:  "#8C8C83",
  hdrTitle:    "#14171A",
  hdrMeta:     "#4A5560",
  hdrMetaStrong:"#1A2430",
  hdrChipBg:   "#FFFFFF",
  hdrChipLine: "#E6E4DC",
  hdrLiveBg:   "#E4F3E8",
  hdrLiveDot:  "#2FA35C",
  hdrLiveText: "#1E6B3C",

  // ── Tab bar + function selector ──
  // Shares the header plate's deep-green/ivory family so the top of the screen
  // reads as one band rather than two unrelated systems.
  tabBarBg:      "#F7F6F1",
  tabBarLine:    "#EDEAE0",
  tabActiveBg:   "#1C3D2B",
  tabActiveText: "#FFFFFF",
  tabIdleText:   "#1A2430",
  segSelBg:      "#E8F1EA",
  segSelBar:     "#1C3D2B",
  segChipBg:     "#F1EFE9",
  segChipSelBg:  "#D6E7DB",

  // Page background artwork strength. Full — the artwork is already a soft,
  // low-contrast wash, and cards sit on it opaquely, so nothing behind text
  // needs dimming. Dial down here if a busier image ever replaces it.
  pageBgOpacity: 1,

  // ── Dialogs ──
  // Modals belong to the brand plate, not the blue data surface: warm ivory
  // washed with a hint of the deep green, and a heavier radius than a card so
  // a dialog reads as a distinct layer. Kept OPAQUE on purpose — a translucent
  // panel over the page artwork was what made earlier dialogs unreadable.
  modalBg:      "linear-gradient(150deg, #FDFDFA 0%, #F8FBF8 52%, #F1F7F2 100%)",
  modalLine:    "#E5E9E1",
  modalRadius:  26,
  modalScrim:   "rgba(20,34,26,.52)",

  // ── Radii ──
  rSm: 8, rMd: 12, rLg: 16, rXl: 20, rPill: 999,

  // ── Elevation ──
  // Deeper than a flat-canvas app would need: cards now sit over the page
  // artwork, and a faint shadow leaves them looking pasted onto the image
  // rather than lifted off it.
  shadowCard: "0 1px 3px rgba(17,28,51,.16), 0 6px 14px rgba(17,28,51,.13), 0 20px 42px rgba(17,28,51,.17)",
  shadowLift: "0 2px 6px rgba(17,28,51,.22), 0 10px 22px rgba(17,28,51,.19), 0 28px 60px rgba(17,28,51,.28)",
  shadowAccent: "0 4px 14px rgba(37,99,235,.28)",

  // ── Type ──
  fontDisplay: "var(--font-display)",
  fontBody:    "var(--font-body)",
};

// Type scale. Sizes were ad-hoc numbers (13.5, 12.5, 11.5…) scattered across
// files; these are the canonical steps. Tracking follows the usual rule —
// tighter as display type gets bigger, looser for small caps labels.
const type = {
  // Cormorant display
  pageTitle:  { fontFamily: K.fontDisplay, fontSize: 34,   fontWeight: 600, letterSpacing: "-0.5px", lineHeight: 1.12 },
  sectionHead:{ fontFamily: K.fontDisplay, fontSize: 22,   fontWeight: 600, letterSpacing: "-0.2px", lineHeight: 1.2 },
  // DM Sans UI
  cardTitle:  { fontSize: 15,   fontWeight: 700, letterSpacing: "-0.1px", lineHeight: 1.3 },
  rowTitle:   { fontSize: 13.5, fontWeight: 600, letterSpacing: 0,        lineHeight: 1.4 },
  body:       { fontSize: 13,   fontWeight: 400, letterSpacing: 0,        lineHeight: 1.55 },
  meta:       { fontSize: 12.5, fontWeight: 400, letterSpacing: "0.1px",  lineHeight: 1.5 },
  // Small caps column heads / eyebrow labels
  label:      { fontSize: 11,   fontWeight: 600, letterSpacing: "0.7px",  lineHeight: 1.4, textTransform: "uppercase" },
  // Numerals — always pair with tabular figures so columns line up
  statValue:  { fontSize: 26,   fontWeight: 700, letterSpacing: "-0.8px", lineHeight: 1.05, fontVariantNumeric: "tabular-nums" },
  num:        { fontWeight: 600, fontVariantNumeric: "tabular-nums" },
};

// Named status tone → {fg, bg, border}. Use this instead of hand-picking
// colours so a future palette swap stays a one-file change.
const TONES = {
  ok:      { fg: K.ok,      bg: K.okBg,      border: K.okBorder },
  warn:    { fg: K.warn,    bg: K.warnBg,    border: K.warnBorder },
  danger:  { fg: K.danger,  bg: K.dangerBg,  border: K.dangerBorder },
  info:    { fg: K.info,    bg: K.infoBg,    border: K.infoBorder },
  idle:    { fg: K.idle,    bg: K.idleBg,    border: K.idleBorder },
  teal:    { fg: K.teal,    bg: K.tealBg,    border: K.tealBorder },
  accent:  { fg: K.accent,  bg: K.accentSoft, border: K.accentBorder },
  brand:   { fg: K.brand,   bg: K.brandBg,   border: K.brandBorder },
};
function tone(name) { return TONES[name] || TONES.idle; }

// ── CSS custom properties + scoped helpers ─────────────────────────────────
// Everything is namespaced under .kh-scope so it can never leak into a screen
// that has not opted in.
const KITCHEN_CSS = `
:root {
  --k-canvas:${K.canvas}; --k-surface:${K.surface}; --k-surface-alt:${K.surfaceAlt};
  --k-line:${K.line}; --k-line-soft:${K.lineSoft};
  --k-text:${K.text}; --k-text-muted:${K.textMuted}; --k-text-faint:${K.textFaint};
  --k-accent:${K.accent}; --k-accent-soft:${K.accentSoft}; --k-accent-border:${K.accentBorder};
  --k-ok:${K.ok}; --k-warn:${K.warn}; --k-danger:${K.danger}; --k-info:${K.info};
  --k-r-sm:${K.rSm}px; --k-r-md:${K.rMd}px; --k-r-lg:${K.rLg}px;
  --k-shadow-card:${K.shadowCard};
}

/* ══ TYPOGRAPHY ══
   Applied at container level so every child benefits without per-element edits.
   - Antialiasing: the single biggest perceived-quality win on light UIs; without
     it Cormorant's thin strokes look chunky on Windows.
   - tabular-nums: fixed-width digits, so quantities, counts, percentages and
     timers stop jittering as values change and line up down a column. */
.kh-scope, .ash-shell {
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
  font-variant-numeric: tabular-nums;
  font-optical-sizing: auto;
}
/* Cormorant is a high-contrast serif — it needs negative tracking at display
   sizes or the letters drift apart. */
.kh-scope .kh-display, .ash-shell .kh-display { letter-spacing: -0.4px; }

/* Opt a single element out of tabular figures (prose, names). */
.kh-scope .kh-prose { font-variant-numeric: normal; }

/* ══ HOVER STATES ══
   IMPORTANT: this app styles everything with inline style={{…}}, and inline
   styles beat any CSS selector. So every hover declaration that overrides a
   painted value MUST carry !important or it silently does nothing. Keep that
   in mind when adding rules below. */

/* Station rows in the Kitchen Stations table */
.kh-scope .kh-row { transition: background .16s ease, box-shadow .16s ease; }
.kh-scope .kh-row:hover { background: ${K.surfaceHover} !important; }

/* Buttons inside the scope should not inherit the global brightness filter,
   which washes out white/ghost buttons. */
.kh-scope .kh-btn:hover { filter: none; }
.kh-scope .kh-btn { transition: background .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease !important; }
/* Variant hovers are UNSCOPED — kh-btn-* is only ever emitted by KButton, so
   there is nothing to leak onto, and KModal portals its buttons to <body>
   where a .kh-scope-prefixed rule could never reach them. */
.kh-btn-ghost:hover { background: ${K.surfaceHover} !important; border-color: ${K.lineStrong} !important; }
/* The reset chip is neutral until you reach for it, then it reads destructive.
   Keyed on a CLASS, not on the title text — the title is translated, so an
   attribute selector matching English would silently stop working in Hindi. */
.kh-btn-ghost.kh-btn-quietdanger:hover { background: ${K.dangerBg} !important; border-color: ${K.dangerBorder} !important; color: ${K.danger} !important; }
.kh-btn-accent:hover { background: ${K.accentHover} !important; box-shadow: 0 6px 18px rgba(37,99,235,.34) !important; }
.kh-btn-brand:hover { background: ${K.brandHover} !important; box-shadow: 0 6px 18px rgba(28,61,43,.32) !important; }
.kh-btn-soft:hover { background: ${K.accentBorder} !important; }
.kh-btn-danger:hover { background: ${K.dangerBg} !important; border-color: ${K.danger} !important; }
.kh-btn-dangerSolid:hover { background: ${K.dangerHover} !important; box-shadow: 0 6px 18px rgba(217,70,63,.34) !important; }
.kh-btn:disabled:hover { filter: none !important; }

/* Tabs — hover paints a full rounded block behind the label; the active tab
   keeps a stronger block plus its own underline element (see KTabs). The tint
   must be clearly darker than the page canvas (${K.canvas}) or it reads as no
   hover at all.
   NOTE: no backticks in this block — the whole stylesheet is a JS template
   literal, so a stray backtick ends it and breaks the build. */
.kh-scope .kh-tab { border-radius: 999px; }
.kh-scope .kh-tab:hover {
  filter: none;
  color: ${K.tabIdleText} !important;
  background: rgba(28,61,43,.07) !important;
}
/* Active is a solid deep-green pill — lift it slightly, keep the label white. */
.kh-scope .kh-tab.is-active:hover { color: ${K.tabActiveText} !important; background: #25523A !important; }

/* Segmented control (function selector) */
.kh-scope .kh-seg { position: relative; overflow: hidden; -webkit-tap-highlight-color: transparent; }
.kh-scope .kh-seg:hover { filter: none; background: rgba(28,61,43,.05) !important; }
.kh-scope .kh-seg.is-active:hover { background: #DFEBE3 !important; }
/* Press feedback — settles back rather than snapping. */
.kh-scope .kh-seg:active { transform: scale(.985); }
.kh-scope .kh-seg { transition: background .22s ease, box-shadow .28s var(--ease-luxury), transform .12s ease !important; }
/* Icon chip lifts as its segment becomes the selected one. */
.kh-scope .kh-seg .kh-seg-chip { transition: background .22s ease, color .22s ease, transform .28s var(--ease-luxury); }
.kh-scope .kh-seg.is-active .kh-seg-chip { transform: scale(1.08); }

/* Colour sweeps up from the bottom edge on click. scaleY from a bottom origin,
   not an animated height — transforms run on the compositor, height forces
   layout on every frame. Spans are removed on animationend so none accumulate.
   Sits behind the label: .kh-seg children carry z-index 1. */
@keyframes kh-fillup {
  from { transform: scaleY(0); }
  to   { transform: scaleY(1); }
}
.kh-fillup {
  position: absolute; inset: 0; pointer-events: none; z-index: 0;
  transform-origin: bottom;
  background: ${K.segSelBg};
  animation: kh-fillup .42s cubic-bezier(.22,1,.36,1) forwards;
}

/* Landing spot for "jump to this overdue step" (the Overtime banner in Event
   Day / Prep Day) — a few quick pulses of the step's own danger colour so the
   chef's eye finds it immediately after the scroll, then settles back to the
   step's normal border with nothing left over. */
@keyframes kh-flashstep {
  0%, 100% { box-shadow: 0 0 0 0 rgba(217,70,63,0); }
  15%, 45%, 75% { box-shadow: 0 0 0 3px rgba(217,70,63,.55); }
}
.kh-flashstep {
  animation: kh-flashstep 2.1s ease-in-out;
  border-radius: 10px;
}
@media (prefers-reduced-motion: reduce) {
  .kh-fillup { display: none; }
  .kh-scope .kh-seg:active { transform: none; }
  .kh-scope .kh-seg.is-active .kh-seg-chip { transform: none; }
}

/* Dish cards — three across, dropping to 2 then 1 as the card narrows. This is
   a CONTAINER query, not a viewport one: the grid sits inside a station panel
   whose width depends on the sidebar and the tablet layout, so viewport
   breakpoints put 3 cramped columns in a half-width panel. */
/* Dispatch-by-function cards: two across, one when the panel gets narrow.
   Same wrapper/grid split as the dish grid — a container cannot query itself. */
.kh-scope .kh-dispatchwrap { container-type: inline-size; }
.kh-scope .kh-dispatchgrid {
  display: grid; gap: 12px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: stretch;
}
@container (max-width: 620px) {
  .kh-scope .kh-dispatchgrid { grid-template-columns: minmax(0, 1fr); }
}

.kh-scope .kh-dishwrap { container-type: inline-size; }
.kh-scope .kh-dishgrid {
  display: grid; gap: 12px;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: start;
}
@container (max-width: 1020px) {
  .kh-scope .kh-dishgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container (max-width: 660px) {
  .kh-scope .kh-dishgrid { grid-template-columns: minmax(0, 1fr); }
}
/* An open dish takes the whole row — its step list, timers and sub-steps need
   the full width. */
.kh-scope .kh-dishcard.is-open { grid-column: 1 / -1; }

/* Generic clickable list row — dish rows, ingredient rows, collapse strips:
   anything tappable that is not part of the stations grid. */
.kh-scope .kh-listrow { transition: background .16s ease, border-color .16s ease; }
.kh-scope .kh-listrow:hover { background: ${K.surfaceHover} !important; border-color: ${K.lineStrong} !important; }

/* Picker rows inside KModal. They need their OWN unscoped rule: KModal renders
   through a portal onto document.body, so it sits outside .kh-scope and the
   rule above can never reach it. Selected rows deepen instead of going grey. */
.kh-pickrow:hover { background: ${K.brandSoft} !important; border-color: ${K.brandBorder} !important; }
.kh-pickrow.is-on:hover { background: ${K.brandBgHover} !important; border-color: ${K.brand} !important; }

/* ── Click ripple ─────────────────────────────────────────────────────────
   Pairs with utils/ripple.js. Unscoped on purpose: ripples are used by the
   app shell and inside portalled dialogs, both of which sit outside .kh-scope.

   .kh-rip supplies the containment the ink needs. overflow is !important
   because hosts set it inline; position deliberately is NOT. An absolutely
   positioned host (a modal's close button) is already its own containing
   block, and forcing relative on it dropped it out of its corner and back
   into normal flow — that is how the dialog X ended up at the top left.
   A host with no inline position still picks up relative from this rule.
   NOTE: no backticks in this block — the whole stylesheet is a JS template
   literal, so a stray backtick ends it and breaks the build. */
.kh-rip { position: relative; overflow: hidden !important; }
.kh-rip-ink {
  position: absolute; border-radius: 50%; pointer-events: none;
  background: currentColor; opacity: .17; transform: scale(0);
  animation: kh-rip-out .58s cubic-bezier(.22,1,.36,1) forwards;
}
@keyframes kh-rip-out { to { transform: scale(1); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .kh-rip-ink { display: none !important; } }

/* ── Decorative card background ───────────────────────────────────────────
   A faint herb sprig in the bottom-right plus a soft corner wash, in the brand
   green. Purely background-image + gradients, so it costs no DOM and cannot be
   selected or read by a screen reader.

   The host must set backgroundColor, NOT the background shorthand — the
   shorthand resets background-image and would wipe this out.

   The SVG is a data URI: single quotes only, and %23 for the colour's hash.
   NOTE: no backticks anywhere in this block — the whole stylesheet is a JS
   template literal and a stray backtick ends it. */
.kh-cardart {
  background-image:
    url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><g fill='none' stroke='%23C69A3E' stroke-opacity='0.20' stroke-width='0.75' stroke-linecap='round' stroke-linejoin='round'><path d='M6.5 20.5h11'/><path d='M6.5 17.5h11v-4a4.5 4.5 0 1 0-2.6-8.2a4 4 0 0 0-5.8 0A4.5 4.5 0 1 0 6.5 13.5z'/></g></svg>"),
    url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'><g fill='%231C3D2B' fill-opacity='0.055'><path d='M118 4C78 8 48 30 38 60c-5 14-2 27 7 33 12 8 30 1 42-16C99 60 110 34 118 4z'/><path d='M62 74c-27 2-47 17-54 37-3 9 0 17 6 20 9 4 21-2 29-15 8-12 15-26 19-42z'/></g></svg>"),
    radial-gradient(130% 100% at 100% 0%, rgba(28,61,43,.05) 0%, rgba(28,61,43,0) 62%),
    radial-gradient(90% 120% at 0% 100%, rgba(198,154,62,.045) 0%, rgba(198,154,62,0) 58%);
  background-repeat: no-repeat, no-repeat, no-repeat, no-repeat;
  background-position: left -16px bottom -24px, right -26px top -34px, center, center;
  background-size: 150px auto, 165px auto, cover, cover;
}
/* The leaf photograph, laid UNDER the vector motifs as a texture rather than
   as a picture. The flat ivory layer on top of it is what keeps text legible:
   a background-image cannot take an opacity of its own, so the photo is faded
   by stacking a near-opaque wash above it in the same background list.
   .80, not .90: at 10% strength the photograph was there and invisible,
   which is the same as not applying it.
   Larger surfaces get more of it; a 210px dish card would only show one
   meaningless crop, so it keeps the vector motif alone.
   url() is relative to the stylesheet, and this sheet is injected into the
   page, so the path resolves against the document - which vite serves at
   base:/Fnbapp/. Hence the leading /Fnbapp/.
   One class, not two: .kh-leafwash and .kh-cardart-sm both set background-image,
   and the one declared later in this sheet would silently win. So the wash
   carries the vector motif itself and replaces cardart on the surfaces it is
   applied to. */
.kh-leafwash {
  background-image:
    url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'><g fill='%231C3D2B' fill-opacity='0.045'><path d='M118 4C78 8 48 30 38 60c-5 14-2 27 7 33 12 8 30 1 42-16C99 60 110 34 118 4z'/><path d='M62 74c-27 2-47 17-54 37-3 9 0 17 6 20 9 4 21-2 29-15 8-12 15-26 19-42z'/></g></svg>"),
    linear-gradient(rgba(251,250,245,.80), rgba(251,250,245,.80)),
    url("/Fnbapp/leaf-bg.webp");
  background-repeat: no-repeat, no-repeat, no-repeat;
  background-position: right -20px top -24px, center, center;
  background-size: 108px auto, cover, cover;
}

/* The menu-builder header plate carries its own artwork. A separate class, not
   a change to .kh-leafwash: three surfaces on that screen share the wash, and
   editing it would repaint all of them.
   The photograph is 3:1 and this plate is roughly 14:1, so cover crops it to a
   thin horizontal band. Anchored to the bottom, that band is the one carrying
   the gold line and the foliage, which is what the artwork is for - centred,
   it lands on empty marble and the picture may as well not be there.
   The ivory gradient is not decoration. The photograph's leaf shadows fall
   exactly where the heading sits, and the heading has to win; it clears by 55%
   so the gold line still starts under the meta row rather than past it.
   No wash and no vector motif on top, unlike .kh-leafwash - this image already
   carries its own marble and foliage, and a second layer only muddies it.
   url() resolves against the document, which vite serves at base:/Fnbapp/. */
.kh-plateart { position: relative; overflow: hidden; }
.kh-plateart > * { position: relative; z-index: 1; }

/* The photograph sits on a pseudo-element rather than on the plate, because a
   filter on the plate would blur the heading along with it.
   inset is negative so the blur has material to pull from past every edge -
   blurred to the boundary and no further, the picture fades out in a band all
   the way round and reads as a smudge rather than a backdrop. The plate's own
   overflow:hidden clips the overspill back to the rounded corner.
   bottom 26px, not bottom: the box now ends 26px below the plate, so the band
   the artwork is cropped to has to be pushed back up by the same amount. */
.kh-plateart::before {
  content: ""; position: absolute; inset: -26px; z-index: 0; pointer-events: none;
  background-image: url("/Fnbapp/plate-bg.webp");
  background-repeat: no-repeat;
  background-position: center bottom 26px;
  background-size: cover;
  filter: blur(3px);
  opacity: .68;
}

/* The ivory fade has to sit above the photograph, so it gets its own layer
   rather than riding along as a second background on the one below. */
.kh-plateart::after {
  content: ""; position: absolute; inset: 0; z-index: 0; pointer-events: none;
  background-image: linear-gradient(90deg, rgba(251,250,245,.90) 0%, rgba(251,250,245,.58) 24%, rgba(251,250,245,0) 55%);
}

/* Calendar chrome: month arrows and the Today pill. !important because these
   carry their colours inline, and an inline style beats a plain selector. */
.kh-calnav:hover {
  background: ${K.brandBg} !important;
  border-color: ${K.brandBorder} !important;
  color: ${K.brand} !important;
}
/* A day cell is a click target with no border of its own, so hover is the only
   thing that says so before you press it. The selected and today tiles paint
   their own background on the child, which sits above this. */
.kh-calcell:hover { background: ${K.sageBg}; }

/* Shared touch-target floor. min-width/min-height are a different property
   than an element's own inline width/height, so this floors the box at 40px
   without needing to touch any of the inline sizes it's added alongside. */
.kh-tapmin {
  min-width: 40px;
  min-height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

/* A typeable count field (Vendor Requirement's Planned/Actual inputs) keeps
   its +/- buttons for a quick single-step nudge, but is a real <input
   type="number"> the rest of the time -- the native up/down spinner this
   browser default adds would just duplicate those buttons. */
.kh-numinput::-webkit-outer-spin-button,
.kh-numinput::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.kh-numinput {
  -moz-appearance: textfield;
  appearance: textfield;
}

/* Production planning: the column heads and the dish rows under them share one
   grid template, so a column cannot drift away from the heading that names it.
   Below 720px the heads go and the row stacks - four columns in a phone's
   width leaves the dish name about eight characters. */
.kh-planhead, .kh-planrow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 112px 54px 126px;
  align-items: center;
  gap: 12px;
}
@media (max-width: 720px) {
  .kh-planhead { display: none; }
  .kh-planrow { grid-template-columns: 1fr; gap: 8px; }
}

/* The yield slider. accent-color alone gives Chrome the brand fill but leaves a
   2px hairline of a track and a small thumb; at the width this spans, that was
   a scrollbar with a dot on it rather than a control worth dragging. */
.kh-yieldrange {
  -webkit-appearance: none;
  appearance: none;
  height: 6px;
  border-radius: 999px;
  background: ${K.cardWarmLine};
  accent-color: ${K.brand};
}
.kh-yieldrange::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 20px; height: 20px;
  border-radius: 50%;
  background: ${K.brand};
  border: 3px solid #FFFFFF;
  box-shadow: 0 1px 4px rgba(17,28,51,.32);
  cursor: pointer;
}
.kh-yieldrange::-moz-range-thumb {
  width: 14px; height: 14px;
  border-radius: 50%;
  background: ${K.brand};
  border: 3px solid #FFFFFF;
  box-shadow: 0 1px 4px rgba(17,28,51,.32);
  cursor: pointer;
}
.kh-yieldrange::-moz-range-track {
  height: 6px; border-radius: 999px; background: ${K.cardWarmLine};
}

/* The yield input in a planning row. An empty one shows the auto suggestion as
   a placeholder, so it has to read as editable BEFORE it is focused - a bare
   number on ivory looked like printed output nobody could change. */
.kh-planinput:hover:not(:disabled) { border-color: ${K.sageBorder} !important; }
.kh-planinput:focus {
  outline: none;
  border-color: ${K.brand} !important;
  box-shadow: 0 0 0 3px ${K.brandBg};
}

/* Today's events stay full-width rows: there are only ever a handful, they are
   the ones being cooked right now, and they expand in place for edit/delete.
   The columns give the middle something to hold - as a name at the left edge
   and a headcount at the right, most of the row was empty.
   Below 900px it drops to the date tile plus a stacked block, because five
   columns in a phone's width leaves each one a few characters. */
.kh-evrow {
  display: grid;
  grid-template-columns: 54px minmax(0, 1.5fr) minmax(0, 1.1fr) 108px 88px;
  align-items: center;
  gap: 16px;
}
@media (max-width: 900px) {
  .kh-evrow { grid-template-columns: 54px minmax(0, 1fr); gap: 12px; }
  .kh-evrow > .kh-evwide { grid-column: 2; }
}

/* Menus-needing-confirmation table. Heads and rows share one template so a
   column cannot drift from the heading that names it.
   Tablet (1250px) drops Type and Package - they are the two a confirmer does
   not need to see to decide, and the row is opened to fix them anyway. Below
   900px the table stops being a table: five columns in that width leaves the
   guest name about eight characters, so each row becomes a stacked block. */
.kh-mchead, .kh-mcrow {
  display: grid;
  grid-template-columns: 54px minmax(0, 1.4fr) minmax(0, 1.1fr) minmax(0, .8fr) minmax(0, 1.2fr) 74px 66px 132px;
  align-items: center;
  gap: 14px;
}
@media (max-width: 1250px) {
  .kh-mchead > :nth-child(4), .kh-mcrow > :nth-child(5),
  .kh-mchead > :nth-child(5), .kh-mcrow > :nth-child(6) { display: none; }
  .kh-mchead, .kh-mcrow {
    grid-template-columns: 54px minmax(0, 1.5fr) minmax(0, 1.2fr) 74px 66px 132px;
  }
}
@media (max-width: 900px) {
  .kh-mchead { display: none; }
  /* Two lines per function beside the date tile: name (with venue code and
     time under it) and Confirm on the first; venue, pax and days-away on the
     second. Child 1 of every row is its absolutely-placed urgency spine, so
     the cells are 2 date, 3 name, 4 venue, 7 pax, 8 days, 9 actions. (These
     were once counted from the date, which pushed Confirm half off-card.) */
  .kh-mcrow {
    grid-template-columns: 54px minmax(0, 1fr) auto auto;
    row-gap: 6px; column-gap: 12px;
  }
  .kh-mcrow > :nth-child(1) { width: 3px !important; }
  .kh-mcrow > :nth-child(2) { grid-column: 1; grid-row: 1 / span 2; align-self: center; }
  .kh-mcrow > :nth-child(3) { grid-column: 2 / 4; grid-row: 1; }
  .kh-mcrow > :nth-child(9) { grid-column: 4; grid-row: 1; }
  .kh-mcrow > :nth-child(4) { grid-column: 2; grid-row: 2; }
  .kh-mcrow > :nth-child(7) { grid-column: 3; grid-row: 2; text-align: right !important; white-space: nowrap; }
  .kh-mcrow > :nth-child(7) > div { display: inline; font-size: 12.5px !important; letter-spacing: 0 !important; }
  .kh-mcrow > :nth-child(7) > div:first-child { font-weight: 700; }
  .kh-mcrow > :nth-child(7) > div + div { margin-left: 3px; }
  .kh-mcrow > :nth-child(8) { grid-column: 4; grid-row: 2; text-align: right !important; white-space: nowrap; }
}
/* Dashboard calendar's Month / Week / List switch: no ring left on a segment
   after a tap; keyboard focus still gets a clear one. */
.dash-seg > button, .kh-mcchips > button { outline: none; -webkit-tap-highlight-color: transparent; }
.dash-seg > button:focus-visible { outline: 2px solid ${K.brand}; outline-offset: -2px; }
.kh-mcchips > button:focus-visible { outline: 2px solid ${K.brand}; outline-offset: 2px; }
@media (hover: none) { .dash-seg > button:focus-visible, .kh-mcchips > button:focus-visible { outline: none; } }
/* Menus-to-confirm list inside the phone's bottom sheet: the rows sit in one
   inset rounded card (.kh-mcrows) instead of running edge to edge, a touch
   translucent so the sheet's faint brand art shows behind them. */
.kh-mcrows > .kh-mcrow { background: rgba(255,255,255,.72) !important; }
.kh-mcrows > .kh-mchead + .kh-mcrow { border-top: none !important; }
/* ...and sized for the sheet: two lines per function instead of four. Line 1
   is the name (venue code + time under it) with Confirm; line 2 is the venue,
   then pax and days-away at the right. Smaller date tile, lighter name,
   smaller Confirm. Out-specifies the 900/640px .kh-mcrow layouts above.
   Only at <=900px, where .kh-mchead (the sortable column heads) is hidden:
   between 901 and 1024px the sheet still opens, and there it keeps the plain
   table so the heads line up with their columns. */
@media (max-width: 900px) {
.kh-mcrows > .kh-mcrow {
  grid-template-columns: 46px minmax(0, 1fr) auto auto !important;
  column-gap: 10px !important; row-gap: 7px !important;
  padding: 12px 14px 12px 16px !important; align-items: center;
}
.kh-mcrows > .kh-mcrow > :nth-child(2) { grid-column: 1; grid-row: 1 / span 2; width: 46px !important; height: 50px !important; border-radius: 12px !important; }
.kh-mcrows > .kh-mcrow > :nth-child(2) > div:first-child { font-size: 17px !important; }
.kh-mcrows > .kh-mcrow > :nth-child(3) { grid-column: 2 / 4; grid-row: 1; }
.kh-mcrows > .kh-mcrow > :nth-child(3) > div:first-child { font-size: 14px !important; font-weight: 600 !important; }
.kh-mcrows > .kh-mcrow > :nth-child(9) { grid-column: 4; grid-row: 1; align-self: start; justify-self: end; }
.kh-mcrows > .kh-mcrow > :nth-child(9) button { padding: 0 11px 0 13px !important; height: 32px; font-size: 12.5px !important; }
.kh-mcrows > .kh-mcrow > :nth-child(4) { grid-column: 2; grid-row: 2; font-size: 12.5px !important; color: ${K.hdrMeta} !important; }
.kh-mcrows > .kh-mcrow > :nth-child(7) { grid-column: 3; grid-row: 2; text-align: right !important; }
.kh-mcrows > .kh-mcrow > :nth-child(7) > div:first-child { font-weight: 600 !important; }
.kh-mcrows > .kh-mcrow > :nth-child(8) { grid-column: 4; grid-row: 2; min-width: 30px; }
.kh-mcrows > .kh-mcrow > :nth-child(8) { text-align: right !important; }
.kh-mcrows > .kh-mcrow > :nth-child(8) > span { font-size: 12px !important; }
.kh-mcrows > .kh-mcrow > :nth-child(8) > span[style*="border"] { font-size: 11px !important; padding: 2px 8px !important; }
/* The date tile already carries the venue colour; the building glyph only
   took width from the venue name. */
.kh-mcrows > .kh-mcrow > :nth-child(4) > span:first-child { display: none !important; }
}
.dash-menu-pop { animation: dash-pop-in .14s ease-out both; transform-origin: top right; }
/* Its options: a soft tint on hover (mouse only - a tap would leave it stuck)
   and a press tint on touch; the chosen one keeps its sage fill. */
.dash-menu-opt { transition: background .12s ease, color .12s ease; }
@media (hover: hover) { .dash-menu-opt:not(.is-on):hover { background: #F2F0E8 !important; color: ${K.hdrTitle} !important; } }
.dash-menu-opt:not(.is-on):active { background: #ECE9DF !important; }
.dash-menu-opt:focus-visible { outline: 2px solid ${K.brand}; outline-offset: -2px; }
/* MenuEditor (Dashboard ODC form, Menu Packages) on a phone: package chips as
   two sideways-scrolling rows with a fade at the right edge saying there is
   more; the Available / Selected columns stacked instead of squeezed. */
@media (max-width: 640px) {
  .me-pkgbox { padding: 10px 0 10px 14px !important; }
  .me-pkgs {
    display: grid !important; grid-auto-flow: column; grid-template-rows: repeat(2, auto);
    justify-content: start; gap: 6px !important; overflow-x: auto; overscroll-behavior-x: contain;
    padding: 0 28px 2px 0; scrollbar-width: none;
    -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
            mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
  }
  .me-pkgs::-webkit-scrollbar { display: none; }
  .me-pkgs > button { padding: 5px 11px !important; font-size: clamp(11.5px, 3.1vw, 12.5px) !important; background: #FFFFFF !important; }
  .me-cols { flex-direction: column; min-height: 0 !important; }
  .me-cols > div { flex: none !important; width: 100%; }
  /* The two lists themselves, in the app's own look rather than the old blue
     admin palette: warm card, plain-case section rows with a count pill,
     48px dish rows (name over Hindi) and a round + to add. */
  .me-col { border-radius: 16px !important; border-color: ${K.cardWarmLine} !important; background: #FFFFFF !important; }
  .me-col-sel { border-color: ${K.sageBorder} !important; }
  .me-colhead { padding: 12px 14px !important; background: ${K.cardWarm} !important; border-bottom-color: ${K.cardWarmLine} !important; }
  .me-col-sel .me-colhead { background: #F1F6EE !important; border-bottom-color: ${K.sageBorder} !important; }
  .me-coltitle { font-size: clamp(14px, 3.8vw, 15px); font-weight: 700; color: ${K.hdrTitle}; }
  .me-col-sel .me-coltitle { color: ${K.brand}; }
  .me-hint { font-size: 11px !important; color: ${K.hdrMeta} !important; }
  .me-note { font-size: clamp(11px, 2.95vw, 11.5px) !important; font-weight: 400 !important; line-height: 1.45; color: ${K.hdrMeta} !important; margin-top: 6px !important; }
  .me-search { height: 40px; padding: 0 14px !important; border-radius: 999px !important; font-size: clamp(13.5px, 3.7vw, 14.5px) !important; border-color: ${K.cardWarmLine} !important; margin-top: 10px !important; }
  .me-col-sel .me-search { border-color: ${K.sageBorder} !important; }
  .me-filters { gap: 6px !important; margin-top: 10px !important; }
  .me-filters > button { padding: 4px 11px !important; font-size: clamp(11px, 3vw, 12px) !important; border-radius: 999px !important; }
  .me-sec {
    min-height: 44px; box-sizing: border-box; padding: 10px 14px !important;
    text-transform: none !important; letter-spacing: 0 !important;
    font-size: clamp(13px, 3.6vw, 14px) !important; font-weight: 600 !important; color: ${K.hdrTitle} !important;
    border-bottom-color: #F1EFE8 !important; -webkit-tap-highlight-color: transparent;
  }
  .me-col-sel .me-sec { color: ${K.brand} !important; background: #FAFCF8; }
  .me-sec:active { background: #F6F4EE; }
  .me-sectag { font-size: 11px !important; font-weight: 500 !important; }
  .me-chev { font-size: 9px !important; color: ${K.textFaint} !important; }
  .me-row { min-height: 46px; box-sizing: border-box; padding: 7px 14px !important; font-size: clamp(13px, 3.6vw, 14px) !important; border-bottom-color: #F4F2EC !important; -webkit-tap-highlight-color: transparent; }
  .me-row:active { background: #F7F9F5; }
  .me-row .me-hindi { font-size: clamp(11px, 3vw, 12px) !important; margin-top: 1px; }
  .me-add {
    width: 30px; height: 30px; border-radius: 50%; margin-left: 10px !important;
    display: inline-flex; align-items: center; justify-content: center;
    background: ${K.sageBg}; color: ${K.brand} !important; font-size: 18px !important; line-height: 1;
  }
  .me-add-ext { background: #F4F2EC; color: ${K.textFaint} !important; font-size: 14px !important; }
  .me-row-sel > span:first-child { font-size: clamp(13px, 3.6vw, 14px); color: ${K.hdrTitle}; }
  /* Selected dish row: the name gets the full width on its own line, the
     category / outsourced / section controls sit under it as small chips,
     and the remove x becomes a real 36px round target on the right. */
  .me-row-sel {
    position: relative; flex-wrap: wrap; column-gap: 6px; row-gap: 6px;
    padding: 9px 54px 9px 14px !important; align-items: center; justify-content: flex-start !important;
  }
  .me-row-sel .me-selname { flex: 1 0 100% !important; font-weight: 500; line-height: 1.3; }
  .me-row-sel .me-chip {
    margin-right: 0 !important; height: 24px; box-sizing: border-box;
    padding: 0 10px !important; border-radius: 999px !important;
    font-size: clamp(10.5px, 2.9vw, 11.5px) !important; line-height: 22px; max-width: 100%;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    -webkit-tap-highlight-color: transparent;
  }
  .me-row-sel .me-cattag { background: #F4F7F1 !important; border-color: ${K.sageBorder} !important; color: ${K.hdrMeta} !important; }
  .me-row-sel .me-outbtn:not(.is-on) { background: #FFFFFF !important; border-color: ${K.cardWarmLine} !important; color: ${K.hdrMeta} !important; }
  .me-row-sel .me-secsel { max-width: 150px !important; padding: 0 8px !important; }
  .me-row-sel .me-rm {
    position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
    width: 34px; height: 34px; border-radius: 50%;
    display: inline-flex; align-items: center; justify-content: center;
    background: #FBEFEE; font-size: 18px !important; font-weight: 500 !important; line-height: 1;
    -webkit-tap-highlight-color: transparent;
  }
  .me-row-sel .me-rm:active { background: #F6DEDB; }
  .me-clear {
    height: 28px; padding: 0 12px !important; border-radius: 999px !important;
    font-size: clamp(11px, 3vw, 12px) !important; -webkit-tap-highlight-color: transparent;
  }
  .me-selsum {
    flex-wrap: nowrap !important; overflow-x: auto; scrollbar-width: none;
    padding: 10px 14px !important; gap: 6px !important; background: #F1F6EE !important; border-top-color: ${K.sageBorder} !important;
  }
  .me-selsum::-webkit-scrollbar { display: none; }
  .me-selsum > span {
    flex: none; padding: 3px 10px; border-radius: 999px; background: #FFFFFF;
    border: 1px solid ${K.sageBorder}; font-size: clamp(10.5px, 2.9vw, 11.5px) !important; color: ${K.brand} !important; white-space: nowrap;
  }
  .me-custom { padding: 14px !important; background: ${K.cardWarm}; }
  .me-custom input { height: 40px; font-size: clamp(13.5px, 3.7vw, 14.5px) !important; border-radius: 12px !important; }
  .me-custom button { min-width: 44px !important; border-radius: 12px !important; font-size: 18px !important; }
}
/* Count pill: phones only (desktop keeps the "(12)" after the name). */
.me-cnt-pill { display: none; }
@media (max-width: 640px) {
  .me-cnt-paren { display: none; }
  .me-cnt-pill {
    display: inline-flex; align-items: center; margin-left: 6px; padding: 1px 8px; border-radius: 999px;
    background: #F1EFE8; color: ${K.hdrMeta}; font-size: clamp(10.5px, 2.9vw, 11.5px); font-weight: 600; font-variant-numeric: tabular-nums;
  }
  .me-col-sel .me-cnt-pill { background: ${K.sageBg}; color: ${K.brand}; }
}
@keyframes dash-pop-in { from { opacity: 0; transform: translateY(-4px) scale(.98); } to { opacity: 1; transform: none; } }
/* Desktop alert dialog (menus to confirm / dishes with no SOP): a short
   fade-and-settle in, from the centre. */
.dash-amodal { animation: dash-pop-in .18s ease-out both; transform-origin: center; }
/* Focus is moved onto the dialog / sheet panel when it opens (so Enter on the
   card behind does not close it again); the panel itself needs no ring. */
.dash-amodal:focus, .dash-daysheet-panel:focus { outline: none; }
@media (prefers-reduced-motion: reduce) { .dash-menu-pop, .dash-amodal { animation: none !important; } }
/* Its filter bar on a phone: search and the date range on one row, venue
   chips as one sideways-scrolling row (they wrapped onto two lines). Search
   at 16px so iOS does not zoom the page when it is focused. */
@media (max-width: 640px) {
  .kh-mcfilters { display: grid !important; grid-template-columns: minmax(0, 1fr) auto; gap: 8px !important; }
  .kh-mcsearch { grid-column: 1; grid-row: 1; }
  .kh-mcsearch input { width: 100% !important; min-height: 40px; font-size: clamp(13.5px, 3.7vw, 14.5px) !important; box-sizing: border-box; }
  .kh-mcsel { grid-column: 2; grid-row: 1; min-height: 40px; }
  .kh-mcchips {
    display: flex !important; grid-column: 1 / -1; gap: 6px; overflow-x: auto;
    margin: 0 -14px; padding: 0 14px 2px; scrollbar-width: none;
  }
  .kh-mcchips::-webkit-scrollbar { display: none; }
  /* Rows: the full guest name wraps instead of cutting off, and the venue
     gets its own full-width line (beside pax and a Confirm column it was ~80px
     wide and cut to "Ambria E…"); pax and days-away share the line below. */
  .kh-mcrow { row-gap: 5px; }
  .kh-mcrow > :nth-child(2) { grid-row: 1 / span 3; }
  .kh-mcrow > :nth-child(4) { grid-column: 2 / -1; grid-row: 2; }
  .kh-mcrow > :nth-child(7) { grid-column: 2; grid-row: 3; text-align: left !important; }
  .kh-mcrow > :nth-child(8) { grid-column: 3 / -1; grid-row: 3; }
  .kh-mcrow > :nth-child(3) > div:first-child { white-space: normal !important; overflow-wrap: anywhere; line-height: 1.3; }
  .kh-mcrow > :nth-child(4) { align-items: flex-start !important; line-height: 1.35; }
  .kh-mcrow > :nth-child(4) > span:first-child { margin-top: 2px; }
  .kh-mcrow > :nth-child(4) > span:last-child { white-space: normal !important; overflow-wrap: anywhere; }
  .kh-mcchips > button { flex-shrink: 0; }
}

/* The day's totals in the shell header.
   The plate they sit in wraps, so at tablet widths all three dropped onto a
   second line inside it and the header grew a whole row taller — for three
   numbers. A width media query alone could not fix that: the breakpoint is not
   the viewport, it is whether they fit beside a page title of unknown length.
   So they shrink first and only then go away: full tiles on a desktop, then
   icon-and-number once the labels are what is costing the room, then nothing.
   nowrap on the strip itself, so the three never break amongst themselves. */
.kh-hdrkpi { display: flex; align-items: center; gap: 10px; flex-wrap: nowrap; }
/* The short label is the tablet one, so it is off until the layout asks for it. */
.kh-hdrkpi-s { display: none; }
@media (max-width: 1400px) {
  .kh-hdrkpi { gap: 7px; }
  .kh-hdrkpi-tile { padding: 7px 11px !important; gap: 8px !important; border-radius: 12px !important; }
  .kh-hdrkpi-ic { width: 26px !important; height: 26px !important; border-radius: 8px !important; }
  .kh-hdrkpi-n { font-size: 16px !important; }
  /* Number and label go side by side instead of stacked. "25 functions" on one
     line is narrower than "25" over "Functions today", which is what made the
     stacked form too wide here in the first place - and dropping the label
     outright left three unexplained numbers, because a tablet cannot hover to
     reach the tooltip they fell back to. */
  .kh-hdrkpi-txt { display: flex; align-items: baseline; gap: 5px; }
  .kh-hdrkpi-l { display: none; }
  .kh-hdrkpi-s { display: block; }
}
@media (max-width: 1050px) { .kh-hdrkpi { display: none; } }

/* A sortable column head is a button, so it needs to say so before it is
   clicked - the caret alone is easy to miss at 10px. */
.kh-sorth:hover { color: ${K.brand} !important; }

/* The function form. Three columns, not two: eleven fields two-up ran past the
   bottom of the window and the dialog had to scroll, which on a form this short
   means half of it is always out of sight. Three fits the whole thing in one
   view on a laptop. */
.kh-formgrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 780px) { .kh-formgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 540px) { .kh-formgrid { grid-template-columns: 1fr; } }
/* Dashboard's Add/Edit function dialog on a phone: a bottom sheet. No panel
   and icon per field (eleven panels made a short form four screens long) -
   label over input, two-up, Venue / Menu package / free-text rows full
   width. Header and Save bar stick while the fields scroll. Type is fluid
   (clamp on vw) so a 360px phone gets slightly smaller text than a 430px one.
   Inputs no longer need 16px: index.html's viewport sets maximum-scale=1,
   which stops iOS Safari zooming into a focused field. Inline styles
   throughout, hence !important. */
@media (max-width: 640px) {
  .kh-fm-scrim { padding: 0 !important; align-items: flex-end !important; }
  .kh-fm {
    max-width: none !important; max-height: 94vh !important; max-height: 94dvh !important;
    border-radius: 22px 22px 0 0 !important; border-bottom: none !important;
    background: #FBFCFA !important; animation: dash-sheet-up .28s cubic-bezier(.22,1,.36,1) both;
    /* iPhone: a date input keeps its own minimum width and ignores width:100%,
       so it pushed the form wider than the sheet and the whole sheet could be
       dragged sideways (blank strip on one side, Date / Save cut off on the
       other). No sideways scroll here, and the fields below stay in their
       column. */
    overflow-x: hidden !important; overscroll-behavior-x: none;
  }
  .kh-fm-scrim { overflow: hidden !important; }
  .kh-formgrid > * { min-width: 0; }
  .kh-fm input[type=date], .kh-fm input[type=time] {
    -webkit-appearance: none; appearance: none; display: block; width: 100% !important;
    min-width: 0 !important; max-width: 100%; box-sizing: border-box; text-align: left;
  }
  .kh-fm input[type=date]::-webkit-date-and-time-value, .kh-fm input[type=time]::-webkit-date-and-time-value { text-align: left; margin: 0; }
  .kh-fm > div[aria-hidden="true"]:first-child { display: none !important; }
  .kh-fm-head {
    position: sticky !important; top: 0; z-index: 3 !important;
    background: linear-gradient(180deg, #F3F7F0 0%, rgba(251,252,250,.94) 100%) !important;
    backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
    padding: 14px 16px 12px !important; align-items: center !important;
    border-bottom: 1px solid ${K.modalLine};
  }
  .kh-fm-ico { display: none !important; }
  .kh-fm-title { font-size: clamp(19px, 5.3vw, 22px) !important; line-height: 1.15; }
  .kh-fm-sub { display: none !important; }
  .kh-fm-body { padding: 14px 16px 0 !important; }
  .kh-formgrid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 12px 10px !important; }
  .kh-fc-wide { grid-column: 1 / -1; }
  .kh-fieldcard { padding: 0 !important; border: none !important; background: transparent !important; gap: 0 !important; }
  .kh-fieldcard-ico { display: none !important; }
  .kh-fm input:not([type=checkbox]), .kh-fm select, .kh-fm textarea { font-size: clamp(14px, 3.85vw, 15px) !important; min-height: 42px; }
  .kh-fm-foot {
    position: sticky !important; bottom: 0; z-index: 3; background: #FBFCFA;
    margin: 0 -16px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px)) !important;
    flex-wrap: wrap !important; gap: 10px !important;
  }
  .kh-fm-need { flex: 1 1 100%; margin-right: 0 !important; font-size: 12px !important; }
  .kh-fm-cancel { flex: 1 1 0; min-height: 46px; }
  .kh-fm-save { flex: 2 1 0; justify-content: center; min-height: 46px; }
}

/* The summary strip at the foot of the dashboard: equal halves divided by a
   hairline, stacking rather than squeezing once there is no room for two. */
.kh-statstrip {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
@media (max-width: 760px) {
  .kh-statstrip { grid-template-columns: 1fr; }
  /* The divider has to move with the stack or it draws down the middle of
     nothing. :not(:first-child) rather than a nth-child guess. */
  .kh-statstrip > *:not(:first-child) {
    border-left: none !important;
    border-top: 1px solid ${K.cardWarmLine};
  }
}

/* Upcoming functions, four across. As full-width rows each one spent most of
   its width on nothing - a name at the left edge and a headcount at the right
   with a clear third of the screen between them. Four to a row, the card is
   about as wide as its longest line actually needs.
   It steps down rather than letting minmax squeeze four columns onto a phone. */
.kh-evgrid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
@media (max-width: 1500px) { .kh-evgrid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 1100px) { .kh-evgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 680px)  { .kh-evgrid { grid-template-columns: 1fr; } }

/* An expandable section row. The whole row is the click target but nothing on
   it says so until the pointer is over it. */
/* Hover-capable pointers only: on a phone a tap leaves :hover stuck on, so
   the alert header stayed green after it was opened. */
@media (hover: hover) { .kh-secrow:hover { background: ${K.sageBg}; } }

/* Analytics layout. Three cells: the calendar (.kh-an-cal), the picked day's
   functions (.kh-an-rail) and everything else (.kh-an-below: summary cards,
   dishes by section).
   Wide panel: a two-column grid — calendar top-left, the rest directly UNDER
   the calendar, and the rail down the right spanning both rows. As a plain flex
   row the "rest" started only after the row ended, i.e. below the (often much
   taller) rail, leaving a big empty band under the calendar.
   Narrow panel (< 620 + 16 + 366 = 1002px): one column, in DOM order — calendar,
   functions, rest. A container query, so it follows the panel, not the window. */
.kh-an { container-type: inline-size; }
.kh-an-row { display: flex; flex-direction: column; gap: 16px; margin-bottom: 16px; }
@container (min-width: 1002px) {
  .kh-an-row { display: grid; grid-template-columns: minmax(0, 1fr) 366px; gap: 16px; align-items: start; }
  .kh-an-cal { grid-column: 1; grid-row: 1; }
  .kh-an-rail { grid-column: 2; grid-row: 1 / span 2; }
  .kh-an-below { grid-column: 1; grid-row: 2; }
}
/* Planning's "below" (stats, yield adjustment, dish-section tiles) routinely
   runs much longer than the short functions rail beside it — reserving the
   rail's 366px column for the full height left everything under the
   calendar squeezed into the narrow left column long after the rail's own
   content had ended, wasting the whole right side of the panel. Scoped to
   Planning only: Analytics/Closing share this layout and their "below"
   content is short enough that the shared two-column split still reads fine. */
@container (min-width: 1002px) {
  .kh-an-fullbelow .kh-an-rail { grid-row: 1; }
  .kh-an-fullbelow .kh-an-below { grid-column: 1 / -1; }
}
/* Planning, wide panel: with no date picked there is no rail, so the
   calendar takes the whole row instead of leaving the rail's 366px column
   empty; its day cells grow and the event chips read larger. Picking a date
   brings the rail back beside it as before. */
@container (min-width: 1002px) {
  .kh-an-fullbelow > .kh-an-row:not(:has(> .kh-an-rail)) > .kh-an-cal { grid-column: 1 / -1; }
  .kh-an-fullbelow .kh-plcal .kh-calcellbox { min-height: 96px; }
  .kh-an-fullbelow .kh-plcal .kh-calcellbox > div { padding: 6px 7px !important; }
  .kh-an-fullbelow .kh-plcal .kh-calchips > div { padding: 4px 8px !important; }
  .kh-an-fullbelow .kh-plcal .kh-calchips span { font-size: 12px !important; }
  .kh-an-fullbelow .kh-plcal-wd > div { padding: 11px 0 !important; font-size: 13px !important; }
}
/* Analytics "Dishes by Section": tiles, four to a row where the column is wide
   enough (~190px a tile), stepping down as the panel narrows. Each tile opens
   that section's dishes in a modal. Sized off the .kh-an container — remember
   the tiles' column is the panel minus the 382px rail from 1002px up. */
.kh-secgrid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
@container (min-width: 480px)  { .kh-secgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (min-width: 760px)  { .kh-secgrid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container (min-width: 1150px) { .kh-secgrid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
/* Planning: the dish sections as tiles (each opens its table in PlanSectionModal).
   Planning runs full width, so plain viewport breakpoints: 4 / 3 / 2 / 1. */
.kh-plangrid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
@media (max-width: 1280px) { .kh-plangrid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 980px)  { .kh-plangrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 620px)  { .kh-plangrid { grid-template-columns: minmax(0, 1fr); } }

/* An upcoming-function card. The whole card opens the editor, so hovering it
   lifts rather than just tinting: a flat colour change says "selected", a lift
   says "press me", and these are buttons.
   background-COLOR, never the shorthand - the shorthand resets background-image
   and would wipe the .kh-cardart-sm leaf off mid-hover.
   The transition sits on the card, not the :hover rule, so it eases back out
   as well as in. */
.kh-evcard {
  transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease, background-color .18s ease;
}
.kh-evcard:hover {
  transform: translateY(-3px);
  box-shadow: ${K.shadowLift};
  /* Brand, not sage: sage is this app's "picked" colour and these cards are not
     selectable, they are openable. */
  border-color: ${K.brandBorder} !important;
  background-color: #FFFDF8 !important;
}
.kh-evcard:active { transform: translateY(-1px); }

/* The divider inside the card. Short at rest, drawn out to the full width on
   hover - the one piece of movement that belongs to this app rather than to
   card hovers in general, since the gold rule is already its signature on the
   header plates. */
.kh-evrule {
  height: 1.5px;
  width: 38px;
  flex-shrink: 0;
  border-radius: 2px;
  background: ${K.gold};
  transition: width .24s cubic-bezier(.4,0,.2,1);
}
.kh-evcard:hover .kh-evrule { width: 100%; }

/* The date tile leans in very slightly, so the eye has something to land on
   besides the card edge. Its own class, not a positional selector - the card's
   children are a delete button, three blocks and a rule, and "first div" picked
   up three of them. */
.kh-evtile { transition: transform .18s ease; }
.kh-evcard:hover .kh-evtile { transform: scale(1.05); }

/* All of the above is motion. Someone who asked for less of it keeps the tint,
   the border and the shadow, which are what say the card is live. */
@media (prefers-reduced-motion: reduce) {
  .kh-evcard, .kh-evcard:hover, .kh-evcard:active,
  .kh-evtile, .kh-evcard:hover .kh-evtile { transform: none !important; }
  .kh-evrule, .kh-evcard:hover .kh-evrule { transition: none !important; }
}

/* The delete cross on a function card. Quiet until pointed at, so eight of
   them across a grid do not read as eight warnings; the card's own hover tints
   it sage, and this rule has to outrank that, hence !important.
   It stays visible rather than appearing on hover - most of this app's use is
   on a tablet, where there is no hover to reveal it with. */
.kh-cardx:hover {
  background: ${K.dangerBg} !important;
  border-color: ${K.dangerBorder} !important;
  color: ${K.danger} !important;
}

/* Function rows in the day rail. !important because the face colour is inline
   and carries the selected state, which a plain selector cannot outrank. */
/* background-COLOR, not the background shorthand: the shorthand resets
   background-image, so hovering a card that carries .kh-cardart-sm would wipe
   its artwork off and put it back on mouse-out. */
/* Ingredient Map rows: checkbox | recipe ingredient | arrow | store item | actions.
   Stacks to two lines on a narrow screen. */
.kh-ingmap-grid { display: grid; grid-template-columns: 22px minmax(0,1.1fr) 22px minmax(0,1fr) auto; gap: 12px; align-items: center; }
/* Below 760px there's only room for one content column, not two side by
   side — the recipe-ingredient and store-item blocks stack into the same
   column across two rows instead. The old rule span the store-item block
   from column 2 clear to column 4, which in this narrower 3-column
   template meant spanning INTO the actions column's own track — so the
   actions button had nowhere left on that row and wrapped onto a new row
   under the checkbox instead. */
@media (max-width: 760px) {
  .kh-ingmap-grid { grid-template-columns: 22px minmax(0,1fr) auto; grid-template-rows: auto auto; }
  .kh-ingmap-grid > :nth-child(1) { grid-column: 1; grid-row: 1 / 3; }
  .kh-ingmap-grid > :nth-child(2) { grid-column: 2; grid-row: 1; }
  .kh-ingmap-grid > :nth-child(3) { display: none; }
  .kh-ingmap-grid > :nth-child(4) { grid-column: 2; grid-row: 2; }
  .kh-ingmap-grid > :nth-child(5) { grid-column: 3; grid-row: 1 / 3; align-self: center; }
}
/* Clickable tile cards (Store Day Sheet stations, All ingredients): lift a
   little and pick up the sage edge on hover, so they read as buttons. */
.kh-hovercard { transition: transform .15s ease, box-shadow .15s ease, border-color .15s ease; }
.kh-hovercard:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 18px rgba(17,28,51,.12) !important;
  border-color: ${K.sageBorder} !important;
}
.kh-hovercard:active { transform: translateY(0); }
.kh-fncard:hover {
  background-color: ${K.sageBg} !important;
  border-color: ${K.sageBorder} !important;
}

/* Smaller cards get one motif at a smaller size — the full pair reads as
   clutter once the card is only a few hundred pixels wide. */
.kh-cardart-sm {
  background-image:
    url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'><g fill='%231C3D2B' fill-opacity='0.045'><path d='M118 4C78 8 48 30 38 60c-5 14-2 27 7 33 12 8 30 1 42-16C99 60 110 34 118 4z'/><path d='M62 74c-27 2-47 17-54 37-3 9 0 17 6 20 9 4 21-2 29-15 8-12 15-26 19-42z'/></g></svg>"),
    radial-gradient(120% 90% at 100% 0%, rgba(28,61,43,.04) 0%, rgba(28,61,43,0) 60%);
  background-repeat: no-repeat, no-repeat;
  background-position: right -20px top -24px, center;
  background-size: 108px auto, cover;
}
/* No position rule on the children. An element's background-image paints
   beneath all of its descendants by definition, so the content is already on
   top; forcing position:relative on every direct child of every Card in the
   app only risked re-anchoring somebody's absolutely-positioned descendant.
   NOTE: no backticks in this block — the stylesheet is a JS template literal
   and a stray backtick ends it. */

/* ── Sidebar footer plate ────────────────────────────────────────────────
   On a short window this plate left almost no room for the nav list, so opening
   a group pushed items behind it and they read as truncated.

   The height is all-or-nothing, NOT scaled. The artwork is bottom-anchored and
   cropped with object-fit:cover, so trimming the height eats into the wave from
   the top and leaves a sliver — shrinking it was exactly the broken notch the
   sbFooterH comment warns about. On a short screen it is dropped entirely
   instead, which frees the same space without mangling the image. The nav list
   then owns that space and scrolls on its own. */
.ash-sb-footer { height: 288px; }
@media (max-height: 820px) { .ash-sb-footer { display: none !important; } }

/* Dish-name-mapping list. Unscoped — it lives in a portalled dialog.
   Four fixed tracks so the SOP controls form a real column: status marker,
   dish name, the select, the action slot. The action slot is always present
   (empty where there is no action) so nothing shifts row to row. */
.kh-mapbody { container-type: inline-size; }
.kh-maprow {
  display: grid; align-items: center; gap: 12px;
  grid-template-columns: 24px minmax(0, 1fr) 226px 30px;
  transition: background .16s ease;
}
@container (max-width: 620px) {
  /* Too narrow for a side-by-side column — the select drops under the name and
     spans the text and action tracks. */
  .kh-maprow { grid-template-columns: 24px minmax(0, 1fr) 30px; row-gap: 9px; }
  .kh-maprow > *:nth-child(3) { grid-column: 2 / 3; grid-row: 2; }
  .kh-maprow > *:nth-child(4) { grid-column: 3 / 4; grid-row: 2; }
}
.kh-maprow:hover { background: ${K.brandSoft} !important; }
.kh-mapsel { transition: border-color .16s ease, background .16s ease; }
.kh-mapsel:hover { border-color: ${K.brand} !important; }
.kh-maprow-del { transition: background .16s ease, border-color .16s ease, color .16s ease; }
.kh-maprow-del:hover { background: ${K.dangerBg} !important; border-color: ${K.dangerBorder} !important; color: ${K.danger} !important; }
.kh-chipfilter { transition: filter .16s ease, box-shadow .16s ease; }
.kh-chipfilter:hover { filter: brightness(.96); }

/* Yield entry — brand focus ring instead of the browser default blue. */
.kh-yieldinput { transition: border-color .16s ease, box-shadow .16s ease; }
.kh-yieldinput:focus { border-color: ${K.brand} !important; box-shadow: 0 0 0 3px rgba(28,61,43,.13) !important; }
/* Step undo — ghost until hovered. */
.kh-undobtn { transition: background .16s ease, border-color .16s ease, color .16s ease; }
.kh-undobtn:hover { background: ${K.warnBg} !important; border-color: ${K.warnBorder} !important; color: ${K.warn} !important; }
/* Sign-off is the one irreversible button on the screen — it lifts on hover. */
.kh-signoff { transition: filter .16s ease, box-shadow .16s ease; }
.kh-signoff:hover { filter: brightness(.94); }

/* Toasts. Bottom-right on desktop, full width along the bottom on a phone so
   the message is not squeezed into a corner. The wrapper ignores pointer
   events; only the toast itself accepts them, so it never blocks the UI. */
/* Top-centre, where a browser alert appears - this is the thing replacing it,
   and a message that lands in the corner gets missed when the eye is on the
   middle of the screen. */
.kh-toast-wrap {
  position: fixed; top: 22px; left: 50%; transform: translateX(-50%); z-index: 10001;
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  pointer-events: none;
}
@keyframes kh-toast-in { from { opacity: 0; transform: translateY(-14px) scale(.98); } to { opacity: 1; transform: none; } }
/* Dashboard alert pair (phones): a lone alert takes the whole row, and the
   row disappears when there are none (its grid style is inline). */
/* A lone tile spans the row. Counted by .dash-atile, because an open alert's
   bottom sheet (position:fixed, so not a grid item) is also a child here. */
.dash-alerts:not(:has(> .dash-atile ~ .dash-atile)) > .dash-atile { grid-column: 1 / -1; }
.dash-alerts:empty { display: none !important; }
/* Each alert keeps its slot (an "all clear" .is-clear card when its count is
   0), so the row no longer flips between one and two cards. Nothing to act
   on at all - both clear - and the whole row goes. */
.dash-alerts:not(:has(> .dash-atile:not(.is-clear))) { display: none !important; }
/* Dashboard's picked-day bottom sheet (phones). */
@keyframes dash-sheet-up { from { transform: translateY(100%); } to { transform: none; } }
@keyframes dash-scrim-in { from { opacity: 0; } to { opacity: 1; } }
.dash-daysheet { animation: dash-scrim-in .18s ease-out both; }
.dash-daysheet-panel { animation: dash-sheet-up .28s cubic-bezier(.22,1,.36,1) both; }
@media (prefers-reduced-motion: reduce) { .dash-daysheet, .dash-daysheet-panel { animation: none !important; } }
@keyframes kh-toast-up { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: none; } }
.kh-toast { animation: kh-toast-in .24s cubic-bezier(.22,1,.36,1) both; }
/* Phone: a snackbar along the bottom, not a card across the top. At the top
   it covered the app bar (menu, Sync, Add Event), and in the same warm card
   colour as the page it read as one more card stacked on the others. Dark
   ink here so it plainly floats above the page; the tone lives in the round
   icon (green tick, red alert) instead of a 3px top stripe. Inline styles,
   hence !important. Every KToast in the app gets this on a phone. */
@media (max-width: 640px) {
  .kh-toast-wrap {
    left: 12px; right: 12px; top: auto; transform: none; align-items: stretch;
    bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  }
  .kh-toast {
    min-width: 0 !important; max-width: none !important;
    gap: 12px !important; padding: 11px 10px 11px 12px !important;
    background: #1B231F !important; border: none !important; border-radius: 14px !important;
    box-shadow: 0 10px 28px rgba(10,16,12,.28), 0 2px 6px rgba(10,16,12,.18) !important;
    animation-name: kh-toast-up;
  }
  .kh-toast-ico {
    width: 30px !important; height: 30px !important; border-radius: 50% !important;
    background: var(--toast-fg) !important; color: #FFFFFF !important; border: none !important;
  }
  .kh-toast-ico svg { width: 16px !important; height: 16px !important; }
  .kh-toast-title { color: #FFFFFF !important; font-size: 14px !important; }
  .kh-toast-body { color: rgba(255,255,255,.7) !important; font-size: 12.5px !important; margin-top: 1px !important; line-height: 1.4 !important; }
  .kh-toast-x {
    width: 32px !important; height: 32px !important; background: transparent !important;
    border: none !important; color: rgba(255,255,255,.7) !important;
  }
}
@media (prefers-reduced-motion: reduce) { .kh-toast { animation: none !important; } }

/* Modal close button — same portal caveat as above, so it is unscoped too. */
.kh-modal-x { transition: background .16s ease, color .16s ease, border-color .16s ease; }
.kh-modal-x:hover { background: ${K.brandBg} !important; color: ${K.brand} !important; border-color: ${K.brandBorder} !important; }

/* Dialog entrance — a short rise, not a bounce. Disabled for reduced motion. */
@keyframes kh-modal-in { from { opacity: 0; transform: translateY(10px) scale(.985); } to { opacity: 1; transform: none; } }
@keyframes kh-scrim-in { from { opacity: 0; } to { opacity: 1; } }
.kh-modal-card { animation: kh-modal-in .22s cubic-bezier(.22,1,.36,1) both; }
.kh-modal-scrim { animation: kh-scrim-in .18s ease both; }
@media (prefers-reduced-motion: reduce) {
  .kh-modal-card, .kh-modal-scrim { animation: none !important; }
}

/* Inputs inside the scope get the accent focus ring instead of the gold one */
.kh-scope input:focus, .kh-scope select:focus, .kh-scope textarea:focus {
  border-color: ${K.accent} !important;
  box-shadow: 0 0 0 3px rgba(37,99,235,.14) !important;
}

/* ── Kitchen Stations grid ──
   Header and rows share this template so columns always line up.
   Narrow screens progressively drop the numeric columns. */
/* The name column (2nd track) used minmax(0,1fr) — an explicit 0 floor,
   so once the row got narrower than the sum of the OTHER tracks' own
   floors (the fixed px columns plus the Cooked-progress track's own
   minmax(90/120px,1fr)), the grid's sizing algorithm satisfied every
   other track's floor first and let this one collapse toward 0 instead —
   station names disappearing, and at the point two tracks both near 0
   their cells visually overlapped enough that a tap meant for a neighbour
   (caught by an audit's click-test) landed on .kh-col-dishes instead.
   minmax(80px,1fr) keeps a readable floor here like every other track
   already had. */
.kh-scope .kh-strow {
  display: grid;
  grid-template-columns: 34px minmax(80px,1fr) 76px 76px minmax(120px,1fr) 116px 26px;
  align-items: center;
  gap: 12px;
}
@media (max-width: 1100px) {
  .kh-scope .kh-strow { grid-template-columns: 34px minmax(80px,1fr) 76px minmax(90px,1fr) 116px 26px; }
  .kh-scope .kh-col-ready { display: none; }
}
@media (max-width: 780px) {
  .kh-scope .kh-strow { grid-template-columns: 28px minmax(80px,1fr) 100px 26px; gap: 10px; }
  /* !important: the progress cell carries an inline display:flex, which beat
     this rule - the hidden column stayed, pushed Status half off the row and
     dropped the chevron onto a second line. */
  .kh-scope .kh-col-dishes, .kh-scope .kh-col-progress { display: none !important; }
}

/* ── Collect-from-store ingredient list ──
   Category cards pack into columns; each card collapses on its own, which is
   what keeps a 28-item aisle from stretching the grid. align-items:start so a
   short card never stretches to match a tall neighbour. */
.kh-scope .kh-catgrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(400px, 1fr));
  gap: 14px;
  align-items: stretch;   /* every card in a row is the same height */
}
/* Card is a column so the header stays put and the body takes the slack. */
.kh-scope .kh-catcard { display: flex; flex-direction: column; }
/* A 28-item aisle would otherwise make its whole row enormous — cap the body
   and let just that card scroll. */
.kh-scope .kh-catbody { flex: 1; overflow-y: auto; max-height: 360px; }
.kh-scope .kh-catbody::-webkit-scrollbar { width: 4px; }

/* The hub's own scroll box (everything under the fixed tab strip). Its
   scrollbar ran the full height of the page as a visible grey rail beside the
   content, so it is hidden. Scrolling itself is untouched - wheel, trackpad,
   touch, keyboard and scrollIntoView all still work. */
.kh-scope .kh-hubscroll { scrollbar-width: none; -ms-overflow-style: none; }
.kh-scope .kh-hubscroll::-webkit-scrollbar { width: 0; height: 0; }

/* Any small panel that scrolls inside a rounded box - dropdown menus, picker
   lists. The default rail is a hard grey line that runs the full height and
   meets the rounded corner as a straight edge. This one is a floating pill
   with nothing behind it, inset by a transparent border so it never touches
   the corner. UNSCOPED: some of these panels are portalled out of .kh-scope. */
.kh-thinscroll { scrollbar-width: thin; scrollbar-color: ${K.lineStrong} transparent; }
.kh-thinscroll::-webkit-scrollbar { width: 10px; height: 10px; }
.kh-thinscroll::-webkit-scrollbar-track { background: transparent; }
.kh-thinscroll::-webkit-scrollbar-thumb {
  background: ${K.lineStrong};
  border-radius: 999px;
  border: 3px solid transparent;
  background-clip: padding-box;
}
.kh-thinscroll::-webkit-scrollbar-thumb:hover { background: ${K.textFaint}; background-clip: padding-box; }
.kh-thinscroll::-webkit-scrollbar-corner { background: transparent; }

/* The shell's scrolling panes — the content area and the sidebar nav — were on
   the browser's default bar, which on Windows is a wide grey gutter sitting
   between the sidebar and the cards.
   Thin on a pointer device, because there the bar is also the only thing that
   says how far down the page goes. Gone entirely on a tablet, where scrolling
   is a swipe and the bar is a stripe of chrome across the artwork for nothing.
   overflow stays auto in both cases: this hides the bar, it does not stop the
   pane scrolling. */
.kh-shellscroll { scrollbar-width: thin; scrollbar-color: ${K.lineStrong} transparent; }
.kh-shellscroll::-webkit-scrollbar { width: 10px; height: 10px; }
.kh-shellscroll::-webkit-scrollbar-track { background: transparent; }
.kh-shellscroll::-webkit-scrollbar-thumb {
  background: ${K.lineStrong};
  border-radius: 999px;
  border: 3px solid transparent;
  background-clip: padding-box;
}
.kh-shellscroll::-webkit-scrollbar-thumb:hover { background: ${K.textFaint}; background-clip: padding-box; }
@media (max-width: 1150px) {
  .kh-shellscroll { scrollbar-width: none; }
  .kh-shellscroll::-webkit-scrollbar { width: 0; height: 0; }
}

/* Big clickable panels — the CSV dialog's download row, its file picker.
   They carry .kh-btn but no .kh-btn-<variant>, so none of the variant hover
   rules above ever matched them and a click produced no visible change at all.
   Unscoped: these live in dialogs, which are sometimes portalled out of
   .kh-scope. The ripple ink is currentColor at .17 opacity, so a panel that
   wants visible ink has to set a real colour of its own — a pale inherited grey
   on a pale panel is invisible, which is what made the row feel dead.
   NOTE: no backticks in this block — the stylesheet is a JS template literal
   and a stray backtick ends it. */
.kh-pressrow { transition: background .14s ease, border-color .14s ease, transform .08s ease; }
.kh-pressrow:hover { background: ${K.brandBg} !important; border-color: ${K.brand} !important; }
.kh-pressrow:active { transform: scale(.995); background: ${K.brandBgHover} !important; }
/* Amber variant for the upload panel, which is the destructive path. */
.kh-pressrow.is-warn:hover { background: ${K.warnBorder} !important; border-color: ${K.warn} !important; }
.kh-pressrow.is-warn:active { background: ${K.warnBg} !important; }
/* ── Motion ───────────────────────────────────────────────────────────────
   Three jobs only, all tied to something the user did or is waiting for:
   panels arriving, a pick registering, and a number changing. Nothing loops
   and nothing moves on its own: movement you notice while reading is what
   makes a screen tiring.
   Every rule here is switched off wholesale under prefers-reduced-motion,
   the same guard the ripple already honours. */
@keyframes kh-rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
@keyframes kh-pop  { 0% { transform: scale(.55); opacity: 0; } 62% { transform: scale(1.14); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }
@keyframes kh-tick { 0% { transform: translateY(-5px); opacity: 0; } 100% { transform: none; opacity: 1; } }

/* Panels arriving. The fill mode is both, so the element is already hidden
   before the first frame paints - otherwise it flashes at full opacity and
   then animates. NOTE: no backticks in this block, the stylesheet is a JS
   template literal and a stray backtick ends it. */
.kh-rise { animation: kh-rise .42s cubic-bezier(.22,1,.36,1) both; }

/* A pick registering. Overshoots slightly, because the whole point is to be
   felt at the edge of vision while the eye is still on the card. */
.kh-pop { animation: kh-pop .3s cubic-bezier(.34,1.56,.64,1) both; }

/* A number changing. Keyed on the value in JSX so React remounts the span and
   the animation replays - a CSS transition cannot animate a text swap. */
.kh-tick { animation: kh-tick .28s ease both; }

@media (prefers-reduced-motion: reduce) {
  .kh-rise, .kh-pop, .kh-tick { animation: none !important; }
}

/* ── Menu-builder controls ────────────────────────────────────────────────
   Every control on that screen is a bare .kh-btn - none of them carries a
   kh-btn-<variant>, so not one of the variant hovers above reaches them, and
   the global button:hover brightness(1.08) in styles.js does nothing at all to
   a white or transparent face. That is why the screen felt dead under the
   pointer. !important throughout, for the usual reason: the values these
   override are painted inline.
   The transition is declared here too - .kh-btn only gets one inside
   .kh-scope, and this screen is not wrapped in it. */
.kh-deptbtn, .kh-secpill, .kh-secx, .kh-dietchip, .kh-subtab, .kh-backbtn, .kh-pickchip {
  transition: background .16s ease, border-color .16s ease, color .16s ease, filter .16s ease;
}

.kh-deptbtn:hover { background: ${K.sageBg} !important; border-color: ${K.sageBorder} !important; }
.kh-deptbtn.is-on:hover { background: ${K.sageBorder} !important; border-color: ${K.sage} !important; }

.kh-backbtn:hover { background: ${K.brandBg} !important; border-color: ${K.brandBorder} !important; }

/* A selected pill is solid brand carrying white text, so its hover has to go
   darker. Tinting it the way the idle pill is tinted would put white text on a
   pale ground and make the label vanish at exactly the moment it is aimed at. */
.kh-secpill:hover { background: ${K.brandBg} !important; border-color: ${K.brandBorder} !important; }
.kh-secpill.is-on:hover { background: ${K.brandHover} !important; border-color: ${K.brandHover} !important; }
.kh-secx:hover { background: ${K.dangerBg} !important; border-color: ${K.danger} !important; color: ${K.danger} !important; }

/* Diet chips and pick chips take their on-state fill from data, not from a
   token, so their hover cannot name a colour - it darkens whatever is there.
   :not(.is-on) is load-bearing. The on-rule only sets filter, so without it the
   idle rule would still repaint the background and a selected red chip would
   turn pale green under the pointer - which is what it did. */
.kh-dietchip:not(.is-on):hover { background: ${K.brandBg} !important; border-color: ${K.brandBorder} !important; }
.kh-dietchip.is-on:hover { filter: brightness(.93) !important; }
.kh-pickchip:not(.is-on):hover { background: ${K.brandBg} !important; border-color: ${K.brandBorder} !important; }
.kh-pickchip.is-on:hover { filter: brightness(.93) !important; }

.kh-subtab:hover { background: ${K.brandBg} !important; }
.kh-subtab.is-on:hover { background: ${K.brandHover} !important; }

/* Config rows. No motif: repeated down a list of rows the leaf outline read
   as a pattern rather than as texture, and it sat right where the eye travels
   between a row name and its stepper. */
.kh-cfgrow { transition: background-color .16s ease, border-color .16s ease; }
.kh-cfgrow:hover { border-color: ${K.sage} !important; }
/* The stepper keys share one outline, so they highlight rather than repaint -
   a filled face here would break the segmented control into three buttons. */
.kh-stepkey { transition: background .14s ease; }
.kh-stepkey:hover:not(:disabled) { background: ${K.sageBgHover} !important; }

/* Menu-builder dish cards. Unscoped: that view takes over the window and is
   not wrapped in .kh-scope. Same translateY-flicker risk as .kh-sopcard
   (see its comment) — a cursor resting near the card's top edge moves out
   from under it the instant the lift applies, dropping :hover and looping.
   Shadow alone still reads as "lifted" without moving the box. */
.kh-dishcard { transition: box-shadow .12s ease; }
.kh-dishcard:hover { box-shadow: ${K.shadowLift} !important; }

/* Proposal rows. Unscoped: this screen is not inside .kh-scope. */
.kh-proprow { transition: background .14s ease; }
.kh-proprow:hover { background: ${K.surfaceAlt} !important; }

/* Bare icon buttons inside table rows. They had no rule at all, so like the
   panels above they looked clickable and produced nothing on hover or click. */
.kh-scope .kh-iconbtn { transition: background .14s ease, color .14s ease; }
.kh-scope .kh-iconbtn:hover { background: ${K.brandBg} !important; color: ${K.brandText} !important; }

/* Sage variant for the secondary panel, so hovering it does not borrow the
   brand green that the dialog's primary button already owns. */
.kh-pressrow.is-sage:hover { background: ${K.sageBgHover} !important; border-color: ${K.sage} !important; }
.kh-pressrow.is-sage:active { background: ${K.sageBorder} !important; }

/* Closing-tab dish cards — three up. Fixed tracks rather than auto-fill: the
   card holds two number fields side by side and a notes field under them, and
   below about 300px those stop fitting, so the column count steps down at
   widths we choose instead of wherever auto-fill happens to break. */
.kh-scope .kh-closegrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  align-items: start;
  margin-top: 10px;
}
@media (max-width: 1240px) { .kh-scope .kh-closegrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px)  { .kh-scope .kh-closegrid { grid-template-columns: minmax(0, 1fr); } }

/* Closing-tab calendar. Only a clickable cell lights up — a future date has
   nothing to open, so hovering one must not suggest that it does. */
.kh-scope .kh-calcell { transition: background .14s ease; }
.kh-scope .kh-calcell:hover { background: ${K.surfaceAlt} !important; }

/* Any day-grid calendar on phone (Closing, Dashboard, Kitchen Hub Planning
   and Analytics all share this markup): a day cell is ~50px wide there,
   nowhere near enough for a venue-name chip to read without overflowing —
   that overflow, not the grid itself, was the "janky" mobile calendar.
   Below 680px each day switches to plain dots (no text) and shrinks a
   little, since dots need far less vertical room than a chip. The grid
   itself (7 columns, click-to-pick-a-date) is unchanged at every width.
   .ash-shell alongside .kh-scope since Dashboard's calendar isn't inside
   a .kh-scope wrapper, only the top-level admin shell (see line ~257). */
.kh-scope .kh-calcellbox, .ash-shell .kh-calcellbox { min-height: 68px; }
.kh-scope .kh-calchips, .ash-shell .kh-calchips { display: flex; }
.kh-scope .kh-caldots, .ash-shell .kh-caldots { display: none; }
@media (max-width: 680px) {
  .kh-scope .kh-calcellbox, .ash-shell .kh-calcellbox { min-height: 50px; }
  .kh-scope .kh-calchips, .ash-shell .kh-calchips { display: none; }
  .kh-scope .kh-caldots, .ash-shell .kh-caldots { display: flex; }
}

/* Selects inside the SOP editors. The native control draws an OS arrow in an
   OS font, which is exactly what made the unit column look foreign among our
   own fields. appearance:none strips it; the caret below is ours. The right
   padding is what keeps a long unit from running under the caret. */
.kh-scope .kh-select {
  -webkit-appearance: none; -moz-appearance: none; appearance: none;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2361708C' stroke-width='2.1' stroke-linecap='round' stroke-linejoin='round'><path d='M5.5 9.5l6.5 6 6.5-6'/></svg>");
  background-repeat: no-repeat;
  background-position: right 10px center;
  background-size: 15px 15px;
  padding-right: 32px !important;
}
.kh-scope .kh-select::-ms-expand { display: none; }

/* ── Recipe SOPs — category cards ──────────────────────────────────────────
   auto-fill, NOT auto-fit: auto-fit collapses the empty tracks, so a filtered
   search that leaves one match would stretch that card across the whole row. */
.kh-scope .kh-sopgrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(188px, 1fr));
  gap: 14px;
  align-items: stretch;
}
@media (max-width: 700px) {
  .kh-scope .kh-sopgrid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
}
/* Recipe rows inside a category. Two up on a desktop, one up once a column can
   no longer hold a 74px tile plus a name plus the two right-hand controls. */
.kh-scope .kh-soprows {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 10px;
  align-items: start;
}
/* The card's own colours are inline, so every hover rule that repaints one
   needs !important to win. Not on transform - nothing sets that inline.
   translateY(-3px) used to be here too, but in this tightly-packed grid
   (10px gap) lifting the card moved it out from under a stationary cursor,
   dropping :hover, snapping it back down, and re-triggering :hover — an
   infinite flicker as long as the mouse stayed still over a card. The
   shadow/border change alone still reads as "lifted" without moving the box. */
.kh-scope .kh-sopcard { transition: box-shadow .16s ease, border-color .16s ease; }
.kh-scope .kh-sopcard:hover { border-color: ${K.brandBorder} !important; box-shadow: ${K.shadowLift} !important; }
.kh-scope .kh-sopcard:hover .kh-sopgo { background: ${K.brand} !important; border-color: ${K.brand} !important; color: #FFFFFF !important; }
/* The "..." button only appears on hover or focus, so 13 cards do not read as
   13 menus. Focus-within keeps it reachable from the keyboard. */
.kh-scope .kh-sopmenu { opacity: 0; transition: opacity .15s ease; }
.kh-scope .kh-sopcard:hover .kh-sopmenu,
.kh-scope .kh-sopcard:focus-within .kh-sopmenu,
.kh-scope .kh-sopmenu.is-open { opacity: 1; }
.kh-scope .kh-sopmenu:hover { background: ${K.brandBg} !important; border-color: ${K.brandBorder} !important; color: ${K.brandText} !important; }
.kh-scope .kh-sopadd:hover { background: ${K.brandBg} !important; border-color: ${K.brand} !important; }
/* Coarse pointers never hover, so the menu would be unreachable on a tablet. */
@media (hover: none) {
  .kh-scope .kh-sopmenu { opacity: 1; }
}

/* One ingredient row: emoji · name · qty · unit · collect toggle.
   The row is inert; only .kh-ingcheck at the end is interactive.
   The name column is a free 1fr so long names wrap instead of truncating. */
.kh-scope .kh-ingrow {
  display: grid;
  grid-template-columns: 26px minmax(0,1fr) auto 34px auto;
  align-items: center;
  gap: 12px;
}
.kh-scope .kh-ingcheck { transition: background .16s ease, border-color .16s ease !important; }
.kh-scope .kh-ingcheck:hover { filter: none; background: ${K.accentSoft} !important; border-color: ${K.accentBorder} !important; }
.kh-scope .kh-ingcheck:focus-visible { outline: none; background: ${K.accentSoft} !important; border-color: ${K.accent} !important; }

/* Rows size to their CARD, not the viewport — two cards side by side on a wide
   screen are still narrow. Container queries are the only way to get that
   right; where they are unsupported the viewport fallback below still fires. */
.kh-scope .kh-catcard { container-type: inline-size; }
/* Container queries need a containment context that is not also the flex column
   above, so the body carries its own. */
.kh-scope .kh-catbody { container-type: inline-size; }
@container (max-width: 520px) {
  .kh-scope .kh-ing-marklabel { display: none; }
  .kh-scope .kh-ingrow { grid-template-columns: 26px minmax(0,1fr) auto 30px auto; gap: 10px; }
}
@container (max-width: 400px) {
  .kh-scope .kh-ing-unit { display: none; }
  .kh-scope .kh-ingrow { grid-template-columns: 24px minmax(0,1fr) auto auto; gap: 9px; }
}
@media (max-width: 620px) {
  .kh-scope .kh-ingrow { grid-template-columns: 24px minmax(0,1fr) auto auto; gap: 8px; }
  .kh-scope .kh-ing-unit { display: none; }
  .kh-scope .kh-ing-marklabel { display: none; }
}

/* Stat tiles wrap into a responsive grid rather than a rigid flex row */
.kh-scope .kh-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(148px, 1fr));
  gap: 12px;
}

/* Cards that respond to the pointer. Add .kh-lift to any card. Same
   translateY-flicker risk as .kh-sopcard (see its comment above) — dropped
   the position shift, kept shadow/border as the "lifted" cue. */
.kh-scope .kh-lift { transition: box-shadow .18s var(--ease-luxury), border-color .18s ease; }
.kh-scope .kh-lift:hover { box-shadow: ${K.shadowLift} !important; border-color: ${K.lineStrong} !important; }

/* Stat tiles: a plain grey border change is invisible on a white card, so the
   hover picks up the accent border + an accent-tinted shadow. */
.kh-scope .kh-stat:hover {
  border-color: ${K.accentBorder} !important;
  box-shadow: 0 6px 22px rgba(37,99,235,.16) !important;
}

/* ══ APP SHELL ══
   Sidebar / topbar chrome. Global (not under .kh-scope) because the shell
   wraps every screen. All names are prefixed .ash- so they cannot collide. */

/* The global stylesheet applies a brightness filter to every button hover,
   which washes out white/ghost chrome. Opt these out and give them real states. */
.ash-nav, .ash-iconbtn, .ash-btn, .ash-menu-item, .ash-result, .ash-userchip { transition: background .16s ease, color .16s ease, border-color .16s ease, box-shadow .16s ease !important; }
.ash-nav:hover, .ash-iconbtn:hover, .ash-btn:hover, .ash-menu-item:hover, .ash-result:hover, .ash-userchip:hover { filter: none; }

/* ── Sidebar logo ──
   Settles in once on mount, then a gold sheen sweeps the lettering every few
   seconds. The sheen is masked BY the logo art, so the highlight rides the
   letterforms instead of a rectangle passing over them — that masking is the
   whole difference between "premium" and "banner ad". */
@keyframes ash-logo-in {
  from { opacity: 0; transform: translateY(7px); }
  to   { opacity: 1; transform: none; }
}
@keyframes ash-logo-sheen {
  0%        { background-position: -150% 0; }
  55%, 100% { background-position:  250% 0; }
}
.ash-logo-wrap { position: relative; display: block; }
.ash-logo { animation: ash-logo-in .75s var(--ease-luxury) both; }
.ash-logo-sheen {
  position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(105deg, transparent 40%, rgba(216,172,62,.9) 50%, transparent 60%);
  background-size: 220% 100%;
  animation: ash-logo-sheen 7s ease-in-out 1.4s infinite;
  -webkit-mask-image: var(--logo-mask); mask-image: var(--logo-mask);
  -webkit-mask-size: contain;          mask-size: contain;
  -webkit-mask-repeat: no-repeat;      mask-repeat: no-repeat;
  -webkit-mask-position: center;       mask-position: center;
}
/* Without mask support the sheen would be a plain rectangle sliding over the
   logo, which looks broken — drop it rather than show that. */
@supports not ((mask-image: url(#m)) or (-webkit-mask-image: url(#m))) {
  .ash-logo-sheen { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .ash-logo { animation: none; }
  .ash-logo-sheen { display: none; }
}

/* ── Boot screen ──
   Indeterminate bar: the app cannot report real progress (several Supabase
   loads run in parallel), so a sweeping bar is honest where a filling one
   would not be. */
@keyframes ash-boot-in {
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: none; }
}
@keyframes ash-boot-sweep {
  0%   { transform: translateX(-100%); }
  100% { transform: translateX(320%); }
}
.ash-boot      { animation: ash-boot-in .55s var(--ease-luxury) both; }
.ash-boot-mark { animation: ash-boot-in .55s var(--ease-luxury) both; }
.ash-boot-bar  { animation: ash-boot-sweep 1.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .ash-boot, .ash-boot-mark { animation: none; }
  .ash-boot-bar { animation: none; transform: none; width: 100% !important; }
}

/* Collapsible section header */
.ash-navgroup { transition: background .16s ease !important; }
.ash-navgroup:hover { filter: none; background: rgba(28,61,43,.05) !important; }

/* Sidebar nav item — hover is a warm tint off the ivory panel. */
.ash-nav:hover { background: rgba(28,61,43,.055) !important; color: ${K.sbText} !important; }
/* Active row is a solid deep-green plate — keep the label white, just lift it. */
.ash-nav.is-active:hover { background: #24523A !important; color: ${K.sbActiveText} !important; }

/* Round icon buttons in the topbar / sidebar */
.ash-iconbtn:hover { background: ${K.surfaceHover} !important; border-color: ${K.lineStrong} !important; color: ${K.text} !important; }

/* Header buttons */
.ash-btn-ghost:hover { background: ${K.surfaceHover} !important; border-color: ${K.lineStrong} !important; color: ${K.text} !important; }
.ash-btn-accent:hover { background: ${K.accentHover} !important; box-shadow: 0 6px 18px rgba(37,99,235,.34) !important; }

/* Avatar / user chip + its dropdown */
.ash-userchip:hover { background: ${K.surfaceHover} !important; border-color: ${K.lineStrong} !important; }
.ash-menu-item:hover { background: ${K.surfaceHover} !important; }
.ash-menu-item.is-danger:hover { background: ${K.dangerBg} !important; color: ${K.danger} !important; }

/* Search field — still used by the collect-from-store ingredient search.
   (.ash-result and .ash-search-wrap went with the topbar search box.) */
.ash-search { transition: border-color .16s ease, box-shadow .16s ease, background .16s ease; }
.ash-search:hover { border-color: ${K.lineStrong} !important; }
.ash-search:focus-within { border-color: ${K.accent} !important; box-shadow: 0 0 0 3px rgba(37,99,235,.14) !important; }
.ash-search input:focus { box-shadow: none !important; border-color: transparent !important; }

/* ── Mobile shell (V94) — the floating sidebar becomes a slide-in drawer ──
   Desktop keeps it as a normal flex sibling (pushes content aside); on a
   phone it's taken out of flow as a fixed overlay instead, so the content
   underneath stays full-width and the sidebar floats on top. No JS-driven
   open/close animation — App.jsx's existing sideOpen already mounts/unmounts
   it (same as desktop), so opening it is just a position/z-index change, not
   a new interaction to build. The backdrop only has to exist for this: it's
   display:none on desktop. */
.ash-sidebar-backdrop { display: none; }
.ash-ico-wide { display: flex; }
.ash-ico-narrow { display: none; }
/* Kitchen Hub, laptop, sidebar shut: the Expand button used to sit alone on a
   row of its own above the tab strip (Kitchen Hub has no header plate, and its
   #kh-hdr-slot is empty outside SOPs). That row is folded away and the button
   joins the tab strip as its first pill, same height and shape as the tabs.
   Only when the slot is empty - SOPs' "Back to Recipes" keeps the normal row -
   and never on a phone, where the slot carries the title. */
@media (min-width: 641px) {
  .ash-hdrrow:has(> .ash-iconbtn):has(> #kh-hdr-slot:empty) { height: 0; padding-top: 0 !important; overflow: visible;
    align-items: flex-start !important; }
  .ash-hdrrow:has(> .ash-iconbtn):has(> #kh-hdr-slot:empty) > .ash-iconbtn { margin-top: 18px; }
  /* Kitchen Hub only (its row is the one holding #kh-hdr-slot directly): the
     button wears the tab pill - same size, shape and colours - on both rows. */
  .ash-hdrrow:has(> #kh-hdr-slot) > .ash-iconbtn { width: 42px !important; height: 42px !important; border-radius: 999px !important;
    background: #FFFFFF !important; border-color: ${K.tabBarLine} !important; color: ${K.tabIdleText} !important; }
  .ash-hdrrow:has(> #kh-hdr-slot) > .ash-iconbtn:hover { background: ${K.surfaceHover} !important; color: ${K.text} !important; }
  .ash-hdrrow:has(> .ash-iconbtn):has(> #kh-hdr-slot:empty) ~ .kh-shellscroll .kh-hubtabs { padding-left: 54px; }
}
/* The compact shell (<= 1024px) pads the page 12px instead of 18px. */
@media (min-width: 641px) and (max-width: 1024px) {
  .ash-hdrrow:has(> .ash-iconbtn):has(> #kh-hdr-slot:empty) > .ash-iconbtn { margin-top: 12px; }
}
@media (max-width: 1024px) {
  .ash-shell .ash-sidebar {
    position: fixed !important;
    top: 10px !important; bottom: 10px !important; left: 10px !important;
    width: min(82vw, 300px) !important;
    margin: 0 !important;
    z-index: 50 !important;
  }
  .ash-shell .ash-sidebar-backdrop {
    display: block;
    position: fixed; inset: 0; z-index: 49;
    background: rgba(10,16,12,.45);
  }
  /* The 32px side gutter every admin screen's scroll container uses (set
     inline at each render site in App.jsx) is fine on desktop but wastes a
     tenth of a phone's width on both edges. */
  .ash-shell .kh-shellscroll { padding: 14px 12px 20px !important; }
}
/* Brand plate on a phone (admin shell and section-tablet shell alike). The
   plate row kept its 32px desktop gutter, and the title block's 320px
   flex-basis could not fit beside the badge, so the title wrapped UNDER the
   icon and the Expand button sat beside a squeezed card. Inline styles win
   over classes, hence the !important on every repaint here. */
@media (max-width: 1024px) {
  .ash-hdrrow { padding: 8px 12px 0 !important; gap: 8px !important; }
  .ash-hdrrow ~ .kh-shellscroll { padding: 12px 12px 20px !important; }
  .ash-hdrrow > .ash-iconbtn { width: 40px !important; height: 40px !important; border-radius: 12px !important; }
  .ash-plate { padding: 8px 12px !important; gap: 10px !important; border-radius: 16px !important; min-height: 40px; }
  .ash-plate-badge { width: 36px !important; height: 36px !important; border-radius: 11px !important; box-shadow: none !important; }
  .ash-plate-badge svg { width: 18px !important; height: 18px !important; }
  .ash-plate-text { flex: 1 1 0 !important; }
  .ash-plate-title { font-size: 19px !important; line-height: 1.15 !important; letter-spacing: -0.2px !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ash-plate-text > div:nth-child(2) { margin-top: 2px !important; font-size: 11.5px !important; gap: 4px 10px !important; }
  .ash-plate-text > div:nth-child(2) svg { width: 12px !important; height: 12px !important; }
  .ash-plate-leaf { display: none !important; }
  /* Dashboard on a phone: the slot it portals its app bar into goes
     display:contents, so the Expand button and the app bar share one line
     (wrap stays as a guard for anything wider portalled in later). */
  .ash-hdrrow-dash { flex-wrap: wrap !important; row-gap: 10px !important; }
  /* The app bar stays put while the page scrolls under it; with no bottom
     edge the scrolled calendar ran straight into the title line and read as
     overlapping it. A little air and a hairline make it a defined bar. */
  .ash-hdrrow-dash { padding-bottom: 10px !important; border-bottom: 1px solid ${K.cardWarmLine}; }
  .ash-hdrrow-dash ~ .kh-shellscroll { padding-top: 12px !important; }
  /* Menu and Sync are the same 40px white square with the same edge. */
  .ash-hdrrow-dash > .ash-iconbtn { background: #FFFFFF !important; border-color: ${K.cardWarmLine} !important; }
  /* The Expand button opens a slide-in drawer here, so it shows the
     familiar menu icon, in the title colour rather than muted grey. */
  .ash-hdrrow > .ash-iconbtn { color: ${K.hdrTitle} !important; }
  .ash-ico-wide { display: none !important; }
  .ash-ico-narrow { display: flex !important; }
  .ash-hdrrow-dash > .ash-dashslot { display: contents !important; }
}
/* Brand plate meta line on a phone (<=640px): the date and the live function
   ("GUEST (250 pax · 14:12)") used to wrap into five or six lines beside the
   badge. Now one line each, cut with an ellipsis, and the dot between them is
   dropped because they no longer sit side by side. Same text, same icons. */
@media (max-width: 640px) {
  .ash-plate-text > div:nth-child(2) { flex-direction: column; align-items: flex-start !important; flex-wrap: nowrap !important; gap: 1px !important; }
  .ash-plate-text > div:nth-child(2) > span { max-width: 100%; min-width: 0; white-space: nowrap; gap: 5px !important; }
  .ash-plate-text > div:nth-child(2) > span:not(:has(*)) { display: none !important; }
  .ash-plate-text > div:nth-child(2) > span > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ash-plate-text > div:nth-child(2) > span > svg { flex-shrink: 0; }
}
/* Transport on a phone (App.jsx adds .ash-hdrrow-app to its header row):
   the brand plate card becomes the same flat app bar Menu and Kitchen Hub
   have - 38px badge, 21px title, today's date as a small brand pill, the
   live event line under it - with a hairline under the bar. Same plate
   markup and data; only its look changes, and only at <=640px.
   NOTE: no backticks in this block (template literal). */
@media (max-width: 640px) {
  .ash-hdrrow-app { padding-bottom: 10px !important; border-bottom: 1px solid ${K.cardWarmLine}; }
  .ash-hdrrow-app ~ .kh-shellscroll { padding-top: 12px !important; }
  .ash-hdrrow-app > .ash-plate { background: transparent !important; border: none !important; box-shadow: none !important;
    padding: 0 !important; border-radius: 0 !important; gap: 10px !important; min-height: 0 !important; }
  .ash-hdrrow-app .ash-plate-badge { width: 38px !important; height: 38px !important; border-radius: 12px !important;
    box-shadow: 0 4px 12px rgba(28,61,43,.26), inset 0 1px 0 rgba(255,255,255,.12) !important; }
  .ash-hdrrow-app .ash-plate-badge svg { width: 19px !important; height: 19px !important; }
  .ash-hdrrow-app .ash-plate-title { font-size: 21px !important; line-height: 1.1 !important; }
  .ash-hdrrow-app .ash-plate-text > div:nth-child(2) { margin-top: 4px !important; gap: 3px !important; }
  .ash-hdrrow-app .ash-plate-text > div:nth-child(2) > span:first-child { padding: 2px 9px 2px 7px; border-radius: 999px;
    background: ${K.brandBg}; border: 1px solid ${K.brandBorder}; color: ${K.brandText}; font-size: 11px; font-weight: 600; line-height: 16px; }
  .ash-hdrrow-app .ash-plate-text > div:nth-child(2) > span:last-child:not(:first-child) { font-size: 11.5px; padding-left: 2px; }
}

/* Menu (Menu Packages) on a phone. The menu button used to sit alone on a
   row of its own and the tabs scrolled sideways with the last one cut off
   ("Reports and..."). Now: "Menu" + the open tab beside the menu button
   (App.jsx #mp-hdr-slot), and the tabs become one tray, every tab visible,
   icon beside label (compact) - same tray look as Kitchen Hub. Layout only: the tabs
   are the same buttons. Unscoped: the admin shell has no .kh-scope. */
/* Right end of the Menu tab row (MenuPackagesView #mp-tabs-end) - only shows
   when Dish library has put its All dishes / Sections toggle in it. */
.mp-tabs-end:empty { display: none !important; }
@media (max-width: 640px) {
  .mp-hdr-slot { display: flex !important; }
  /* The bar stays put while the page scrolls under it. With no bottom edge the
     scrolled tiles/text ran straight into the title and read as overlapping
     it - same fix the Dashboard app bar has (.ash-hdrrow-dash). */
  .ash-hdrrow:has(> .mp-hdr-slot) { padding-bottom: 10px !important; border-bottom: 1px solid ${K.cardWarmLine}; }
  .mp-tabs { display: grid !important; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr);
    gap: 3px !important; padding: 3px !important; margin-bottom: 12px !important; overflow: visible !important;
    background: rgba(251,250,245,.9); border: 1px solid ${K.cardWarmLine}; border-radius: 16px; box-shadow: ${K.shadowCard}; }
  /* Compact: icon beside the label (not over it), so the tray is ~40px tall
     instead of ~60; a long label ("Reports and Analysis") wraps to 2 lines. */
  .mp-tabs > .mp-tab { flex-direction: row; justify-content: center; gap: 6px !important; min-width: 0; min-height: 38px;
    padding: 5px 6px !important; border: none !important; box-shadow: none !important; border-radius: 12px !important;
    background: transparent !important; font-size: 11.5px !important; line-height: 1.15; letter-spacing: -0.1px;
    white-space: normal !important; text-align: left; }
  .mp-tabs > .mp-tab.is-on { background: ${K.tabActiveBg} !important; color: ${K.tabActiveText} !important; }
  .mp-tabs > .mp-tab svg { width: 15px; height: 15px; flex-shrink: 0; }
  .mp-tab-l { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
}

/* KSheet (KitchenUI.jsx) - the phone bottom sheet an opened dish moves into.
   Height in dvh where supported: iOS Safari's vh counts the area behind its
   toolbars, which pushed the sheet's last row (Mark prep done) off screen.
   Portalled to body, so these are not under .kh-scope's phone block. */
.kh-sheetpanel { max-height: 88vh; max-height: 88dvh; }
/* Prep Day ingredients inside the sheet: one line per ingredient, name left,
   quantity right, instead of a run-on paragraph of "name: qty" pairs. Full
   opacity - the 0.85 fade made 11px text hard to read on a phone. */
.kh-sheet .kh-ingbox { opacity: 1 !important; padding: 10px 12px 6px !important; border-radius: 12px !important; margin-bottom: 14px !important; }
.kh-sheet .kh-ingh { font-size: 11.5px !important; line-height: 1.4; margin-bottom: 4px !important; }
.kh-sheet .kh-inglist { display: flex !important; flex-direction: column; flex-wrap: nowrap !important; gap: 0 !important; }
.kh-sheet .kh-inglist > span { display: flex; justify-content: space-between; align-items: baseline; gap: 12px;
  font-size: 13px !important; line-height: 1.35; padding: 6px 0; border-top: 1px solid ${K.lineSoft}; }
.kh-sheet .kh-inglist > span:first-child { border-top: none; }
.kh-sheet .kh-inglist > span > b { flex-shrink: 0; font-variant-numeric: tabular-nums; }

/* Collect-from-store list inside the phone sheet. Prep Day has its own phone
   markup (category cards, checkbox rows, Qty / A-Z pills); Event Day keeps
   its list. Inputs 16px so iOS does not zoom into the field. */
.kh-sheet .kh-sslist input { font-size: 16px !important; }
.kh-sheet .kh-sslist select { font-size: 14px !important; min-height: 38px; }
.kh-sheet .kh-sslist .ash-search { flex: 1 1 100% !important; min-width: 0 !important; }
.kh-ssearch { transition: border-color .16s ease, box-shadow .16s ease; }
.kh-ssearch:focus-within { border-color: ${K.accent} !important; box-shadow: 0 0 0 3px rgba(37,99,235,.14); }
/* The field (label) carries the border and focus ring; the input inside must
   not draw its own - .kh-scope input:focus would add a second ring inside. */
.kh-sheet .kh-ssearch input, .kh-sheet .kh-ssearch input:focus {
  border: none !important; outline: none !important; box-shadow: none !important;
  background: transparent !important; border-radius: 0 !important; -webkit-appearance: none; appearance: none; }
.kh-ssrow2 { -webkit-tap-highlight-color: transparent; transition: background .15s ease; }
.kh-ssrow2:active { background: ${K.surfaceHover} !important; }
/* Keyboard focus inside the sheet (sort pills, ingredient rows, close X):
   visible ring for keyboard only - a tap does not trigger :focus-visible. */
.kh-sheet button:focus-visible { outline: 2px solid ${K.accent}; outline-offset: -2px; }
/* Event Day: category cards are min 400px wide - one column in the sheet. */
.kh-sheet .kh-catgrid { grid-template-columns: minmax(0,1fr) !important; gap: 12px !important; }

/* Sidebar drawer on a phone (<=640px). The tablet sizes (300px wide, 194px
   wordmark, 50px rows) took three quarters of a phone and read oversized.
   Same rows, groups, buttons and account chip - only tighter. The nav also
   carries .kh-shellscroll, so it was picking up the 14px screen gutter above.
   NOTE: no backticks in this block (template literal). */
@media (max-width: 640px) {
  .ash-shell .ash-sidebar { top: 8px !important; bottom: 8px !important; left: 8px !important;
    width: min(74vw, 264px) !important; border-radius: 20px !important; }
  .ash-sidebar > div:has(.ash-logo-wrap) { padding: 14px 12px 10px !important; }
  /* The 288px footer artwork is already dropped below 820px of height; on a
     phone it squeezed the nav to a few rows on taller screens, so it is
     dropped at any height here. Decorative only. */
  .ash-sidebar .ash-sb-footer { display: none !important; }
  .ash-sidebar .ash-logo-wrap { width: 142px !important; }
  .ash-sidebar > div:has(.ash-logo-wrap) .ash-iconbtn { width: 28px !important; height: 28px !important; border-radius: 8px !important; }
  .ash-shell .ash-sidebar nav.kh-shellscroll { padding: 4px 10px 8px !important; }
  .ash-sidebar .ash-nav { min-height: 42px !important; padding: 5px 8px !important; border-radius: 12px !important; margin-bottom: 2px !important; }
  .ash-sidebar .ash-nav > span:not(:empty) { gap: 11px !important; }
  .ash-sidebar .ash-nav > span > span:first-child { width: 30px !important; height: 30px !important; border-radius: 9px !important; }
  .ash-sidebar .ash-nav > span > span:first-child svg { width: 16px; height: 16px; }
  .ash-sidebar .ash-nav > span > span:nth-child(2) { font-size: 14.5px !important; }
  .ash-sidebar .ash-nav > svg { width: 14px; height: 14px; }
  .ash-sidebar .ash-navgroup { padding: 12px 6px 6px !important; }
  .ash-sidebar .ash-navgroup > span:first-child { font-size: 10.5px !important; letter-spacing: 1.4px !important; }
  .ash-sidebar > div:has(> .ash-userchip) { padding: 8px 10px 10px !important; }
  .ash-sidebar .ash-userchip { padding: 6px 8px !important; gap: 8px !important; }
}

/* ── Kitchen Hub on a phone (<=640px) ──
   Layout only: every tab, button and handler is the same element as on a
   tablet. NOTE: no backticks in this block (template literal). */
@media (max-width: 640px) {
  /* Header row: the hub portals its title + Reset current in beside the menu
     button, so the slot takes the rest of the row. Only the hub's own slot
     (a direct child of the row): the other screens keep an empty slot inside
     their brand plate, and growing that one took half the plate and squeezed
     the title and date into a narrow column. */
  .ash-hdrrow > #kh-hdr-slot { flex: 1 1 auto !important; min-width: 0; }
  /* Reset is a rare, destructive admin action: kept quiet on the bar. */
  #kh-hdr-slot .kh-mbar-reset .kh-btn { height: 36px; padding: 0 11px !important; border-radius: 11px !important;
    background: rgba(255,255,255,.72) !important; border-color: ${K.cardWarmLine} !important; box-shadow: none !important;
    font-size: 12px !important; gap: 6px !important; }
  /* Tabs: one tray, every tab visible - icon over a short label - instead of
     pills wrapping onto two rows (plus a third for Reset). */
  .kh-scope .kh-hubtabs {
    display: grid !important; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr);
    gap: 3px !important; padding: 4px; margin-bottom: 12px !important;
    background: rgba(251,250,245,.9); border: 1px solid ${K.cardWarmLine}; border-radius: 16px;
    box-shadow: ${K.shadowCard};
  }
  .kh-scope .kh-hubtabs > .kh-tab {
    flex-direction: column; justify-content: center; gap: 4px !important; min-width: 0;
    padding: 8px 2px 7px !important; border: none !important; box-shadow: none !important;
    border-radius: 12px !important; background: transparent !important;
    font-size: 11.5px !important; line-height: 1.1; letter-spacing: -0.1px;
  }
  .kh-scope .kh-hubtabs > .kh-tab.is-active { background: ${K.tabActiveBg} !important; }
  .kh-scope .kh-hubtabs > .kh-tab svg { width: 18px; height: 18px; }
  /* Compact banners: title over its line, no hairline divider (it only made
     sense with both on one line, and stranded a lone bar when they wrapped). */
  .kh-bnr-txt { flex-direction: column !important; align-items: flex-start !important; gap: 2px !important; }
  .kh-bnr-div { display: none !important; }
  /* Function selector: rows stack, so the dividers run across, not down. */
  .kh-scope .kh-segwrap { margin-bottom: 12px !important; }
  .kh-scope .kh-segwrap > .kh-seg { padding: 11px 14px !important; gap: 12px !important; }
  .kh-scope .kh-segwrap > .kh-seg + .kh-seg { border-left: none !important; border-top: 1px solid ${K.lineSoft} !important; }
  .kh-scope .kh-segwrap .kh-seg-chip { width: 36px !important; height: 36px !important; }
  .kh-scope .kh-segwrap .kh-seg-chip svg { width: 17px; height: 17px; }
  .kh-scope .kh-segwrap .kh-seg-t { font-size: 14.5px !important; font-weight: 600 !important; letter-spacing: -0.1px; }
  /* Meta may take two lines, so the menu name is not cut to "Luxury ...". */
  .kh-scope .kh-segwrap .kh-seg-m { font-size: 12px !important; line-height: 1.4; white-space: normal !important;
    display: -webkit-box !important; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
  /* Kitchen Stations: overall progress gets its own full-width line under
     the title rather than wrapping as a 250px block. */
  .kh-scope div:has(> .kh-ovprog) { flex: 1 1 100%; margin-left: 0 !important; }
  .kh-scope .kh-ovprog { min-width: 0 !important; flex: 1 1 auto; gap: 10px !important; }
  .kh-scope .kh-ovprog-bar { flex: 1 1 auto; width: auto !important; }
  /* Station rows: index, name, a fixed Status column (fixed so every row and
     the head line up), chevron. Names may take two lines rather than being
     cut to "Chinese & Pa...". */
  .kh-scope .kh-strow { grid-template-columns: 18px minmax(0,1fr) 92px 14px !important; gap: 8px !important; padding-right: 12px !important; }
  .kh-scope .kh-strow .kh-stname { white-space: normal !important; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-height: 1.25; }
  /* Stat tiles (Ready / Cooking / Prepped / Pending / Dishes / Pax / Progress):
     the 26px numbers and wide-tracked caps labels outweighed everything else
     on a phone. Same tiles, phone-sized type; an odd last tile spans the row. */
  .kh-scope .kh-stats { gap: 10px !important; }
  .kh-scope .kh-stats > .kh-stat:last-child:nth-child(odd) { grid-column: 1 / -1; }
  .kh-scope .kh-stat { padding: 12px 14px !important; gap: 11px !important; border-radius: 16px !important; }
  .kh-scope .kh-stat > span:first-child { width: 34px !important; height: 34px !important; border-radius: 10px !important; }
  .kh-scope .kh-stat > span:first-child svg { width: 17px; height: 17px; }
  .kh-scope .kh-stat > div > div:first-child { font-size: 21px !important; letter-spacing: -0.5px !important; }
  .kh-scope .kh-stat > div > div:nth-child(2) { font-size: 10.5px !important; letter-spacing: 0.4px !important; margin-top: 3px !important; }
  /* A banner with an action (e.g. "Custom menu - verify", Menu built): the
     action drops under the text instead of squeezing it into a narrow column. */
  .kh-bnr:has(> .kh-bnr-right) { flex-wrap: wrap; align-items: flex-start !important; }
  .kh-bnr:has(> .kh-bnr-right) > div:not(.kh-bnr-right) { flex: 1 1 0 !important; }
  .kh-bnr > .kh-bnr-right { flex-basis: 100%; padding-left: 44px; }
  /* Prep Day station cards: same title scale as the function rows above. */
  .kh-scope .kh-psec { padding: 12px 14px !important; gap: 12px !important; }
  .kh-scope .kh-psec .kh-psec-ico { width: 36px !important; height: 36px !important; border-radius: 11px !important; font-size: 17px !important; }
  .kh-scope .kh-psec .kh-psec-t { font-size: 14.5px !important; font-weight: 600 !important; }
  /* Prep Day station cards, two lines: icon - title - chevron, then (under
     the title, not under the icon) progress bar - % - status pill. Visual
     order only; every element and the tap target are unchanged. */
  .kh-scope .kh-psec { row-gap: 8px !important; }
  .kh-scope .kh-psec > div:nth-child(2) { flex: 1 1 calc(100% - 100px) !important; }
  .kh-scope .kh-psec > span:nth-child(5) { order: 3; }
  .kh-scope .kh-psec > div:nth-child(3) { order: 4; flex: 1 1 0 !important; max-width: none !important; min-width: 0; margin-left: 48px; }
  .kh-scope .kh-psec > span:nth-child(4) { order: 5; padding: 3px 10px !important; font-size: 11.5px !important; }
  /* Prep Day function rows: meta comes as two fixed lines (pax - time, then
     venue - menu), each cut with an ellipsis, so every row is the same height. */
  .kh-scope .kh-segwrap .kh-seg-m:has(> .kh-seg-ml) { display: block !important; -webkit-line-clamp: unset; }
  .kh-scope .kh-seg-ml { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* Selected function in the stacked list: a rail down the left edge, like a
     list selection. The desktop underline (inset 0 -3px) sat on the border
     between two rows and read as a heavy divider. */
  .kh-scope .kh-segwrap > .kh-seg.is-active { box-shadow: inset 3px 0 0 ${K.segSelBar} !important; }
  .kh-scope .kh-segwrap > .kh-seg.is-active .kh-seg-t { font-weight: 700 !important; }
  /* Prep Day summary: one compact strip of five instead of five full cards
     (about 420px of screen for a single summary). Same values, same labels. */
  .kh-scope .kh-stats.kh-stats-strip { grid-template-columns: repeat(5, minmax(0,1fr)) !important; gap: 0 !important;
    background: ${K.surface}; border: 1px solid ${K.line}; border-radius: 16px; box-shadow: ${K.shadowCard}; overflow: hidden; }
  .kh-scope .kh-stats-strip > .kh-stat { grid-column: auto !important; flex-direction: column; justify-content: flex-start;
    gap: 6px !important; padding: 12px 3px 11px !important; text-align: center;
    border: none !important; border-radius: 0 !important; box-shadow: none !important; background-image: none !important; }
  .kh-scope .kh-stats-strip > .kh-stat + .kh-stat { border-left: 1px solid ${K.lineSoft} !important; }
  .kh-scope .kh-stats-strip > .kh-stat:hover { box-shadow: none !important; }
  .kh-scope .kh-stats-strip > .kh-stat > span:first-child { width: 28px !important; height: 28px !important; border-radius: 9px !important; }
  .kh-scope .kh-stats-strip > .kh-stat > span:first-child svg { width: 15px; height: 15px; }
  .kh-scope .kh-stats-strip > .kh-stat > div { width: 100%; }
  .kh-scope .kh-stats-strip > .kh-stat > div > div:first-child { font-size: 17px !important; letter-spacing: -0.3px !important; }
  .kh-scope .kh-stats-strip > .kh-stat > div > div:nth-child(2) { font-size: 9.5px !important; letter-spacing: 0.2px !important; margin-top: 2px !important; }
  /* Hub tabs: no focus ring left on a tapped tab (the active fill already
     marks it). Same touch-only pattern as .dash-seg above. */
  .kh-scope .kh-hubtabs > .kh-tab:focus:not(:focus-visible) { outline: none; }
  /* Prep Day dishes: small tiles, three to a row. An opened dish shows in a
     bottom sheet on a phone, so the card is only a tap target - photo, name
     (two lines), pax - steps, status. Same element and tap as the list row. */
  .kh-scope .kh-pdgrid { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 8px; }
  .kh-scope .kh-pdgrid > .kh-pdcard { margin-bottom: 0 !important; border-radius: 14px !important; display: flex; flex-direction: column; min-width: 0; }
  .kh-scope .kh-pdcard > .kh-pdhead { flex: 1 1 auto; flex-direction: column; align-items: center !important; text-align: center;
    gap: 6px !important; padding: 10px 6px 9px !important; box-sizing: border-box; }
  .kh-scope .kh-pdcard .kh-pdimg { width: 42px !important; height: 42px !important; border-radius: 12px !important; font-size: 19px !important; }
  .kh-scope .kh-pdcard .kh-pdtxt { flex: 1 1 auto !important; width: 100%; display: flex; flex-direction: column; align-items: center; }
  .kh-scope .kh-pdcard .kh-pdname { font-size: 12.5px !important; font-weight: 600 !important; line-height: 1.25 !important;
    overflow-wrap: break-word !important; word-break: normal; hyphens: auto; }
  .kh-scope .kh-pdcard .kh-pdname > span { display: inline-block; margin-left: 4px !important; font-size: 8.5px !important; padding: 0 4px !important; white-space: nowrap; vertical-align: 1px; }
  .kh-scope .kh-pdcard .kh-pdsub { font-size: 10.5px !important; margin-top: 2px !important; line-height: 1.3; }
  .kh-scope .kh-pdcard .kh-pdst { margin-left: 0 !important; }
  .kh-scope .kh-pdcard .kh-pdst > span { font-size: 9.5px !important; padding: 2px 7px !important; gap: 3px !important; }
  .kh-scope .kh-pdcard .kh-pdst svg { width: 10px; height: 10px; }
  .kh-scope .kh-pdcard .kh-pdchev { display: none !important; }
  /* Event Day dishes: the same 3-up tiles. The container queries above drop
     .kh-dishgrid to one column under 660px; on a phone the dish opens in a
     sheet, so an open card no longer spans the row either. */
  .kh-scope .kh-dishgrid { grid-template-columns: repeat(3, minmax(0,1fr)) !important; gap: 8px !important; align-items: stretch !important; }
  .kh-scope .kh-dishgrid > .kh-dishcard.is-open { grid-column: auto !important; }
  .kh-scope .kh-dishgrid > .kh-dishcard { border-radius: 14px !important; min-width: 0; }
  .kh-scope .kh-dishcard > .kh-edhead { flex: 1 1 auto; align-items: center; text-align: center; gap: 6px !important; padding: 10px 6px 9px !important; }
  .kh-scope .kh-dishcard .kh-edrow1 { flex-direction: column; gap: 6px !important; width: 100%; }
  .kh-scope .kh-dishcard .kh-edimg { width: 42px !important; height: 42px !important; border-radius: 12px !important; font-size: 19px !important; }
  .kh-scope .kh-dishcard .kh-edtxt { width: 100%; }
  /* The whole dish name shows - no two-line clamp ("Corn and Sweet Pepper...",
     "White Sauce (Base)" losing its Base badge). Tiles in a row stretch to the
     tallest and the pills sit at the bottom, so the row still lines up. */
  .kh-scope .kh-dishcard .kh-edname { font-size: 12.5px !important; font-weight: 600 !important; line-height: 1.25 !important;
    overflow-wrap: break-word !important; word-break: normal; hyphens: auto; }
  .kh-scope .kh-dishcard .kh-edname > span { display: inline-block; margin-top: 2px; white-space: nowrap; vertical-align: 1px; }
  .kh-scope .kh-dishcard .kh-edsub { font-size: 10.5px !important; margin-top: 2px !important; line-height: 1.3; }
  .kh-scope .kh-dishcard .kh-edchev { display: none !important; }
  .kh-scope .kh-dishcard .kh-edst { flex-direction: column; flex-wrap: nowrap !important; gap: 4px !important; margin-top: auto; width: 100%; }
  .kh-scope .kh-dishcard .kh-edst > span:last-child { margin-left: 0 !important; }
  .kh-scope .kh-dishcard .kh-edst span { font-size: 9.5px !important; }
  .kh-scope .kh-dishcard .kh-edst > span:first-child, .kh-scope .kh-dishcard .kh-edst > span:last-child > span { padding: 2px 7px !important; gap: 3px !important; }
  .kh-scope .kh-dishcard .kh-edst svg { width: 10px; height: 10px; }
  /* Prep Day "Collect from store" card (KitchenHub renderSecStoreCardD1):
     a plain white card like Event Day's, state on the border and icon chip
     (blue to start, amber while running, green when done), title and meta
     across the full width, the action button full width underneath. */
  .kh-scope .kh-ssc { background: ${K.surface} !important; border: 1px solid ${K.line} !important; border-radius: 16px !important;
    padding: 12px !important; box-shadow: ${K.shadowCard}; }
  .kh-scope .kh-ssc.is-run { border-color: ${K.warnBorder} !important; }
  .kh-scope .kh-ssc.is-done { border-color: ${K.okBorder} !important; }
  .kh-scope .kh-ssc-head { flex-wrap: wrap; gap: 12px !important; row-gap: 12px !important; }
  .kh-scope .kh-ssc-ico { width: 40px !important; height: 40px !important; border-radius: 12px !important;
    background: ${K.accentSoft} !important; color: ${K.accent} !important; border: 1px solid ${K.accentBorder}; }
  .kh-scope .kh-ssc.is-run .kh-ssc-ico { background: ${K.warnBg} !important; color: ${K.warn} !important; border-color: ${K.warnBorder}; }
  .kh-scope .kh-ssc.is-done .kh-ssc-ico { background: ${K.okBg} !important; color: ${K.ok} !important; border-color: ${K.okBorder}; }
  .kh-scope .kh-ssc-txt { flex: 1 1 calc(100% - 52px) !important; }
  .kh-scope .kh-ssc-t { font-size: 14.5px !important; font-weight: 650 !important; line-height: 1.3; color: ${K.hdrTitle} !important; }
  .kh-scope .kh-ssc.is-run .kh-ssc-t { color: ${K.warn} !important; }
  .kh-scope .kh-ssc.is-done .kh-ssc-t { color: ${K.ok} !important; }
  .kh-scope .kh-ssc-m { font-size: 12px !important; color: ${K.hdrMeta} !important; margin-top: 2px; }
  .kh-scope .kh-ssc-go, .kh-scope .kh-ssc-done { flex: 1 1 100% !important; min-height: 44px !important; border-radius: 12px !important;
    font-size: 14px !important; font-weight: 650 !important; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    -webkit-tap-highlight-color: transparent; transition: transform .12s ease, filter .12s ease; }
  .kh-scope .kh-ssc-go { background: ${K.accent} !important; }
  .kh-scope .kh-ssc-go:active, .kh-scope .kh-ssc-done:active { transform: scale(.98); filter: brightness(.95); }
  .kh-scope .kh-ssc-timer { margin-top: 12px !important; }
  .kh-scope .kh-ssc-list { margin-top: 12px !important; padding-top: 0 !important; border-top: 0 !important; }
  .kh-scope .kh-ssc-strip { min-height: 46px; padding: 10px 12px !important; border-radius: 12px !important;
    background: ${K.surfaceAlt} !important; border: 1px solid ${K.line} !important; -webkit-tap-highlight-color: transparent; }
  .kh-scope .kh-ssc-strip:active { background: ${K.accentSoft} !important; }
  .kh-scope .kh-ssc-sico { display: inline-flex; color: ${K.accent}; }
  .kh-scope .kh-ssc.is-done .kh-ssc-sico { color: ${K.ok}; }
  /* Add / Edit Recipe SOP (KitchenHub sopModal): a bottom sheet with one
     scroll area and Cancel / Save pinned at the bottom. Details sit in a
     white card, each step is a card with "Step n" and its actions on top. */
  .kh-scope .kh-sopm { align-items: flex-end !important; padding: 0 !important; overflow: hidden !important; }
  .kh-scope .kh-sopm-panel { max-width: none !important; border-radius: 24px 24px 0 0 !important; border-bottom: 0 !important;
    max-height: 92vh; max-height: 92dvh; display: flex; flex-direction: column; }
  .kh-scope .kh-sopm-panel::before { content: ""; position: absolute; z-index: 3; top: 8px; left: 50%; width: 40px; height: 4px;
    margin-left: -20px; border-radius: 4px; background: ${K.lineStrong}; opacity: .7; }
  .kh-scope .kh-sopm-head { flex-shrink: 0; padding: 22px 16px 14px !important; gap: 12px !important;
    border-bottom: 1px solid ${K.modalLine}; }
  .kh-scope .kh-sopm-ico { width: 46px !important; height: 46px !important; border-radius: 14px !important; }
  .kh-scope .kh-sopm-ico svg { width: 23px; height: 23px; }
  .kh-scope .kh-sopm-t { font-size: 21px !important; line-height: 1.15; }
  .kh-scope .kh-sopm-s { font-size: 12.5px !important; line-height: 1.35; margin-top: 3px !important; }
  .kh-scope .kh-sopm-head .kh-modal-x { width: 36px !important; height: 36px !important; }
  .kh-scope .kh-sopm-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch; padding: 14px 14px 20px !important; }
  .kh-scope .kh-sopm-card { background: ${K.surface}; border: 1px solid ${K.modalLine}; border-radius: 18px; padding: 14px;
    margin-bottom: 18px; box-shadow: 0 1px 2px rgba(17,28,51,.05), 0 4px 14px rgba(17,28,51,.05); }
  .kh-scope .kh-sopm-card > div:not(.kh-sopm-eyebrow) { gap: 14px !important; margin-bottom: 14px !important; }
  .kh-scope .kh-sopm-card label { font-size: 13px !important; }
  .kh-scope .kh-sopm-eyebrow { display: flex; align-items: center; gap: 6px; margin-bottom: 12px; color: ${K.brandText};
    font-size: 11.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
  .kh-scope .kh-sopm-panel input:not([type=checkbox]), .kh-scope .kh-sopm-panel textarea, .kh-scope .kh-sopm-panel select { font-size: 16px !important; }
  .kh-scope .kh-sopm-card input:not([type=checkbox]), .kh-scope .kh-sopm-card select { padding: 12px !important; }
  .kh-scope .kh-sopm-bg { align-items: flex-start !important; gap: 12px !important; padding: 12px !important; border-radius: 14px !important;
    margin-bottom: 0 !important; -webkit-tap-highlight-color: transparent; }
  .kh-scope .kh-sopm-bg > input { order: 3; width: 22px !important; height: 22px !important; margin-top: 2px !important; }
  .kh-scope .kh-sopm-bg > span:last-of-type { flex: 1 1 auto; }
  .kh-scope .kh-sopm-bgico { width: 40px !important; height: 40px !important; font-size: 20px !important; }
  .kh-scope .kh-sopm-bg span { font-size: 15px; }
  .kh-scope .kh-sopm-bgd { font-size: 12.5px !important; line-height: 1.45 !important; }
  .kh-scope .kh-sopm-div { display: none; }
  .kh-scope .kh-sopm-sh { margin-bottom: 10px !important; flex-wrap: nowrap !important; }
  .kh-scope .kh-sopm-sht { font-size: 19px !important; }
  .kh-scope .kh-sopm-add { padding: 10px 16px !important; font-size: 13.5px !important; flex-shrink: 0; }
  .kh-scope .kh-sopm-list { max-height: none !important; overflow: visible !important; }
  .kh-scope .kh-sopm-step { position: relative; flex-direction: column !important; gap: 10px !important; padding: 12px !important;
    border-radius: 18px !important; box-shadow: 0 1px 2px rgba(17,28,51,.05), 0 4px 14px rgba(17,28,51,.05); }
  .kh-scope .kh-sopm-rail { flex-direction: row !important; align-items: center !important; gap: 10px !important;
    width: 100%; min-height: 36px; padding-right: 92px; box-sizing: border-box; }
  .kh-scope .kh-sopm-num { width: 30px !important; height: 30px !important; font-size: 13px !important; }
  .kh-scope .kh-sopm-stepl { display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; font-weight: 700; color: ${K.hdrTitle}; }
  .kh-scope .kh-sopm-stepl em { font-style: normal; font-size: 10.5px; font-weight: 700; padding: 2px 8px; border-radius: 999px;
    background: ${K.brandBg}; border: 1px solid ${K.brandBorder}; color: ${K.brandText}; white-space: nowrap; }
  .kh-scope .kh-sopm-line { display: none !important; }
  .kh-scope .kh-sopm-grip { margin-left: auto; padding: 6px 2px; }
  .kh-scope .kh-sopm-main { width: 100%; }
  .kh-scope .kh-sopm-trow > span { flex: 1 1 100% !important; }
  .kh-scope .kh-sopm-dup, .kh-scope .kh-sopm-del { position: absolute !important; top: 12px; width: 36px !important; height: 36px !important; }
  .kh-scope .kh-sopm-del { right: 12px; }
  .kh-scope .kh-sopm-dup { right: 54px; }
  .kh-scope .kh-sopm-meta { gap: 8px !important; }
  .kh-scope .kh-sopm-time { order: 1; flex: 1 1 0 !important; width: auto !important; min-width: 0; min-height: 44px; }
  .kh-scope .kh-sopm-d1 { order: 2; flex: 1 1 0 !important; justify-content: center; min-height: 44px; box-sizing: border-box; }
  .kh-scope .kh-sopm-ccp { order: 3; flex: 1 1 100% !important; min-height: 44px; }
  .kh-scope .kh-sopm-addsub { display: flex !important; width: 100%; justify-content: center; min-height: 42px; margin-top: 10px !important; }
  .kh-scope .kh-sopm-subs { padding-left: 0 !important; border-left: 0 !important; margin-top: 14px !important; }
  .kh-scope .kh-sopm-subsh { display: flex; align-items: center; gap: 6px; margin: 0 0 8px 2px; font-size: 11.5px; font-weight: 700;
    letter-spacing: .06em; text-transform: uppercase; color: ${K.brandText}; }
  .kh-scope .kh-sopm-subsh span { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; display: inline-flex; align-items: center;
    justify-content: center; background: ${K.brandBg}; border: 1px solid ${K.brandBorder}; font-size: 10.5px; letter-spacing: 0; }
  .kh-scope .kh-sopm-sub { flex-wrap: wrap; align-items: center !important; gap: 10px !important; padding: 12px !important;
    border-radius: 14px !important; margin-bottom: 10px !important; box-shadow: inset 3px 0 0 ${K.brandBorder}; }
  .kh-scope .kh-sopm-subn { width: 30px !important; height: 30px !important; font-size: 12px !important; }
  .kh-scope .kh-sopm-subl { flex: 1 1 auto; font-size: 13.5px; font-weight: 700; color: ${K.hdrTitle}; }
  .kh-scope .kh-sopm-subdel { order: 2; width: 36px !important; height: 36px !important; }
  .kh-scope .kh-sopm-subm { order: 3; flex: 1 1 100% !important; }
  .kh-scope .kh-sopm-subm > input, .kh-scope .kh-sopm-subm > textarea { padding: 11px 12px !important; border-radius: 12px !important;
    margin-bottom: 10px !important; font-weight: 500; }
  .kh-scope .kh-sopm-subm > input { font-weight: 600 !important; min-height: 44px; }
  .kh-scope .kh-sopm-subm > textarea { min-height: 76px !important; }
  .kh-scope .kh-sopm-submeta { gap: 8px !important; }
  .kh-scope .kh-sopm-subtime { flex: 1 1 100% !important; width: auto !important; min-height: 44px; border-radius: 12px !important; }
  .kh-scope .kh-sopm-subtime input { padding-left: 8px !important; }
  .kh-scope .kh-sopm-subccp { flex: 1 1 100% !important; min-height: 44px; border-radius: 12px !important; }
  .kh-scope .kh-sopm-submeta .kh-sopm-flbl { margin: 4px 0 -2px 2px; }
  .kh-scope .kh-sopm-main textarea { min-height: 86px !important; }
  .kh-scope .kh-sopm-flbl { display: block; flex: 1 1 100%; margin: 2px 0 6px 2px; font-size: 12px; font-weight: 600;
    color: ${K.hdrMeta}; line-height: 1.2; }
  .kh-scope .kh-sopm-flbl i { font-style: normal; font-weight: 500; color: ${K.textFaint}; }
  .kh-scope .kh-sopm-trow .kh-sopm-flbl { margin-bottom: -3px; }
  .kh-scope .kh-sopm-ccpl { order: 3; margin: 4px 0 -2px 2px; }
  .kh-scope .kh-sopm-ccp { order: 4 !important; }
  .kh-scope .kh-sopm-tlbl { margin-left: 6px; font-size: 13px; font-weight: 600; color: ${K.hdrMeta}; align-self: center; }
  .kh-scope .kh-sopm-time > span:first-child { align-items: center; }
  .kh-scope .kh-sopm-time input { padding-left: 8px !important; }
  .kh-scope .kh-sopm-d1 { justify-content: flex-start !important; padding: 8px 12px !important; }
  .kh-scope .kh-sopm-d1t { display: flex; flex-direction: column; line-height: 1.2; }
  .kh-scope .kh-sopm-d1t small { font-size: 11px; font-weight: 500; opacity: .8; margin-top: 1px; }
  .kh-scope .kh-sopm-foot { flex-shrink: 0; flex-wrap: nowrap !important; gap: 10px !important; background: ${K.surface};
    padding: 12px 16px 12px !important; padding-bottom: calc(12px + env(safe-area-inset-bottom)) !important;
    box-shadow: 0 -6px 18px rgba(17,28,51,.06); }
  .kh-scope .kh-sopm-foot > button { flex: 1 1 0 !important; min-height: 48px; padding: 13px 12px !important; justify-content: center; }
  /* Planning tab (KitchenHub kh-pl*). Month title on one line with
     prev / Today / next grouped on the right; the day's actions full width;
     summary counts in a 2x2 grid; the Yield card no longer sticks over the
     list; yield presets in a 4-column grid; sections as 2-up tiles. */
  .kh-scope .kh-plcal { border-radius: 18px !important; }
  .kh-scope .kh-plcal-head { flex-wrap: nowrap !important; gap: 6px !important; padding: 12px 12px 12px 16px !important; }
  .kh-scope .kh-plcal-ico { display: none !important; }
  .kh-scope .kh-plcal-t { flex: 1 1 auto; min-width: 0; font-size: 20px !important; margin-right: 0 !important;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kh-scope .kh-plcal-prev { order: 1; }
  .kh-scope .kh-plcal-today { order: 2; margin-left: 0 !important; min-height: 38px; padding: 0 14px !important; flex-shrink: 0; }
  .kh-scope .kh-plcal-next { order: 3; }
  .kh-scope .kh-plcal-prev, .kh-scope .kh-plcal-next { width: 38px !important; height: 38px !important; min-width: 38px; min-height: 38px; flex-shrink: 0; }
  .kh-scope .kh-plcal-wd > div { padding: 7px 0 !important; font-size: 11px !important; }
  .kh-scope .kh-pldate { padding: 16px !important; }
  .kh-scope .kh-pldate-t { font-size: 22px !important; }
  .kh-scope .kh-pldate-act { display: grid !important; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 8px !important;
    margin-top: 12px !important; padding-top: 12px !important; }
  .kh-scope .kh-pldate-act > button { justify-content: center; min-width: 0; min-height: 50px; padding: 8px 10px !important;
    font-size: 13px !important; gap: 7px !important; white-space: normal !important; line-height: 1.2; text-align: center; border-radius: 14px !important; }
  .kh-scope .kh-pldate-act > button svg { flex-shrink: 0; }
  .kh-scope .kh-pldate-act > span { grid-column: 1 / -1; text-align: center; font-size: 11.5px !important; line-height: 1.4; }
  .kh-scope .kh-pldate-range { margin-top: 10px !important; padding-top: 10px !important; border-top-style: dashed !important; }
  .kh-scope .kh-pldate-reset { width: 100%; min-height: 40px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    border-radius: 12px !important; background: #FFFFFF !important; font-size: 13px !important; color: ${K.textBody} !important; }
  .kh-scope .kh-plcomb { padding: 14px 16px !important; border-radius: 16px !important; }
  .kh-scope .kh-plcomb-stats { display: grid !important; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 8px !important; margin-top: 12px !important; }
  .kh-scope .kh-plcomb-stats > div { min-width: 0; gap: 7px !important; padding: 8px 10px; border-radius: 12px; background: rgba(255,255,255,.08); }
  .kh-scope .kh-plcomb-stats > div > div > div:first-child { font-size: 16px !important; }
  .kh-scope .kh-plcomb-d { margin-top: 10px !important; }
  .kh-scope .kh-plfnlist { gap: 0 !important; background: ${K.surface}; border: 1px solid ${K.cardWarmLine}; border-radius: 16px; overflow: hidden;
    box-shadow: 0 1px 2px rgba(17,28,51,.05), 0 6px 18px rgba(17,28,51,.06); }
  .kh-scope .kh-plfn { position: relative; border: 0 !important; border-radius: 0 !important; border-bottom: 1px solid ${K.lineSoft} !important;
    padding: 11px 12px 11px 0 !important; gap: 10px !important; min-height: 64px; }
  .kh-scope .kh-plfn:last-child { border-bottom: 0 !important; }
  .kh-scope .kh-plfn.is-sel { box-shadow: inset 0 0 0 2px ${K.sageBorder}; }
  .kh-scope .kh-plfn-sp { width: 4px !important; }
  .kh-scope .kh-plfn-b { padding-left: 2px !important; }
  .kh-scope .kh-plfn-n { font-size: 14px !important; padding-right: 50px; }
  .kh-scope .kh-plfn-m { gap: 4px 11px !important; margin-top: 4px !important; font-size: 12px !important; }
  .kh-scope .kh-plfn-m svg, .kh-scope .kh-plfn-v svg { width: 12px; height: 12px; }
  .kh-scope .kh-plfn-v { margin-top: 3px !important; font-size: 11.5px !important; }
  .kh-scope .kh-plfn-c { position: absolute; top: 11px; right: 36px; padding: 2px 8px !important; font-size: 10px !important; border-radius: 7px !important; }
  /* Planning > View breakdown (Ingredient Ordering Sheet) on a phone: a bottom
     sheet in the kitchen palette. The table keeps its own two-way scroll; the
     search bar and each category label are pinned left so a sideways scroll
     no longer slides them out of view. Laptop keeps the centred purple modal. */
  .kh-scope .kh-os { align-items: flex-end !important; padding: 0 !important; background: ${K.modalScrim} !important; }
  .kh-scope .kh-os-panel { position: relative; border-radius: 22px 22px 0 0 !important; max-height: 92vh !important; max-height: 92dvh !important;
    background: ${K.surface} !important; box-shadow: 0 -10px 30px rgba(10,16,12,.18) !important; }
  .kh-scope .kh-os-panel::before { content: ""; position: absolute; z-index: 3; top: 8px; left: 50%; width: 38px; height: 4px;
    margin-left: -19px; border-radius: 999px; background: ${K.lineStrong}; }
  .kh-scope .kh-os-head { padding: 22px 16px 12px !important; background: ${K.cardWarm}; border-bottom: 1px solid ${K.lineSoft} !important; }
  .kh-scope .kh-os-head > div:first-child { font-size: 16px !important; color: ${K.hdrTitle} !important; }
  .kh-scope .kh-os-head > div:last-child { font-size: 12.5px !important; color: ${K.hdrMeta} !important; }
  .kh-scope .kh-os-yield { padding: 12px 16px !important; background: ${K.surface} !important; border-bottom: 1px solid ${K.lineSoft} !important; }
  .kh-scope .kh-os-ylbl { color: ${K.hdrMeta} !important; }
  .kh-scope .kh-os-ynum > div { color: ${K.brand} !important; }
  .kh-scope .kh-os-pills { display: grid !important; grid-template-columns: repeat(6, minmax(0,1fr)); gap: 6px !important; }
  .kh-scope .kh-os-pill { min-height: 36px; padding: 0 !important; border-radius: 999px !important; font-size: 12px !important;
    background: #FFFFFF !important; color: ${K.textBody} !important; border: 1px solid ${K.cardWarmLine} !important; }
  .kh-scope .kh-os-pill.is-on { background: ${K.brand} !important; color: #FFFFFF !important; border-color: ${K.brand} !important; }
  .kh-scope .kh-os-range { accent-color: ${K.brand} !important; height: 22px !important; }
  .kh-scope .kh-os-range + div + div span { color: ${K.textFaint} !important; font-size: 10px !important; }
  .kh-scope .kh-os-range + div + div span:nth-child(2) { color: ${K.brand} !important; }
  .kh-scope .kh-os-body { padding: 0 !important; overscroll-behavior: contain; }
  .kh-scope .kh-os-search { position: sticky !important; top: 0; box-sizing: border-box; padding: 0 12px !important;
    height: 56px !important; background: ${K.surface} !important; }
  .kh-scope .kh-os-sinput { max-width: none !important; min-height: 40px; font-size: 16px !important; border-radius: 12px !important;
    border-color: ${K.cardWarmLine} !important; background: ${K.surfaceAlt} !important; }
  /* The phone list (OrderingSheetTable with phone): category bars stick under
     the search bar; each ingredient is name + total, then its section chips. */
  .kh-scope .kh-osm { padding: 0 12px 10px; font-family: ${K.fontBody}; }
  .kh-scope .kh-osm-gh { position: sticky; top: 56px; z-index: 2; display: flex; align-items: center; gap: 8px; width: 100%;
    min-height: 40px; margin: 4px 0 2px; padding: 0 12px; border-radius: 12px; cursor: pointer; text-align: left;
    background: ${K.sageBg}; border: 1px solid ${K.sageBorder}; color: ${K.brand}; font: 700 13px ${K.fontBody}; }
  .kh-scope .kh-osm-gchev { display: flex; transition: transform .15s ease; }
  .kh-scope .kh-osm-gn { flex: 1; min-width: 0; }
  .kh-scope .kh-osm-gemo { font-size: 15px; line-height: 1; }
  .kh-scope .kh-osm-gc { font-size: 11.5px; font-weight: 700; opacity: .75; font-variant-numeric: tabular-nums; }
  .kh-scope .kh-osm-row { padding: 12px 4px 13px; border-bottom: 1px solid ${K.lineSoft}; }
  .kh-scope .kh-osm-row:last-child { border-bottom: 0; }
  /* Total line and section lines share one grid (label | qty | unit), so every
     number sits in the same right-aligned column as the total above it. */
  .kh-scope .kh-osm-top, .kh-scope .kh-osm-sec { display: grid; grid-template-columns: minmax(0,1fr) auto 44px;
    column-gap: 6px; align-items: baseline; }
  .kh-scope .kh-osm-n { min-width: 0; font-size: 14.5px; font-weight: 700; line-height: 1.3; color: ${K.hdrTitle}; overflow-wrap: anywhere; }
  .kh-scope .kh-osm-n.is-tap { cursor: pointer; text-decoration: underline dotted ${K.lineStrong}; text-underline-offset: 3px; }
  .kh-scope .kh-osm-q { justify-self: end; font-size: 16px; font-weight: 700; color: ${K.hdrTitle}; font-variant-numeric: tabular-nums; }
  .kh-scope .kh-osm-u, .kh-scope .kh-osm-su { font-size: 11.5px; color: ${K.hdrMeta}; white-space: nowrap; }
  .kh-scope .kh-osm-secs { margin-top: 8px; border-radius: 10px; background: ${K.surfaceAlt}; box-shadow: inset 0 0 0 1px ${K.lineSoft}; overflow: hidden; }
  .kh-scope .kh-osm-sec { min-height: 34px; align-items: center; padding-left: 10px; font-size: 12.5px; color: ${K.textBody};
    border-top: 1px solid ${K.lineSoft}; }
  .kh-scope .kh-osm-sec:first-child { border-top: 0; }
  .kh-scope .kh-osm-sec.is-tap { cursor: pointer; }
  .kh-scope .kh-osm-sec.is-open { background: ${K.sageBg}; }
  .kh-scope .kh-osm-secn { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kh-scope .kh-osm-sq { justify-self: end; font-size: 13.5px; font-weight: 600; color: ${K.hdrTitle}; font-variant-numeric: tabular-nums; }
  .kh-scope .kh-osm-sec.is-tap .kh-osm-sq { text-decoration: underline dotted ${K.lineStrong}; text-underline-offset: 3px; }
  .kh-scope .kh-osm-foot { margin-top: 8px; }
  .kh-scope .kh-osm-move { min-height: 30px; padding: 0 6px; border-radius: 999px; cursor: pointer; font: 500 12px ${K.fontBody};
    background: #FFFFFF; color: ${K.hdrMeta}; border: 1px dashed ${K.lineStrong}; }
  /* Its Used-in popovers are portalled to <body>, outside .kh-scope. */
  .kh-ospop { border-radius: 12px !important; border-color: ${K.cardWarmLine} !important; box-shadow: 0 10px 28px rgba(10,16,12,.2) !important; padding: 10px 12px !important; }
  .kh-ospop input { min-height: 34px; font-size: 16px !important; border-radius: 8px !important; }
  .kh-ospop button { min-height: 34px; border-radius: 8px !important; }
  .kh-ospop .kh-ospop-save { background: ${K.brand} !important; font-size: 12.5px !important; }
  .kh-scope .kh-osm-move { display: inline-flex; align-items: center; gap: 4px; padding: 0 10px; }
  .kh-scope .kh-osm-move.is-open { border-style: solid; border-color: ${K.brand}; color: ${K.brand}; background: ${K.sageBg}; }
  .kh-osmenu.kh-ospop { padding: 6px !important; border-radius: 16px !important; }
  .kh-osmenu-h { padding: 8px 10px 10px; margin-bottom: 4px; border-bottom: 1px solid ${K.lineSoft}; }
  .kh-osmenu-t { font: 700 10.5px ${K.fontBody}; letter-spacing: .5px; text-transform: uppercase; color: ${K.hdrMeta}; }
  .kh-osmenu-nm { margin-top: 3px; font: 700 14px ${K.fontBody}; color: ${K.hdrTitle}; line-height: 1.3;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kh-osmenu-cur, .kh-ospop .kh-osmenu-i { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 46px;
    padding: 0 10px 0 8px; box-sizing: border-box; border-radius: 11px !important; font: 600 13.5px ${K.fontBody}; text-align: left; }
  .kh-osmenu-cur { margin-bottom: 2px; background: ${K.sageBg}; color: ${K.brand}; }
  .kh-ospop .kh-osmenu-i { border: 0; background: transparent; color: ${K.hdrTitle}; cursor: pointer; }
  .kh-ospop .kh-osmenu-i > svg { color: ${K.textFaint}; flex-shrink: 0; }
  .kh-ospop .kh-osmenu-i:active { background: ${K.surfaceAlt}; }
  .kh-osmenu-ic { width: 30px; height: 30px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
    border-radius: 9px; border: 1px solid transparent; font-size: 15px; line-height: 1; }
  .kh-osmenu-l { flex: 1; min-width: 0; }
  .kh-osmenu-l small { display: block; margin-top: 1px; font: 500 11px ${K.fontBody}; color: ${K.brand}; opacity: .75; }
  .kh-osmenu-tick { display: flex; flex-shrink: 0; color: ${K.brand}; }
  .kh-scope .kh-os-foot { padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px)) !important; border-top: 1px solid ${K.lineSoft} !important; }
  .kh-scope .kh-os-close { min-height: 48px; border-radius: 14px !important; background: ${K.brand} !important; font-size: 14px !important; }
  /* Summary card, compact: the four counts in one row of small tiles (icon
     tucked into each tile's corner), a slimmer View breakdown. */
  .kh-scope .kh-plsum { padding: 12px 14px !important; gap: 10px !important; border-radius: 16px !important; }
  .kh-scope .kh-plsum > span:first-child { width: 36px !important; height: 36px !important; border-radius: 11px !important; }
  .kh-scope .kh-plsum > span:first-child svg { width: 17px; height: 17px; }
  .kh-scope .kh-plsum-txt { flex: 1 1 calc(100% - 46px) !important; min-width: 0 !important; }
  .kh-scope .kh-plsum-txt > div:first-child { font-size: 15.5px !important; line-height: 1.25; }
  .kh-scope .kh-plsum-txt > div:last-child { margin-top: 2px !important; gap: 4px 6px !important; font-size: 11.5px !important; line-height: 1.35; }
  .kh-scope .kh-plsum-stats { display: grid !important; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 6px !important; flex: 1 1 100%; }
  .kh-scope .kh-plsum-stats > div { position: relative; display: block !important; padding: 8px 6px 7px 8px !important; min-width: 0; border-radius: 11px !important; }
  .kh-scope .kh-plsum-stats > div > span { position: absolute; top: 7px; right: 7px; }
  .kh-scope .kh-plsum-stats > div > span svg { width: 12px; height: 12px; }
  .kh-scope .kh-plsum-stats > div > div > div:first-child { font-size: 17px !important; }
  .kh-scope .kh-plsum-stats > div > div > div:last-child { font-size: 10px !important; white-space: normal !important; line-height: 1.2; margin-top: 2px !important; }
  .kh-scope .kh-plsum-btn { flex: 1 1 100%; justify-content: center; min-height: 40px; padding: 8px 16px !important; font-size: 13px !important; }
  /* Planning section modal (PlanSectionModal) on a phone: a bottom sheet, and
     each dish one compact row - name + note on the left, the kg box and unit on
     the right, its Auto / pinned chip under the box. Portalled to <body>, so
     these selectors are not .kh-scope'd. */
  .kh-psm { align-items: flex-end !important; padding: 0 !important; }
  .kh-psm-panel { border-radius: 22px 22px 0 0 !important; border-bottom: 0 !important; max-height: 90vh !important; max-height: 90dvh !important; }
  .kh-psm-panel::before { content: ""; position: absolute; z-index: 3; top: 8px; left: 50%; width: 38px; height: 4px;
    margin-left: -19px; border-radius: 999px; background: ${K.lineStrong}; }
  .kh-psm-head { padding: 22px 60px 12px 16px !important; gap: 10px !important; background: ${K.cardWarm}; }
  .kh-psm-head > span:first-child { width: 36px !important; height: 36px !important; border-radius: 11px !important; font-size: 17px !important; }
  .kh-psm-head > div:nth-child(2) { font-size: 19px !important; }
  .kh-psm-head > div:nth-child(3) { margin-right: 0 !important; }
  .kh-psm-head > button { top: 18px !important; right: 14px !important; }
  .kh-psm-body { padding-bottom: env(safe-area-inset-bottom, 0px); overscroll-behavior: contain; }
  /* Each dish is a small card: name, note and its Auto / pinned chip stacked
     on the left; the kg box on the right with the unit inside it. */
  .kh-psm-body { padding: 10px 12px calc(12px + env(safe-area-inset-bottom, 0px)) !important; background: ${K.cardWarm}; }
  .kh-psm .kh-planrow { grid-template-columns: minmax(0,1fr) 112px; grid-template-areas: "info in" "st in";
    column-gap: 12px; row-gap: 6px; align-items: center; margin-bottom: 8px; padding: 12px 12px 12px 14px !important;
    background: #FFFFFF !important; border: 1px solid ${K.cardWarmLine} !important; border-radius: 14px;
    box-shadow: 0 1px 2px rgba(17,28,51,.05); }
  .kh-psm .kh-planrow:last-child { margin-bottom: 0; }
  .kh-psm .kh-planrow.is-pin { background: ${K.brandBg} !important; border-color: ${K.brandBorder} !important; }
  .kh-psm .kh-planrow > :nth-child(1) { grid-area: info; align-self: end; }
  .kh-psm .kh-planrow > :nth-child(1) > div:first-child { font-size: 14px !important; line-height: 1.3; }
  .kh-psm .kh-planrow > :nth-child(1) > div:last-child { margin-top: 2px !important; font-size: 11.5px !important; }
  .kh-psm .kh-planrow > :nth-child(2) { grid-area: in; align-self: center; }
  .kh-psm .kh-planrow > :nth-child(3) { grid-area: in; align-self: center; justify-self: end; margin-right: 12px; z-index: 1;
    pointer-events: none; font-size: 12px !important; }
  .kh-psm .kh-planrow > :nth-child(4) { grid-area: st; align-self: start; justify-self: start; }
  .kh-psm .kh-planrow > :nth-child(4) > * { padding: 2px 9px !important; font-size: 11px !important; }
  .kh-psm .kh-planrow > :nth-child(5) { grid-column: 1 / -1; grid-row: 3; grid-template-columns: minmax(0,1fr) 112px !important; column-gap: 12px !important; }
  .kh-psm .kh-planrow > :nth-child(5) > :nth-child(2) { grid-column: 2; grid-row: 1; }
  .kh-psm .kh-planrow > :nth-child(5) > :nth-child(3) { grid-column: 2; grid-row: 1; justify-self: end; margin-right: 12px; z-index: 1; pointer-events: none; }
  .kh-psm .kh-planrow > :nth-child(5) > span:last-child { display: none; }
  .kh-psm .kh-planrow > :nth-child(5) > .kh-planinput { padding-right: 42px !important; font-size: 15px !important; min-height: 40px; }
  .kh-psm .kh-planinput { min-height: 44px; padding: 6px 34px 6px 10px !important; border-radius: 12px !important; font-size: 17px !important;
    font-weight: 600 !important; text-align: right; }
  /* Card design: a colour strip down the left edge says the row's state at a
     glance (green auto, dark green pinned, amber no yield); the kg box is a
     soft tinted well that turns white with a ring while typing; a dish that
     opens its ingredients gets a small chevron after its name. */
  .kh-psm .kh-planrow { position: relative; overflow: hidden; padding-left: 18px !important; }
  .kh-psm .kh-planrow::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: ${K.ok}; opacity: .75; }
  .kh-psm .kh-planrow.is-pin::before { background: ${K.brand}; opacity: 1; }
  .kh-psm .kh-planrow.is-noyield::before { background: ${K.warn}; }
  .kh-psm .kh-planrow.is-noyield { background: #FFFDF8 !important; border-color: ${K.warnBorder} !important; }
  .kh-psm .kh-planrow > :nth-child(1)[title] > div:first-child::after { content: "\\203A"; display: inline-block; margin-left: 6px;
    color: ${K.textFaint}; font-weight: 500; font-size: 17px; line-height: 1; text-decoration: none; transform: translateY(1px); }
  .kh-psm .kh-planinput { background: ${K.brandSoft} !important; border-color: ${K.sageBorder} !important; color: ${K.hdrTitle} !important;
    transition: background-color .15s ease, border-color .15s ease, box-shadow .15s ease; }
  .kh-psm .kh-planinput::placeholder { color: ${K.hdrMeta}; opacity: .8; }
  .kh-psm .kh-planinput:focus { outline: none; background: #FFFFFF !important; border-color: ${K.brand} !important;
    box-shadow: 0 0 0 3px ${K.brandBg}; }
  .kh-psm .kh-planrow.is-pin .kh-planinput { background: #FFFFFF !important; border-color: ${K.brandBorder} !important; color: ${K.brandText} !important; }
  .kh-psm .kh-planrow > :nth-child(3), .kh-psm .kh-planrow > :nth-child(5) > :nth-child(3) { font-size: 10.5px !important;
    font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: ${K.sageText} !important; }
  .kh-psm .kh-planrow > :nth-child(4) > span:not([style*="italic"])::before,
  .kh-psm .kh-planrow > :nth-child(4) > button::before { content: ""; display: inline-block; width: 6px; height: 6px; margin-right: 5px;
    border-radius: 50%; background: currentColor; vertical-align: 1px; }
  @media (prefers-reduced-motion: reduce) { .kh-psm .kh-planinput { transition: none; } }
  /* Yield card, compact: the live % sits on the title line, the six presets
     share one row, the typed % and Reset split the row under them. */
  .kh-scope .kh-plyield { position: relative !important; top: auto !important; padding: 14px !important; border-radius: 18px !important; }
  .kh-scope .kh-plyield > div:first-child { flex-wrap: nowrap !important; gap: 10px !important; margin-bottom: 12px !important; }
  .kh-scope .kh-plyield > div:first-child > div:first-child { flex: 1 1 auto; }
  .kh-scope .kh-plyield > div:first-child > div:last-child { flex-shrink: 0; padding: 4px 10px; border-radius: 12px;
    background: ${K.sageBg}; border: 1px solid ${K.sageBorder}; }
  .kh-scope .kh-plyield > div:first-child > div:last-child > div > div:first-child { font-size: 20px !important; color: ${K.brand} !important; }
  .kh-scope .kh-plyield-pills { display: grid !important; grid-template-columns: repeat(6, minmax(0,1fr)); gap: 6px !important; margin-bottom: 12px !important; }
  .kh-scope .kh-plyield-pills > * { width: 100% !important; min-width: 0; min-height: 36px; padding: 0 2px !important; box-sizing: border-box;
    justify-content: center; font-size: 12px !important; }
  .kh-scope .kh-plyield-pills > input { grid-column: span 3; min-height: 40px; font-size: 16px !important; }
  .kh-scope .kh-plyield-pills > button:last-child { grid-column: span 3; min-height: 40px; font-size: 13px !important; }
  .kh-scope .kh-plyield-bulk { display: grid !important; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 8px !important; }
  .kh-scope .kh-plyield-bulk > button { justify-content: center; min-height: 46px; padding: 6px 8px !important; font-size: 12.5px !important;
    white-space: normal; line-height: 1.25; text-align: center; }
  .kh-scope .kh-plyield-bulk > span { grid-column: 1 / -1; margin-left: 0 !important; text-align: center; }
  .kh-scope .kh-plyield-foot > button { flex: 1 1 100%; justify-content: center; min-height: 44px; }
  /* Section tiles on a phone: three to a row. Each tile stacks its icon and
     count on top, the name (up to two lines) under them, then its chips, and
     a thin bar of how many of its dishes are ready (auto + pinned, then
     no-yield) pinned to the bottom so the bars line up across a row. */
  .kh-scope .kh-plangrid { grid-template-columns: repeat(3, minmax(0,1fr)) !important; gap: 8px !important; align-items: stretch; }
  .kh-scope .kh-pltile { border-radius: 14px !important; min-width: 0; background: ${K.surface} !important;
    border: 1px solid ${K.cardWarmLine} !important; box-shadow: 0 1px 2px rgba(17,28,51,.05), 0 4px 12px rgba(17,28,51,.05) !important; }
  .kh-scope .kh-pltile > .kh-secrow { display: grid !important; grid-template-columns: minmax(0,1fr) auto;
    grid-template-areas: "i c" "n n" "ch ch" "bar bar"; grid-template-rows: auto auto 1fr auto;
    column-gap: 4px; row-gap: 7px !important; align-items: start; height: 100% !important; padding: 10px 9px 10px 10px !important; }
  .kh-scope .kh-pltile > .kh-secrow:active { background: ${K.sageBg}; }
  .kh-scope .kh-pltile-h { display: contents !important; }
  .kh-scope .kh-pltile-i { grid-area: i; width: 32px !important; height: 32px !important; border-radius: 10px !important; font-size: 15px !important; }
  .kh-scope .kh-pltile-n { grid-area: n; min-width: 0; font-size: 14px !important; line-height: 1.2; min-height: 2.4em;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .kh-scope .kh-pltile-c { grid-area: c; align-self: start; display: inline-flex; align-items: center; gap: 1px; font-size: 11.5px !important; font-weight: 600; }
  .kh-scope .kh-pltile-c::after { content: ""; width: 13px; height: 13px; background: currentColor;
    -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M9 6l6 6-6 6'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M9 6l6 6-6 6'/%3E%3C/svg%3E") center / contain no-repeat; }
  .kh-scope .kh-pltile-chips { grid-area: ch; align-self: start; margin-top: 0 !important; gap: 4px !important; min-width: 0; }
  .kh-scope .kh-pltile-chips > span { font-size: 10px !important; padding: 1px 6px !important; max-width: 100%;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kh-scope .kh-pltile-bar { grid-area: bar; display: flex; height: 4px; border-radius: 999px; overflow: hidden; background: ${K.lineSoft}; }
  .kh-scope .kh-pltile-bar > i { display: block; height: 100%; }
  .kh-scope .kh-pltile-bar > i + i { opacity: .55; }
  /* Analytics tab on a phone (kh-an*). Same language as Planning: the month
     title on one line with prev / Today / next on the right and the venue key
     as one scrollable line; centred, shorter day cells; a compact date card
     with the function count as a chip; the functions as one list panel
     (reuses .kh-plfnlist / .kh-plfn); the summary as a headline plus equal
     stat tiles; sections as one list panel with a chevron per row. */
  .kh-scope .kh-ancal { border-radius: 18px !important; margin-bottom: 0 !important; }
  .kh-scope .kh-ancal-head { display: block !important; padding: 12px 12px 10px 16px !important; }
  .kh-scope .kh-ancal-nav { gap: 6px !important; }
  .kh-scope .kh-ancal-t { order: 0; flex: 1 1 auto; min-width: 0 !important; text-align: left !important; font-size: 20px !important;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kh-scope .kh-ancal-prev { order: 1; }
  .kh-scope .kh-ancal-today { order: 2; margin-left: 0 !important; min-height: 38px; padding: 0 14px !important; flex-shrink: 0; }
  .kh-scope .kh-ancal-next { order: 3; }
  .kh-scope .kh-ancal-prev, .kh-scope .kh-ancal-next { width: 38px !important; height: 38px !important; min-width: 38px; flex-shrink: 0; }
  .kh-scope .kh-ancal-leg { flex-wrap: nowrap !important; gap: 8px !important; margin-top: 10px; overflow-x: auto; scrollbar-width: none;
    -webkit-overflow-scrolling: touch; }
  .kh-scope .kh-ancal-leg::-webkit-scrollbar { display: none; }
  .kh-scope .kh-ancal-leg > div { flex-shrink: 0; gap: 4px !important; }
  .kh-scope .kh-ancal-leg span { font-size: 11px !important; }
  .kh-scope .kh-ancal-wd > div { padding: 7px 0 !important; font-size: 11px !important; }
  .kh-scope .kh-ancal-cell { height: 48px !important; padding: 3px !important; }
  .kh-scope .kh-ancal-tile { display: flex; flex-direction: column; align-items: center; padding: 5px 0 0 !important; border-radius: 9px !important; }
  .kh-scope .kh-ancal-tile > div:first-child { font-size: 13.5px !important; line-height: 1.2; }
  .kh-scope .kh-ancal-dots { gap: 2px !important; margin-top: 4px !important; }
  .kh-scope .kh-ancal-dots > div { width: 5px !important; height: 5px !important; }
  /* The picked-date card is not shown on a phone: the calendar already
     highlights the date and the list below shows its functions. */
  .kh-scope .kh-andate { display: none !important; }
  .kh-scope .kh-ancomb { min-height: 48px; padding: 12px 14px !important; border-radius: 14px !important; }
  .kh-scope .kh-anfn-t { margin-top: 4px !important; gap: 4px 9px !important; }
  .kh-scope .kh-anfn-t > span { font-size: 11px !important; }
  .kh-scope .kh-anfn-t > span:first-child { padding: 1px 8px !important; }
  .kh-scope .kh-anfn-t svg { width: 12px; height: 12px; }
  .kh-scope .kh-anfnlist:empty { display: none !important; }
  .kh-scope .kh-anempty { padding: 24px 18px !important; border-radius: 16px !important; background: ${K.cardWarm} !important;
    border: 1px dashed ${K.cardWarmLine} !important; }
  .kh-scope .kh-anempty > div:first-child { font-size: 30px !important; margin-bottom: 8px !important; }
  .kh-scope .kh-anempty > div:last-child { font-size: 13px !important; line-height: 1.45; color: ${K.hdrMeta} !important; }
  .kh-scope .kh-ansum { display: grid !important; grid-template-columns: 40px minmax(0,1fr); gap: 12px !important; align-items: center !important;
    padding: 14px !important; border-radius: 16px !important; margin-bottom: 16px !important; }
  .kh-scope .kh-ansum > span:first-child { width: 40px !important; height: 40px !important; border-radius: 12px !important; }
  .kh-scope .kh-ansum > span:first-child svg { width: 18px; height: 18px; }
  .kh-scope .kh-ansum-txt { min-width: 0 !important; }
  .kh-scope .kh-ansum-txt > div:first-child > span:first-child { font-size: 24px !important; }
  .kh-scope .kh-ansum-txt > div:first-child > span:last-child { font-size: 13px !important; }
  .kh-scope .kh-ansum-txt > div:nth-child(2) { margin-top: 8px !important; }
  .kh-scope .kh-ansum-txt > div:last-child { margin-top: 5px !important; font-size: 11.5px !important; }
  .kh-scope .kh-ansum-stats { grid-column: 1 / -1; display: grid !important; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr); gap: 6px !important; }
  .kh-scope .kh-ansum-stats > div { position: relative; display: block !important; min-width: 0; padding: 9px 8px 8px 10px !important; border-radius: 12px !important; }
  .kh-scope .kh-ansum-stats > div > span { position: absolute; top: 8px; right: 8px; }
  .kh-scope .kh-ansum-stats > div > span svg { width: 13px; height: 13px; }
  .kh-scope .kh-ansum-stats > div > div > div:first-child { font-size: 16px !important; padding-right: 14px; white-space: nowrap; }
  .kh-scope .kh-ansum-stats > div > div > div:last-child { font-size: 10.5px !important; white-space: normal !important; line-height: 1.2; margin-top: 3px !important; }
  .kh-scope .kh-anlbl { margin: 2px 2px 8px !important; }
  .kh-scope .kh-ansecgrid { grid-template-columns: minmax(0,1fr) !important; gap: 0 !important; background: ${K.surface};
    border: 1px solid ${K.cardWarmLine}; border-radius: 16px; overflow: hidden; box-shadow: 0 1px 2px rgba(17,28,51,.05), 0 6px 18px rgba(17,28,51,.06);
    margin-bottom: 16px !important; }
  .kh-scope .kh-ansec { border: 0 !important; border-radius: 0 !important; box-shadow: none !important; background: transparent !important;
    border-bottom: 1px solid ${K.lineSoft} !important; min-width: 0; }
  .kh-scope .kh-ansec:last-child { border-bottom: 0 !important; }
  .kh-scope .kh-ansec-row { display: grid !important; grid-template-columns: 36px minmax(0,1fr) 15px; grid-template-areas: "i t x" ". f f";
    column-gap: 12px; row-gap: 8px !important; align-items: center; height: auto !important; padding: 12px 12px 12px 14px !important; }
  .kh-scope .kh-ansec-row::after { content: ""; grid-area: x; width: 15px; height: 15px; background: ${K.textFaint};
    -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M9 6l6 6-6 6'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M9 6l6 6-6 6'/%3E%3C/svg%3E") center / contain no-repeat; }
  .kh-scope .kh-ansec-row:active { background: ${K.sageBg}; }
  .kh-scope .kh-ansec-h { display: contents !important; }
  .kh-scope .kh-ansec-i { grid-area: i; }
  .kh-scope .kh-ansec-h > div { grid-area: t; min-width: 0; }
  .kh-scope .kh-ansec-n { font-size: 14.5px !important; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .kh-scope .kh-ansec-ct { margin-top: 1px !important; font-size: 11.5px !important; line-height: 1.35; }
  .kh-scope .kh-ansec-f { grid-area: f; align-items: flex-start; gap: 6px !important; margin-top: 0 !important; min-width: 0; }
  .kh-scope .kh-ansec-bar { align-self: stretch; height: 5px !important; }
  .kh-scope .kh-ansec-tm { padding: 2px 9px !important; border-radius: 999px !important; font-size: 11px !important; }
  .kh-scope .kh-ansec-tm0 { font-size: 11px !important; }
  /* Analytics section sheet (KModal className="kh-anm", portalled to <body>,
     so unscoped): a bottom sheet; each dish a card with a status strip on
     the left (green done, amber in progress, grey not started) and a
     chevron that turns when its steps are open. */
  .kh-anm { align-items: flex-end !important; padding: 0 !important; }
  .kh-anm .kh-modal-card { max-width: none !important; border-radius: 22px 22px 0 0 !important; border-bottom: 0 !important;
    animation: kh-anm-up .28s cubic-bezier(.2,.8,.2,1) both; }
  .kh-anm .kh-modal-card::before { content: ""; position: absolute; z-index: 3; top: 8px; left: 50%; width: 38px; height: 4px;
    margin-left: -19px; border-radius: 999px; background: ${K.lineStrong}; }
  .kh-anm .kh-modal-card > div:last-child > div:nth-child(2) { gap: 12px !important; padding: 24px 16px 0 !important; }
  .kh-anm .kh-modal-card > div:last-child > div:nth-child(2) > span:first-child { width: 40px !important; height: 40px !important; border-radius: 12px !important; }
  .kh-anm .kh-modal-card > div:last-child > div:nth-child(2) > span:first-child svg { width: 19px; height: 19px; }
  .kh-anm .kh-modal-card > div:last-child > div:nth-child(2) > div > div:first-child { font-size: 20px !important; line-height: 1.2; }
  .kh-anm .kh-modal-card > div:last-child > div:nth-child(2) > div > div:last-child { margin-top: 4px !important; line-height: 1.45; }
  .kh-anm .kh-modal-card > div:last-child > div:nth-child(2) > div > div:last-child span { font-size: 12px !important; }
  .kh-anm .kh-modal-x { top: 16px !important; right: 14px !important; }
  .kh-anm .kh-modal-card > div:last-child > div:nth-child(3) { padding: 10px 12px 0 !important; }
  .kh-anm .kh-modal-card > div:last-child > div:last-child { padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px)) !important; }
  .kh-anm .kh-modal-card > div:last-child > div:last-child > button { flex: 1 1 auto; justify-content: center; min-height: 46px; }
  .kh-anm-body { max-height: 60vh !important; max-height: 60dvh !important; overscroll-behavior: contain; padding-bottom: 2px !important; }
  .kh-anm-row { position: relative; overflow: hidden; margin-top: 8px !important; border-radius: 14px !important; }
  .kh-anm-row:first-child { margin-top: 0 !important; }
  .kh-anm-row::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: ${K.lineStrong}; }
  .kh-anm-row.is-done::before { background: ${K.ok}; }
  .kh-anm-row.is-in_progress::before { background: ${K.warn}; }
  .kh-anm-rh { min-height: 58px; padding: 11px 12px 11px 16px !important; gap: 10px !important; }
  .kh-anm-n { font-size: 14px !important; line-height: 1.3; }
  .kh-anm-m { margin-top: 3px !important; font-size: 11.5px !important; line-height: 1.4; }
  .kh-anm-us { margin-top: 6px !important; padding: 5px 9px !important; border-radius: 9px !important; font-size: 11px !important; gap: 4px 10px !important; }
  .kh-anm-r { gap: 6px !important; }
  .kh-anm-r > :not(.kh-anm-tog) { padding: 3px 9px !important; border-radius: 999px !important; font-size: 11px !important; }
  .kh-anm-tog { display: inline-block; width: 16px; height: 16px; font-size: 0 !important; background: ${K.textFaint};
    -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E") center / contain no-repeat; transition: transform .2s ease; }
  .kh-anm-row.is-open .kh-anm-tog { transform: rotate(180deg); }
  .kh-anm-x { padding: 2px 12px 12px 16px !important; }
  .kh-anm-x > div { padding-top: 7px !important; padding-bottom: 7px !important; font-size: 12px !important; }
  .kh-anm-x > div span, .kh-anm-x > div div { font-size: 11.5px !important; }
  /* Event Day station > Collect from store card on a phone: title across the
     top (up to two lines, so the station name is never cut), the meta line
     under it with the Go Collect / Done button beside it instead of on a row
     of its own, and the "N of M collected" strip as two short lines (the count,
     then bar + % + target). Send to transport, when it shows, gets its own
     full-width row. */
  .kh-scope .kh-edss { padding: 10px 10px 2px !important; }
  .kh-scope .kh-edssc { padding: 12px !important; border-radius: 16px !important; margin-bottom: 8px !important;
    box-shadow: 0 1px 2px rgba(17,28,51,.05) !important; }
  .kh-scope .kh-edssc-h { display: grid !important; grid-template-columns: 36px minmax(0,1fr) auto; grid-template-areas: "i t t" "i m b";
    column-gap: 10px !important; row-gap: 6px !important; align-items: center !important; }
  .kh-scope .kh-edssc-ico { grid-area: i; width: 36px !important; height: 36px !important; border-radius: 11px !important; }
  .kh-scope .kh-edssc-ico svg { width: 18px; height: 18px; }
  .kh-scope .kh-edssc-txt { display: contents !important; }
  .kh-scope .kh-edssc-t { grid-area: t; min-width: 0; font-size: 14px !important; line-height: 1.25;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .kh-scope .kh-edssc-m { grid-area: m; min-width: 0; margin-top: 0 !important; font-size: 11.5px !important; gap: 2px 4px !important; line-height: 1.3; }
  .kh-scope .kh-edssc-go { grid-area: b; min-height: 40px !important; padding: 8px 14px !important; border-radius: 12px !important; font-size: 13px !important; }
  .kh-scope .kh-edssc-send { grid-column: 1 / -1; order: 5; flex: 1 1 100%; justify-content: center; min-height: 44px; padding: 10px 14px !important; }
  .kh-scope .kh-edssc-timer { margin-top: 8px !important; }
  .kh-scope .kh-edssc-prog { margin-top: 10px !important; }
  .kh-scope .kh-edcs { display: grid !important; grid-template-columns: 26px minmax(0,1fr) auto auto 16px; grid-template-areas: "i t t t x" "i b p y x";
    column-gap: 10px !important; row-gap: 6px; align-items: center; padding: 9px 12px !important; border-radius: 12px !important; }
  .kh-scope .kh-edcs.is-all { grid-template-areas: "i t t t x" "i y y y x"; padding-left: 15px !important; }
  .kh-scope .kh-edcs-ico { grid-area: i; width: 26px !important; height: 26px !important; border-radius: 8px !important; }
  .kh-scope .kh-edcs-t { grid-area: t; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 13px !important; }
  .kh-scope .kh-edcs-bar { grid-area: b; min-width: 0 !important; max-width: none !important; }
  .kh-scope .kh-edcs-pct { grid-area: p; min-width: 0 !important; font-size: 12px !important; }
  .kh-scope .kh-edcs-y::before { content: "\\00B7"; margin-right: 6px; color: ${K.textFaint}; }
  .kh-scope .kh-edcs.is-all .kh-edcs-y::before { content: none; }
  .kh-scope .kh-edcs-sp { display: none !important; }
  .kh-scope .kh-edcs-y { grid-area: y; font-size: 10px !important; }
  .kh-scope .kh-edcs-x { grid-area: x; }
}
@media (max-width: 640px) and (prefers-reduced-motion: reduce) { .kh-anm-tog { transition: none; } }
@keyframes kh-anm-up { from { transform: translateY(48px); opacity: .5; } to { transform: none; opacity: 1; } }
@media (max-width: 640px) and (prefers-reduced-motion: no-preference) {
  .kh-scope .kh-sopm-panel { animation: kh-sopm-up .3s cubic-bezier(.2,.8,.2,1); }
}
@keyframes kh-sopm-up { from { transform: translateY(40px); opacity: .4; } to { transform: none; opacity: 1; } }
@media (max-width: 640px) and (hover: none) {
  .kh-scope .kh-hubtabs > .kh-tab:focus-visible { outline: none; }
  /* A touch leaves :hover stuck on the last row tapped, which then looked
     half-selected (grey) next to the real selection. */
  .kh-scope .kh-segwrap > .kh-seg:not(.is-active):hover { background: transparent !important; }
  .kh-scope .kh-segwrap > .kh-seg.is-active:hover { background: ${K.segSelBg} !important; }
}
`;

// Inject (or refresh) the stylesheet. Rewriting textContent when the tag
// already exists means an edit to KITCHEN_CSS shows up on hot reload instead of
// silently keeping the stale rules until a hard refresh.
if (typeof document !== "undefined") {
  let s = document.getElementById("ambria-kitchen-css");
  if (!s) {
    s = document.createElement("style");
    s.id = "ambria-kitchen-css";
    document.head.appendChild(s);
  }
  if (s.textContent !== KITCHEN_CSS) s.textContent = KITCHEN_CSS;
}

export { K, type, tone, TONES, KITCHEN_CSS };
