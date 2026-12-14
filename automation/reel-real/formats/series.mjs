// Format 7, Series: one episode told in three parts (two when the material is thin), each 45 to
// 62 s, each cut from its own run of the script so no sentence is heard twice. Part 1 is the
// hook and the setup, the middle part the turn, the last part where it stands.
//
// Only the last part narrates the status sentence; the others carry it on the end card
// (episode-clip's endStatusFor). Every part opens on a line that reads cold: checkSelection's
// hook rules (no pointing back, no talk about the story, no line inside a quotation) apply to
// each part's first line, and the first piece is checked again after the cuts are made.
import { WORDS, sentences, modelSelection, heuristicSelection, checkSelection, shortHook, clauseStart, readsCold, standsAlone, pronounSubject } from "../select.mjs";
import { withNeighbours, makeItems, lengthOf } from "../items.mjs";
import { statusLine, standaloneStatus } from "../status.mjs";

const supported = (c) => c.material || c.status;
const wordsOf = (run) => run.filter(supported).reduce((a, c) => a + c.words, 0);

/**
 * splitParts(cands, parts, total?) -> Cand[][]
 * The sentences that carry material, a status line or an opening question, in `parts` runs by
 * their place in the script: the boundaries fall at equal thirds (or halves) of the script's
 * sentence count (`total`, else one past the highest sentence number given). A sentence that
 * cannot be cut from its neighbour goes with it. The status sentence, with whatever is joined to
 * it, is always in the last run. No sentence is in two runs.
 */
export function splitParts(cands, parts, total = null) {
  const N = total || cands.reduce((m, c) => Math.max(m, c.n), -1) + 1;
  const present = new Map(cands.map((c) => [c.n, c]));
  const rootOf = (c) => { let r = c; while (r.joinPrev != null && present.has(r.joinPrev)) r = present.get(r.joinPrev); return r.n; };
  const st = statusLine(cands);
  const stRoot = st ? rootOf(st) : null;
  const runs = Array.from({ length: parts }, () => []);
  for (const c of cands) {
    if (!(c.material || c.status || c.question)) continue;
    const root = rootOf(c);
    runs[root === stRoot ? parts - 1 : Math.min(parts - 1, Math.floor((root * parts) / N))].push(c);
  }
  return runs;
}

const list = (parts) => parts.map((p) => `Part ${p}`).join(" and ");

// The caption line that names the other parts by number.
export function partNote(index, of) {
  const after = [], before = [];
  for (let p = 1; p <= of; p++) if (p > index) after.push(p); else if (p < index) before.push(p);
  const out = [];
  if (after.length) out.push(`${list(after)} ${after.length > 1 ? "follow" : "follows"} on this account.`);
  if (before.length) out.push(`${list(before)} ${before.length > 1 ? "are" : "is"} on this account.`);
  return out.join(" ");
}

// The hook with the sentences it cannot be cut from first (a hook joined to the line before it opens
// on that line, so that line is heard first), the rest in story order, the status line and what is
// joined to it last.
// The sentence with every sentence it is cut together with, in script order.
export const chainOf = (n, by) => { const c = [n]; while (by.get(c[0]).joinPrev != null && by.has(by.get(c[0]).joinPrev) && !c.includes(by.get(c[0]).joinPrev)) c.unshift(by.get(c[0]).joinPrev); while (by.get(c[c.length - 1]).joinNext != null && by.has(by.get(c[c.length - 1]).joinNext) && !c.includes(by.get(c[c.length - 1]).joinNext)) c.push(by.get(c[c.length - 1]).joinNext); return c; };

export function orderLines(lines, hookN, statusN, by) {
  const head = chainOf(hookN, by);
  const tail = statusN != null && !head.includes(statusN) ? chainOf(statusN, by) : [];
  const rest = lines.filter((n) => !head.includes(n) && !tail.includes(n)).sort((a, b) => a - b);
  return [...head, ...rest, ...tail];
}

