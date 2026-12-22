// Ambria FnB — Menu Preview card layout helpers (Menu Builder / Function Plan
// client-facing PDF). Pure logic only — no React, no Supabase — so it can be
// unit tested directly. See src/components/MenuBuilderPreview.jsx for the
// component that renders using these.

// Section name → section photograph. The catalogue's sections are created by
// the sales team and change per package, so they cannot be enumerated here;
// matching on what the section is called is what lets a new one still get a
// picture. An unmatched section name falls through to resolveSectionPhoto's
// other tiers (dish-name vote, then a dish's own photo, then a department
// fallback) rather than going straight to a blank placeholder.
//
// The names on the left are the ones the printed menu actually uses — many
// were read out of the PDF's own text layer, not invented — with the generic
// words a sales user is likely to type kept alongside them. Order matters:
// the first match wins, so the specific names sit above the generic ones.
//
// Word boundaries (\b) are only added around tokens short/common enough to
// collide with an unrelated word — confirmed live against a real 228-item
// menu: bare /dal/ matched "medallion", bare /tea/ matched "steam", bare
// /ice/ matched "rice" (a real section, "Rice Factory", which must keep
// matching maincourse's own "rice" below, not desserts via bare "ice").
// Plain "main" is deliberately left unbounded — real sections are routinely
// named "X Mains" (plural), which \bmain\b would not match.
export const SECTION_ART = [
  [/chatoori|chaat|golgapp|tikki/,                      "chaat"],
  [/snack\s*soiree|tandoor|kebab|seekh|grill|snack/,    "tandoor"],
  [/epicurean|chinese|asian|wok|noodle|momo|sushi/,     "asian"],
  [/mocktail/,                                          "mocktails"],
  [/pour\s*atelier|infusion\s*lounge|\btea\b|coffee/,   "atelier"],
  [/shake|beverage|juice|drink/,                        "beverages"],
  // Drink-ish names with none of the words above in them — added after a
  // real section called "Refreshing Station" fell through everything else
  // to the generic station/counter catch-all at the bottom and ended up
  // with a live-counter photo instead of a drinks one. Must stay above that
  // catch-all.
  [/refresh|sharbat|shikanji|jaljeera|punch|cooler|lemonade|squash|soda|\bwater\b|mineral/, "beverages"],
  // Cuisine names with no literal "international main" in them — added
  // after several real sections (Lebanese, Tres Culturas Cuisine, Italian/
  // Thai/European "Mains") fell through to no match, or to the generic
  // maincourse photo even though an "international" one already exists and
  // fits better.
  [/international\s*main|lebanese|mezze|arabic|shawarma|italian|thai|continental|mexican|tres\s*culturas/, "international"],
  // Above maincourse on purpose: "bread" appears in both, and a section
  // called Accompaniments should take its own picture rather than the mains
  // one.
  [/accompaniment|bread|roti|naan|raita|chutney|papad|pickle|yogurt|curd|dahi/, "accompaniments"],
  // Regional-cuisine names with no generic "main"/"curry"/etc in them —
  // same reasoning as the international entry above.
  [/signature\s*main|main|curry|\bdal\b|paneer|biryani|rice|bread|awadhi|hyderabadi|amritsari|kachi\s*rasoi|phera|punjabi|mughlai|rajasthani/, "maincourse"],
  [/botanical|salad|souperie|soup|starter/,             "salads"],
  // \bice\b (not bare "ice") so this doesn't fire inside "rice" — see the
  // note above the array.
  [/dessert|sweet|mithai|halwa|\bice\b|cheesecake|mousse|pastry|cake|brownie|tiramisu|kulfi|rabri|jalebi|gulab|kheer/, "desserts"],
  [/assembly|thera|live|counter|station|tawa/,          "live"],
];

// A sensible photo for a department when nothing else matched at all — the
// last resort before the blank "PHOTOGRAPH" placeholder. There's no
// dedicated fruits.webp yet, so frt borrows the salads/botanical photo.
const DEPT_FALLBACK_SLUG = { bev: "beverages", kit: "maincourse", bak: "desserts", frt: "salads" };

