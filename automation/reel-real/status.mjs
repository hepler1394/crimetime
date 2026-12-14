// The status rule: every clip of an episode whose script says where the accused stands carries
// that sentence, narrated or on the end card. A clip that leaves it out is a claim about the case
// with the caveat cut off.
import { standsAlone, pronounSubject } from "./select.mjs";

// The last sentence of the script that says where the accused stands, or null.
export function statusLine(cands) {
  const all = (cands || []).filter((c) => c.status);
  return all.length ? all[all.length - 1] : null;
}

const CONNECTIVE = /^["“]?(but|and|so|then|still|yet)\b/i;
// A status is a statement: it has a finite verb. "A crime, an investigation, arrests, a verdict, an
// ending." matches the status words and says nothing. A small pattern, not a parser: an auxiliary, a
// past tense (-ed or a common irregular), or one of the present-tense verbs a status uses.
const VERB = /\b(is|are|was|were|has|have|had|been|will|would|did|does|do|can|could|may|must|gave|got|went|took|made|said|ran|found|held|told|began|won|lost|left|came|saw|stood|spoke|chose|wrote|sent|brought|kept|sold|paid|met|remains?|faces?|awaits?|serves?|serving|maintains?|denies|pleads?|appeals?|stays?|waits?|sits?|lives?|continues?|says?|insists?)\b|\w{3,}ed\b/i;
export const hasVerb = (t) => VERB.test(String(t));
// A sentence the clip formats accept as a status: it stands alone, is a statement, and (as the first
// sentence of the statement) does not open on a pronoun that nothing names.
const okSentence = (t, i) => standsAlone(t, { joined: i > 0 }) && hasVerb(t) && (i > 0 || !pronounSubject(t));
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
  if (wordCount(text) <= 45 && chain.every((c, i) => okSentence(c.text, i)) && !CONNECTIVE.test(chain[0].text.trim())) return { ns: chain.map((c) => c.n), text };
  const alone = [...(cands || [])].reverse().find((c) => c.status && !CONNECTIVE.test(c.text.trim()) && okSentence(c.text, 0) && wordCount(c.text) <= 45);
  if (alone) return { ns: [alone.n], text: alone.text.trim() };
  return { hold: "the status line cannot stand alone on the end card: it leans on the sentence before it, talks to the listener, opens on a pronoun nobody names or is no statement, and no other sentence of the script says where the accused stands." };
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