// A line whose subject is a bare pronoun ("She told investigators ...") is heard right after the line
// that names her, or not at all: it stays only when the line before it in the clip is its script
// predecessor (n-1) or what it is cut together with. Lines in `keep` (the opening, the status
// statement) stay whatever they say; a line cut together with one that goes, goes with it.
export function dropOrphans(lines, by, keep = new Set()) {
  const out = [], gone = new Set();
  for (const n of lines) {
    const c = by.get(n), prev = out[out.length - 1];
    if (c.joinPrev != null && gone.has(c.joinPrev)) { gone.add(n); continue; }
    if (!keep.has(n) && pronounSubject(c.text) && !(prev != null && (prev === n - 1 || prev === c.joinPrev))) { gone.add(n); continue; }
    out.push(n);
  }
  return out;
}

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
export function seriesHook(text) {
  // The first sentence only: a line cut together with the next one is heard from its first words.
  const whole = (sentences(String(text).replace(/\s+/g, " ").trim())[0] || String(text)).trim();
  const t = shortHook(whole);
  if (t.length <= HOOK_CHARS) return t;
  const parts = whole.split(/(?<=[,;:\u2014])\s+/);
  for (let i = parts.length - 1; i >= 1; i--) { const tail = parts.slice(i).join(" "); if (tail.length <= HOOK_CHARS && tail.length >= 20 && clauseStart(tail)) return tail; }
  for (let i = parts.length - 2; i >= 0; i--) { const head = parts.slice(0, i + 1).join(" ").replace(/[,;:\u2014]$/, ""); if (head.length <= HOOK_CHARS && head.length >= 40) return head; }
  // No clause fits (one long sentence with no comma): the first words heard, cut where a phrase begins
  // and marked as cut, never more than the two lines the overlay has room for.
  const words = whole.split(" ");
  let cut = 0, len = 0;
  for (let i = 0; i < words.length; i++) { len += words[i].length + (i ? 1 : 0); if (len > HOOK_CHARS - 3) break; if (i >= 3 && PHRASE_STARTS.test(words[i + 1] || "")) cut = i + 1; }
  if (cut < 4) { len = 0; for (let i = 0; i < words.length; i++) { len += words[i].length + (i ? 1 : 0); if (len > HOOK_CHARS - 3) break; cut = i + 1; } }
  // Never end on a word that opens the next phrase ("... investigated whether or not its...").
  while (cut > 4 && DANGLING.test(words[cut - 1])) cut--;
  return words.slice(0, cut).join(" ").replace(/[,;:\u2014]$/, "") + "...";
}
const DANGLING = /^(the|a|an|its|his|her|their|our|of|or|and|but|to|in|on|at|for|by|with|whether|not|that|than|as|from|into|near)$/i;
const PHRASE_STARTS = /^(near|and|in|at|on|to|from|with|after|before|while|when|as|during|for|by|into|outside|inside|of)$/i;

const totalOf = (prep) => (prep.byN?.size ? Math.max(...prep.byN.keys()) + 1 : null);
const byOf = (prep) => { const by = new Map(prep.cands.map((c) => [c.n, c])); for (const c of prep.cands) for (const k of ["joinPrev", "joinNext"]) if (c[k] != null && !by.has(c[k]) && prep.byN?.has(c[k])) by.set(c[k], prep.byN.get(c[k])); return by; };
const strength = (c) => (c.docs[0]?.score || 0) + c.footage.length;

const cache = new WeakMap();

// The model and the clock a plan needs, when the caller (the driver) gave none.
async function contextOf(ctx) {
  const c = { say: () => {}, ...(ctx || {}) };
  if (!c.chat || !c.loadConfig) { const llm = await import("../../llm.mjs"); c.chat = c.chat || llm.chat; c.loadConfig = c.loadConfig || llm.loadConfig; }
  return c;
}