export function sectionNameSlug(name) {
  var hay = String(name || "").toLowerCase();
  for (var i = 0; i < SECTION_ART.length; i++) {
    if (SECTION_ART[i][0].test(hay)) return SECTION_ART[i][1];
  }
  return null;
}

// Runs the same name-matching table over a section's own dish names and
// returns the majority slug, if at least half the dishes agree — catches a
// section name no keyword list will ever cover (e.g. "Tilla Kulfi" would
// still resolve via its own "Kulfi"-named dishes even without the dedicated
// "kulfi" keyword above).
export function dishVoteSlug(items) {
  if (!items || items.length === 0) return null;
  var counts = {};
  items.forEach(function (it) {
    var slug = sectionNameSlug(it && it.dish_name);
    if (slug) counts[slug] = (counts[slug] || 0) + 1;
  });
  var threshold = Math.ceil(items.length / 2);
  var bestSlug = null;
  var bestCount = 0;
  Object.keys(counts).forEach(function (slug) {
    if (counts[slug] > bestCount) { bestSlug = slug; bestCount = counts[slug]; }
  });
  return (bestSlug && bestCount >= threshold) ? bestSlug : null;
}

// The full fallback chain for a section's photo, in order of how specific/
// trustworthy the source is. Never bottoms out at nothing as long as
// `deptId` is one of bev/kit/bak/frt — the caller's "is-empty" placeholder
// styling becomes a last-resort guard rather than something ~30% of real
// sections actually hit.
//
//   1. an uploaded section photo (`image`) — always wins when present
//   2. the section's own name, via SECTION_ART
//   3. a majority vote over the section's dish names, via SECTION_ART again
//   4. the first dish (in display order) that has its own photo
//      (`dishImageMap[dish_name]`, e.g. dishes_master.image_url)
//   5. a generic photo for the section's department
//
// `base` is the asset base path (import.meta.env.BASE_URL in the app);
// defaults to '' so tests can assert on the bare "menu/<slug>.webp" suffix.
export function resolveSectionPhoto({ name, image, items, dishImageMap, deptId, base }) {
  var b = base || "";
  if (image) return { src: image, tier: "uploaded" };

  var nameSlug = sectionNameSlug(name);
  if (nameSlug) return { src: b + "menu/" + nameSlug + ".webp", tier: "name" };

  var voteSlug = dishVoteSlug(items);
  if (voteSlug) return { src: b + "menu/" + voteSlug + ".webp", tier: "vote" };

  if (dishImageMap && items) {
    for (var i = 0; i < items.length; i++) {
      var url = dishImageMap[items[i] && items[i].dish_name];
      if (url) return { src: url, tier: "dishPhoto" };
    }
  }

  var deptSlug = DEPT_FALLBACK_SLUG[deptId];
  if (deptSlug) return { src: b + "menu/" + deptSlug + ".webp", tier: "deptFallback" };

  return { src: null, tier: "none" };
}

// ── Sheet grouping (page-count) ──────────────────────────────────────────
// The printed menu gives every catalogue section its own A4 sheet, but a real
// catalogue routinely has a run of single- or two-dish sections (a chutney, a
// papad, a lone dessert) that each still burn a full sheet. packSheets groups
// *consecutive* small sections in the *same department* onto a shared sheet
// instead — a department change always starts a new sheet, and a section is
// never split or reordered (Finding 2's ordering must still hold after this
// runs).
//
// Capacity is an estimate of printed row-height, in arbitrary units, read off
// the preview panel's own CSS clamp()s at ~820px wide (~8.2px per cqw): a
// section header costs "~2.2" rows; each dish costs "1" row, plus roughly one
// more row per ~42 characters of its own description. These are deliberately
// named constants, not inline numbers, so a live overflow check (see
// MenuBuilderPreview.jsx's Playwright verification) can recalibrate them in
// one place. Live-checked against two real events: a first pass at 27
// overflowed one 3-block sheet by ~2% (the weight model doesn't account for
// a wrapped dish name, or the once-per-sheet diet line) — 24 leaves enough
// margin that both events render with zero overflowing panels.
export const SHEET_CAPACITY = 24;
export const SECTION_HEADER_WEIGHT = 2.2;
export const DESC_CHARS_PER_LINE = 42;
export const BIG_SECTION_FRACTION = 0.55;
export const MAX_BLOCKS_PER_SHEET = 3;

