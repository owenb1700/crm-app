// Fixes a name typed in lowercase (or copy-pasted that way) without
// touching anything that's already capitalized -- "ABC Mechanical" and
// "HVAC Solutions" come through untouched, acronyms included, because only
// a word's first letter is ever changed, never the rest of it.
//
// Applied at save time, for company and person names, on both create and
// edit -- never live as someone types, so it never fights with what
// they're in the middle of typing.
export function capitalizeWords(str) {
  return String(str || "").replace(/(^|\s)([a-z])/g, (_, pre, c) => pre + c.toUpperCase());
}