// One part, planned on its own: { items, hookText, ... } or { hold }.
async function planPart(prep, variant, { chat, loadConfig, say, makeItems: mk = makeItems }) {
  const { ep, material, dir } = prep;
  const { index, of, part } = variant;
  const last = index === of;
  const by = byOf(prep);
  const partCands = splitParts(usable(prep.cands, by), of, totalOf(prep))[index - 1];
  if (wordsOf(partCands) < WORDS.min) return { hold: `${part} has ${wordsOf(partCands)} supported words that stand alone; a part needs ${WORDS.min}.` };

  // This part's sentences only, and the status line only where this part is the last.
  const opts = { requireStatus: last };
  let sel = await modelSelection(ep, partCands, { chat, loadConfig, say, ...opts });
  let why = [];
  if (!sel) {
    sel = heuristicSelection(partCands, opts);
    const bad = sel ? checkSelection(sel, partCands, opts) : ["no sentence can open the part on its own"];
    if (bad.length) { say(`  heuristic selection refused: ${bad.join("; ")}`); sel = null; why = bad; }
  }
  if (!sel) return { hold: `no cut of ${part} met the rules: ${why.join("; ")}.` };

  // The last part ends on where the accused stands: the script's own last status line.
  const ss = last ? standaloneStatus(prep.cands, by) : null;
  if (ss?.hold) return { hold: ss.hold };
  const stN = ss ? ss.ns[ss.ns.length - 1] : null;
  let lines = withNeighbours(last && ss ? [...sel.lines.filter((n) => !by.get(n).status || ss.ns.includes(n)), ...ss.ns] : sel.lines, by);
  // The hook is the first line of the selection that opens cold; one that does not stays in the part, later.
  const rootOf = (n) => { let c = by.get(n); while (c.joinPrev != null && by.has(c.joinPrev)) c = by.get(c.joinPrev); return c; };
  const hookN = [sel.lines[0], ...[...sel.lines.slice(1)].sort((a, b) => a - b)].find((n) => { const r = rootOf(n); return r.words >= 6 && !r.inQuote && !(last && n === stN) && opensCold(r.text) && !pronounSubject(r.text); });
  if (hookN == null) return { hold: `no sentence of ${part}'s selection can open it: each one needs a line before it.` };
  // What stays whatever it says: the opening. The status statement names its subject and the rest of its chain is cut with its predecessor, so it needs no exemption.
  const keep = new Set(chainOf(hookN, by));
  const settle = (ls) => dropOrphans(ls, by, keep);
  lines = settle(orderLines(lines, hookN, last ? stN : null, by));
  say(`  ${part} lines (${sel.by}): ${lines.join(", ")}`);
  let items = await mk({ dir, lines, by, material });

  // Short of the format's length: add the strongest sentences of this part that are not in yet, in
  // story order, between the opening and the status line. A sentence that would be left with a
  // pronoun and no antecedent is not added.
  const spare = partCands.filter((c) => c.material && !c.question && !c.status && c.words <= 40 && !lines.includes(c.n)).sort((a, b) => strength(b) - strength(a));
  while (lengthOf(items) < 47 && spare.length) {
    const add = spare.shift();
    if (lines.includes(add.n)) continue;
    let hookLen = 1;
    while (hookLen < lines.length && by.get(lines[hookLen - 1]).joinNext === lines[hookLen]) hookLen++;
    let tailAt = last ? lines.findIndex((n, i) => i >= hookLen && n === stN) : -1;
    if (tailAt > hookLen && by.get(lines[tailAt]).joinPrev === lines[tailAt - 1]) tailAt--;
    const added = withNeighbours([add.n], by).filter((n) => !lines.includes(n));
    const body = lines.slice(hookLen, tailAt > 0 ? tailAt : undefined).concat(added).sort((a, b) => a - b);
    const before = lines;
    const next = [...lines.slice(0, hookLen), ...body, ...(tailAt > 0 ? lines.slice(tailAt) : [])];
    if (settle(next).length !== next.length) continue;
    lines = next;
    try { items = await mk({ dir, lines, by, material }); } catch (e) { lines = before; say(`  skipped sentence ${add.n}: ${e.message}`); }
  }
  // Over the format's length: drop the weakest middle line (and any pronoun line that leaves without its antecedent).
  while (lengthOf(items) > 60 && items.length > 4) {
    const mid = items.map((it, i) => ({ it, i })).filter(({ it, i }) => i > 0 && it.kind === "voice" && !it.cand.status && items[i + 1]?.kind !== "audio");
    if (!mid.length) break;
    mid.sort((a, b) => strength(a.it.cand) - strength(b.it.cand));
    const gone = new Set(mid[0].it.n);
    lines = settle(lines.filter((n) => !gone.has(n)));
    items = await mk({ dir, lines, by, material });
  }

  // The audit holds a part under the format's length, so a plan that falls short is held before it renders (the
  // filter for lines that stand alone can leave an episode too little to fill a part).
  if (lengthOf(items) < 45) return { hold: `${part} would run ${lengthOf(items).toFixed(1)} s from the lines that stand alone and have something to show; a series part is 45 to 62 s.` };

  // Whatever the cuts did, the part's first piece is heard cold.
  if (!opensCold(items[0].text)) return { hold: `${part} would open on "${items[0].text.slice(0, 60)}", which needs a line before it.` };

  // The on-screen hook is the first line heard (the part badge carries "Part N of M"); the cover carries the label too.
  const hook = seriesHook(items[0].text);
  return { items, hookText: hook, coverHook: `${part}: ${hook}`, hookLines: HOOK_LINES, part, captionExtra: partNote(index, of) };
}