var PHOTO_TIER_RANK = { uploaded: 4, name: 3, vote: 2, dishPhoto: 1, deptFallback: 0, none: -1 };

export function dishWeight(descLen) {
  return 1 + Math.ceil((descLen || 0) / DESC_CHARS_PER_LINE);
}

// descLens: one entry per dish actually printed in the section — after any
// alt-group merge has already collapsed alternatives (e.g. "Dish X / Dish Y")
// down to the single line they'll render as, so weight reflects real printed
// rows, not raw item count. Each entry is that dish's own description length
// (its character count), or 0/falsy for a dish with no description.
export function sectionWeight(descLens) {
  var sum = 0;
  (descLens || []).forEach(function (len) { sum += dishWeight(len); });
  return SECTION_HEADER_WEIGHT + sum;
}

// A section this large always keeps its own sheet — unchanged from today's
// one-page-per-section behaviour — rather than ever being a candidate to
// share one with a neighbor.
export function isBigSection(weight, capacity) {
  return weight >= (capacity || SHEET_CAPACITY) * BIG_SECTION_FRACTION;
}

// Among a sheet's blocks, picks the photo whose resolveSectionPhoto tier is
// most specific (uploaded > name > vote > dishPhoto > deptFallback); ties go
// to the heaviest (most-dish) block. A grouped sheet shows one deliberate
// photo, never a cramped row of thumbnails.
function bestPhoto(group) {
  var best = null;
  group.forEach(function (p) {
    if (!p.photo || !p.photo.src) return;
    var rank = PHOTO_TIER_RANK[p.photo.tier] != null ? PHOTO_TIER_RANK[p.photo.tier] : -1;
    var bestRank = best ? (PHOTO_TIER_RANK[best.photo.tier] != null ? PHOTO_TIER_RANK[best.photo.tier] : -1) : -Infinity;
    if (!best || rank > bestRank || (rank === bestRank && (p.weight || 0) > (best.weight || 0))) {
      best = p;
    }
  });
  return best ? best.photo : null;
}

function sheetFromGroup(group) {
  var totalWeight = 0;
  group.forEach(function (p) { totalWeight += (p.weight || 0); });
  return {
    key: group.map(function (p) { return p.key; }).join('+'),
    deptId: group[0].deptId,
    blocks: group.map(function (p) { return { key: p.key, title: p.title, items: p.items }; }),
    photo: bestPhoto(group),
    weight: totalWeight,
  };
}

// Turns the one-entry-per-section `pages` list into sheets. Each input page
// needs { key, title, items, deptId, weight, photo } — weight (sectionWeight
// above) and photo (resolveSectionPhoto above) are pre-resolved by the caller,
// since both need data (salesMeta descriptions, dishImageMap) this pure
// module doesn't own.
export function packSheets(pages, opts) {
  var capacity = (opts && opts.capacity) || SHEET_CAPACITY;
  var maxBlocks = (opts && opts.maxBlocksPerSheet) || MAX_BLOCKS_PER_SHEET;
  var list = pages || [];
  var sheets = [];
  var i = 0;
  while (i < list.length) {
    var p = list[i];
    if (isBigSection(p.weight, capacity)) {
      sheets.push(sheetFromGroup([p]));
      i++;
      continue;
    }
    var group = [p];
    var total = p.weight;
    var j = i + 1;
    while (
      j < list.length &&
      group.length < maxBlocks &&
      list[j].deptId === p.deptId &&
      !isBigSection(list[j].weight, capacity) &&
      total + list[j].weight <= capacity
    ) {
      total += list[j].weight;
      group.push(list[j]);
      j++;
    }
    sheets.push(sheetFromGroup(group));
    i = j;
  }
  return sheets;
}
