// The status rule: every clip of an episode whose script says where the accused stands carries
// that sentence, narrated or on the end card. A clip that leaves it out is a claim about the case
// with the caveat cut off.

// The last sentence of the script that says where the accused stands, or null.
export function statusLine(cands) {
  const all = (cands || []).filter((c) => c.status);
  return all.length ? all[all.length - 1] : null;
}

// null when the script has no status sentence or an item already narrates it, else the sentence's
// text, for the end card.
export function endStatusFor(items, cands) {
  const s = statusLine(cands);
  if (!s) return null;
  if ((items || []).some((it) => Array.isArray(it.n) && it.n.includes(s.n))) return null;
  return s.text;
}
