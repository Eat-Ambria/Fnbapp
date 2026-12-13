// Ambria FnB — one colour per venue, shared by every calendar that tints a
// function by where it happens (Dashboard, Service Ops). Kept in one place so
// a venue added or recoloured here changes everywhere at once instead of the
// screens drifting apart.
export const VENUE_PALETTE = {
  "Ambria Pushpanjali":{code:"AP",c:"#D85A30",bg:"#FAECE7"},
  "Ambria Exotica":{code:"AE",c:"#BA7517",bg:"#FAEEDA"},
  "Manaktala Farm":{code:"MKT",c:"#2563EB",bg:"#EAF1FE"},
  "Ambria Restro":{code:"AR",c:"#1D9E75",bg:"#E1F5EE"},
  "Outdoor Catering (ODC)":{code:"ODC",c:"#7F77DD",bg:"#EEEDFE"},
  "Ambria Manaktala":{code:"AM",c:"#BA7517",bg:"#FAEEDA"},
  "Ambria Cuisine":{code:"AC",c:"#378ADD",bg:"#E6F1FB"},
};

// Fallback for any venue not listed above.
export function venueTone(venue) {
  return VENUE_PALETTE[venue] || {code:"EV",c:"#2563EB",bg:"#EAF1FE"};
}
