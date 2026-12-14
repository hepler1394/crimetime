// Pieces of line-picking the short-video formats share: which sentences can be cut together, which
// stand alone, which open cold, and the on-screen hook cut from the first line heard. Moved out of
// series.mjs so the clock format uses the same rules; series re-exports them under the same names.
import { sentences, shortHook, clauseStart, readsCold, standsAlone } from "./select.mjs";
import { statusLine } from "./status.mjs";
import { ATTRIBUTED } from "./cover.mjs";

// The sentence with every sentence it is cut together with, in script order.
export const chainOf = (n, by) => { const c = [n]; while (by.get(c[0]).joinPrev != null && by.has(by.get(c[0]).joinPrev) && !c.includes(by.get(c[0]).joinPrev)) c.unshift(by.get(c[0]).joinPrev); while (by.get(c[c.length - 1]).joinNext != null && by.has(by.get(c[c.length - 1]).joinNext) && !c.includes(by.get(c[c.length - 1]).joinNext)) c.push(by.get(c[c.length - 1]).joinNext); return c; };

// A part's first line is heard with nothing before it. checkSelection's rules (select.mjs) catch That,
// It, But, So and the like; a part also cannot open on a pronoun with no one named ("He then..."),
// on a time that is only a time after the line before ("Three days later, that message changed.",
// "The next morning...") or on "that message", "this night": all of them need the part before.
const NEEDS_BEFORE = /^(he|she|his|her|him|hers|their|them|we)\b|^(the|a|one) (next|following|previous|same|other|second|third|fourth|last|first|final) |^((\w+|\d+) (seconds?|minutes?|hours?|days?|weeks?|months?|years?) (later|earlier|before|after)|later|earlier|meanwhile|afterward|afterwards|next|now|another|one more|while|once|when|after|before|that night|that morning|that day)\b|\b(that|this|these|those) (message|night|day|morning|evening|week|month|year|time|moment|point|man|woman|person|case|house|car|phone|call|decision|detail|statement)\b/i;
export const opensCold = (text) => { const first = sentences(text)[0] || String(text); const x = String(first).replace(/^["\u201c]/, "").trim(); return readsCold(x) && !NEEDS_BEFORE.test(x); };

// The sentences a part may be cut from: every one that stands alone, with every sentence it is cut
// together with (a line the voice track runs into the next with no pause comes along, so both have to
// qualify; a joined line may open on a connective). The status chain stays whatever it says: the last
// part narrates it as standaloneStatus gives it, or the clip is held.
export function usable(cands, by) {
  const keep = new Set();
  const st = statusLine(cands);
  const stChain = (() => { const out = new Set(); if (!st) return out; const walk = (c, k) => { while (c && !out.has(c.n)) { out.add(c.n); c = by.get(c[k]); } }; walk(st, "joinPrev"); walk(by.get(st.joinNext), "joinNext"); return out; })();
  const chainOk = (c) => {
    const ns = [c.n]; let p = c, q = c;
    while (p.joinPrev != null && by.has(p.joinPrev) && !ns.includes(p.joinPrev)) { p = by.get(p.joinPrev); ns.unshift(p.n); }
    while (q.joinNext != null && by.has(q.joinNext) && !ns.includes(q.joinNext)) { q = by.get(q.joinNext); ns.push(q.n); }
    return ns.every((n, i) => standsAlone(by.get(n).text, { joined: i > 0 }));
  };
  for (const c of cands) if (stChain.has(c.n) || chainOk(c)) keep.add(c.n);
  return cands.filter((c) => keep.has(c.n));
}

// The on-screen hook: the first spoken line itself, or the clause of it that fits two lines at the
// overlay's size (overlay.html shrinks to 52px; Bebas Neue at 60px holds about 38 characters a line
// in the 846px between its margins, so 80 characters is two lines). Never a later sentence of the part.
export const HOOK_LINES = 2;
export const HOOK_CHARS = 80;
// A clause that says whose claim the rest of the sentence is ("Prosecutors say that", "According to the
// charging documents", "A new motion claims that"). Every short-video format's hook and cover come from
// seriesHook; a hook that kept only the tail would print an allegation as fact (review I4, R82). The weekly
// reel's shortHook keeps its own behaviour: changing it needs Cory's sign-off.
const ATTRIBUTES = (head) => ATTRIBUTED.test(head) || /\b(allegedly|reportedly|argue[sd]?|arguing|contend(s|ed)?|maintain(s|ed)?|insist(s|ed)?|suggest(s|ed)?|according|accus\w*)\b/i.test(head) || /\b(records?|documents?|filings?|affidavit|complaint|indictment|reports?|files|transcripts?) (show|shows|showed|indicate[sd]?|state[sd]?|reveal(s|ed)?)\b/i.test(head);
// True when t is the end of the sentence and what it leaves off attributes it.
export const attributedTail = (whole, t) => t !== whole && whole.endsWith(t) && ATTRIBUTES(whole.slice(0, whole.length - t.length));
// True when the hook is a cut of the sentence and the part it leaves off, from the head, the tail or both, attributes
// it ("..., prosecutors say.", "..., according to the affidavit.", "..., court records show."). R84 OS1.
export function dropsAttribution(whole, hook) {
  const h = String(hook).replace(/\.\.\.$/, "").trim();
  if (!h || h === whole) return false;
  const at = whole.indexOf(h);
  if (at < 0) return ATTRIBUTES(whole) && !ATTRIBUTES(h);
  return ATTRIBUTES(whole.slice(0, at)) || ATTRIBUTES(whole.slice(at + h.length));
}

// The hook, or null when no cut keeps the attribution and the whole sentence is too long for the overlay: the
// caller then holds the clip (episode-clip.mjs) or takes its next candidate. Never a hook without its attribution.
export function seriesHook(text) {
  // The first sentence only: a line cut together with the next one is heard from its first words.
  const whole = (sentences(String(text).replace(/\s+/g, " ").trim())[0] || String(text)).trim();
  const ok = (h) => (dropsAttribution(whole, h) ? null : h);
  const t = shortHook(whole);
  // A cut is never kept without the part that attributes it: the other cuts below instead.
  if (t.length <= HOOK_CHARS && ok(t)) return t;
  const parts = whole.split(/(?<=[,;:\u2014])\s+/);
  for (let i = parts.length - 1; i >= 1; i--) { const tail = parts.slice(i).join(" "); if (tail.length <= HOOK_CHARS && tail.length >= 20 && clauseStart(tail) && ok(tail)) return tail; }
  for (let i = parts.length - 2; i >= 0; i--) { const head = parts.slice(0, i + 1).join(" ").replace(/[,;:\u2014]$/, ""); if (head.length <= HOOK_CHARS && head.length >= 40 && ok(head)) return head; }
  // No clause fits (one long sentence with no comma): the first words heard, cut where a phrase begins
  // and marked as cut, never more than the two lines the overlay has room for.
  const words = whole.split(" ");
  let cut = 0, len = 0;
  for (let i = 0; i < words.length; i++) { len += words[i].length + (i ? 1 : 0); if (len > HOOK_CHARS - 3) break; if (i >= 3 && PHRASE_STARTS.test(words[i + 1] || "")) cut = i + 1; }
  if (cut < 4) { len = 0; for (let i = 0; i < words.length; i++) { len += words[i].length + (i ? 1 : 0); if (len > HOOK_CHARS - 3) break; cut = i + 1; } }
  // Never end on a word that opens the next phrase ("... investigated whether or not its...").
  while (cut > 4 && DANGLING.test(words[cut - 1])) cut--;
  const first = words.slice(0, cut).join(" ").replace(/[,;:\u2014]$/, "") + "...";
  if (ok(first)) return first;
  // Every cut drops the attribution: the whole sentence when the overlay holds it, else no usable hook.
  return whole.length <= HOOK_CHARS ? whole : null;
}
const DANGLING = /^(the|a|an|its|his|her|their|our|of|or|and|but|to|in|on|at|for|by|with|whether|not|that|than|as|from|into|near)$/i;
const PHRASE_STARTS = /^(near|and|in|at|on|to|from|with|after|before|while|when|as|during|for|by|into|outside|inside|of)$/i;

export const byOf = (prep) => { const by = new Map(prep.cands.map((c) => [c.n, c])); for (const c of prep.cands) for (const k of ["joinPrev", "joinNext"]) if (c[k] != null && !by.has(c[k]) && prep.byN?.has(c[k])) by.set(c[k], prep.byN.get(c[k])); return by; };
