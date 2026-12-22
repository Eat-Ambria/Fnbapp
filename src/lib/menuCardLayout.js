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
