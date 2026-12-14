// The status rule: every clip of an episode whose script says where the accused stands carries
// that sentence, narrated or on the end card. A clip that leaves it out is a claim about the case
// with the caveat cut off.
import { standsAlone } from "./select.mjs";

// The last sentence of the script that says where the accused stands, or null.
export function statusLine(cands) {
  const all = (cands || []).filter((c) => c.status);
  return all.length ? all[all.length - 1] : null;
}

const CONNECTIVE = /^["“]?(but|and|so|then|still|yet)\b/i;
const wordCount = (t) => String(t).trim().split(/\s+/).filter(Boolean).length;

/**
 * standaloneStatus(cands, byN?) -> { ns, text } | { hold } | null
 * The status statement as it can be heard or read with nothing before it. null when the script has
 * none. The status sentence with its join chain (joinPrev back to the root) when that reads as one
 * standalone statement of at most 45 words ("Kohberger pleaded guilty ... and was sentenced to
 * life. But in July 2026, he filed a petition."); else the last status-flagged sentence that stands
 * alone and does not open on a connective; else { hold } with the reason.
 */
export function standaloneStatus(cands, byN = null) {
  const s = statusLine(cands);
  if (!s) return null;
  const all = new Map((cands || []).map((c) => [c.n, c]));
  const get = (n) => all.get(n) || byN?.get(n);
  const chain = [s];
  while (chain[0].joinPrev != null && get(chain[0].joinPrev) && chain.length < 8) chain.unshift(get(chain[0].joinPrev));
  const text = chain.map((c) => c.text.trim()).join(" ");
  if (wordCount(text) <= 45 && chain.every((c, i) => standsAlone(c.text, { joined: i > 0 })) && !CONNECTIVE.test(chain[0].text.trim())) return { ns: chain.map((c) => c.n), text };
  const alone = [...(cands || [])].reverse().find((c) => c.status && !CONNECTIVE.test(c.text.trim()) && standsAlone(c.text) && wordCount(c.text) <= 45);
  if (alone) return { ns: [alone.n], text: alone.text.trim() };
  return { hold: "the status line cannot stand alone on the end card: it leans on the sentence before it or talks to the listener, and no other sentence of the script says where the accused stands." };
}

// null when the script has no status sentence or an item already narrates it (the script's last status
// sentence, or whichever statement standaloneStatus gives for the card when that is the fallback
// sentence); else the text for the end card; else { hold } when no statement of the status can
// stand alone there.
export function endStatusFor(items, cands, byN = null) {
  const s = statusLine(cands);
  if (!s) return null;
  const narrated = (n) => (items || []).some((it) => Array.isArray(it.n) && it.n.includes(n));
  if (narrated(s.n)) return null;
  const st = standaloneStatus(cands, byN);
  if (st.hold) return { hold: st.hold };
  if (st.ns.some(narrated)) return null;
  return st.text;
}