// Every part of a series of `of`, planned in order and stopping at the first that cannot be made. Kept per
// prep (and the sentences left in it), so variants and plan never run the model twice for a part.
async function planSet(prep, of, ctx) {
  const sig = prep.cands.map((c) => c.n).join(",");
  let m = cache.get(prep);
  if (!m || m.sig !== sig) { m = { sig, sets: new Map() }; cache.set(prep, m); }
  if (!m.sets.has(of)) m.sets.set(of, (async () => {
    const results = [];
    for (let index = 1; index <= of; index++) {
      const variant = { key: `series-${index}`, part: `Part ${index} of ${of}`, index, of };
      const r = await planPart(prep, variant, ctx);
      results.push(r);
      if (r.hold) return { results, bad: { part: variant.part, reason: r.hold } };
    }
    return { results, bad: null };
  })());
  return m.sets.get(of);
}

export default {
  name: "series", seconds: [45, 62], aerialMax: 1, clone: true,

  // A series is all or none: the parts are offered only when every one of them can be planned (the same
  // selection, standalone and length checks plan applies), so "Part 1 of 2" is never built for a Part 2
  // that holds.
  variants: async (prep, ctx) => {
    if (!prep?.cands?.length) return { none: "the episode has no sentences to split into parts" };
    const by = byOf(prep);
    const cands = usable(prep.cands, by);
    const c = await contextOf(ctx);
    const reasons = [];
    for (const of of [3, 2]) {
      if (splitParts(cands, of, totalOf(prep)).some((r) => wordsOf(r) < WORDS.min)) continue;
      const set = await planSet(prep, of, c);
      if (!set.bad) return set.results.map((_, k) => ({ key: `series-${k + 1}`, part: `Part ${k + 1} of ${of}`, index: k + 1, of }));
      reasons.push(`${set.bad.part}: ${set.bad.reason}`);
    }
    return { none: reasons.length ? `a series is all or none, and not every part can be made. ${reasons.join(" ")}` : `the script's supported sentences do not make two parts of ${WORDS.min} words each` };
  },

  plan: async (prep, variant, ctx) => {
    const set = await planSet(prep, variant.of, await contextOf(ctx));
    const mine = set.results[variant.index - 1];
    if (mine?.hold) return mine;
    // All or none: a sibling that cannot be made holds this part too.
    if (set.bad) return { hold: `${set.bad.part} cannot be made (${set.bad.reason}), and a series is all or none, so ${variant.part} is held with it.` };
    return mine;
  },
};
