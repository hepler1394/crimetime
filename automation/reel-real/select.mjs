// Which sentences of the episode the reel narrates, and what is on screen under each.
//
// Every line is a whole sentence of the script, word for word, cut from the audited voice. A
// sentence is a candidate only when the material shows what it says: the document line that
// says the same thing (found by its words on the page), the released footage it describes, the
// released recording it quotes, or the place it names. The hook is the strangest open question
// the episode asks; a model picks it and the order, and everything it returns is checked
// against the script before it is used. Without a model a plain score does the same job.
import { tokens } from "../audio-compare.mjs";

const STOP = new Set(("a an the of to in on at by for from with as it its is was are were be been being that this these those they there their he she his her him them and or but so if then than not no " +
  "had has have do did does would could should will can may might just also into out up down over about after before when where while who whom which what why how all any some one his hers our we you your i me my " +
  "said says told tell asked later then now still even only very more most other such s").split(" "));

const ABBREV = /\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|Lt|Sgt|Det|Capt|Gov|Sen|Rep|Gen|Col|Mt|No|vs|U\.S|a\.m|p\.m|Inc|Co|Corp|Ft|Ave|Rd|Blvd|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.$/i;

// Sentences of one paragraph, exactly as written.
export function sentences(par) {
  const out = [];
  const parts = String(par).split(/(?<=[.!?][”"’)]?)\s+(?=[“"‘(]?[A-Z0-9])/);
  let cur = "";
  for (const p of parts) {
    cur = cur ? `${cur} ${p}` : p;
    if (ABBREV.test(cur.split(/\s+/).pop()) || /\b[A-Z]\.$/.test(cur)) continue;
    out.push(cur); cur = "";
  }
  if (cur) out.push(cur);
  return out;
}

// inQuote: the sentence starts inside someone's quotation ("She would take videos of us doing
// things. So I think that's something ..." in Petito: the second sentence is Tara Petito's words,
// though it carries no quotation mark of its own).
export function scriptSentences(script) {
  const all = [];
  script.forEach((par, p) => {
    let open = false;
    sentences(par).forEach((text, s) => {
      const inQuote = open || /^["“]/.test(text.trim());
      for (const ch of text) { if (ch === "“") open = true; else if (ch === "”") open = false; else if (ch === '"') open = !open; }
      all.push({ n: all.length, p, s, text, words: text.split(/\s+/).length, inQuote });
    });
  });
  return all;
}

// Where the accused stands. A reel that names a suspect carries the episode's own line on it.
export const STATUS = /\bpresum\w* innocent|\bpleaded (not )?guilty|\bpled (not )?guilty|\bguilty plea|\bconvicted\b|\bacquitted|\bfound (not )?guilty|\bsentenced\b|\bawaiting trial|\bhas not (yet )?been (tried|convicted|charged)|\bnever (been )?charged|\bappeal\w*|\bmaintain\w* (his|her) innocence|\bdenie[sd]\b|\bexonerat\w*|\bvacated\b|\bverdict\b/i;
export const isQuestion = (t) => /\?[”"’]?$/.test(t.trim());

const lev = (a, b) => {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
const near = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a[0] === b[0] && lev(a, b) <= (a.length >= 8 ? 2 : 1));

// Content words of a sentence, and which of them identify it (names, numbers, long words).
export function contentOf(text) {
  const raw = String(text).split(/\s+/);
  const caps = new Set();
  raw.forEach((w, i) => { if (i > 0 && /^[“"‘(]?[A-Z][a-z]/.test(w)) tokens(w).forEach((t) => caps.add(t)); });
  const toks = [...new Set(tokens(text).filter((t) => !STOP.has(t) && (t.length >= 3 || /\d/.test(t))))];
  const distinctive = new Set(toks.filter((t) => /\d/.test(t) || caps.has(t) || t.length >= 8));
  return { toks, distinctive };
}

// Index a document page once: tokens in reading order with the word each came from.
export function indexPage(words) {
  const seq = [];
  words.forEach((w, wi) => tokens(w[4]).forEach((t) => seq.push({ t, wi })));
  const byTok = new Map();
  seq.forEach((x, i) => { if (!byTok.has(x.t)) byTok.set(x.t, []); byTok.get(x.t).push(i); });
  return { seq, byTok, vocab: [...byTok.keys()] };
}

// The place on a page that says what the sentence says: the densest run of its content words.
// { score, matched, distinctive, from, to } with from/to as word indices, or null.
export function matchOnPage(sentence, page) {
  const { toks, distinctive } = contentOf(sentence);
  if (toks.length < 3) return null;
  const hits = [];
  toks.forEach((t, k) => {
    const vs = page.byTok.has(t) ? [t] : [];
    if (t.length >= 5) for (const v of page.vocab) if (v !== t && near(t, v)) vs.push(v);
    for (const v of vs) for (const i of page.byTok.get(v)) hits.push({ i, k });
  });
  if (!hits.length) return null;
  hits.sort((a, b) => a.i - b.i);
  const L = Math.max(12, Math.round(tokens(sentence).length * 1.4));
  let best = null;
  for (let a = 0, b = 0; a < hits.length; a++) {
    while (b < hits.length && hits[b].i - hits[a].i <= L) b++;
    const ks = new Set(hits.slice(a, b).map((h) => h.k));
    const d = [...ks].filter((k) => distinctive.has(toks[k])).length;
    const score = ks.size / toks.length;
    if (!best || ks.size > best.n || (ks.size === best.n && d > best.d)) best = { n: ks.size, d, score, a, b };
  }
  if (!best || best.n < 3 || best.score < 0.55 || best.d < Math.min(2, distinctive.size)) return null;
  const run = hits.slice(best.a, best.b);
  let from = page.seq[run[0].i].wi, to = page.seq[run[run.length - 1].i].wi;
  if (to - from > 45) to = from + 45;
  return { score: +best.score.toFixed(2), matched: best.n, distinctive: best.d, from, to };
}

// Words that say a sentence is about the footage itself.
const SEES = /\b(video|videos|footage|camera|cameras|recorded|recording|surveillance|dash ?cam|body ?cam|bodycam|filmed|captured|clip|snapchat|ring doorbell|doorbell)\b/i;
const HEARS = /\b(audio|recording|recorded|voice|hear|heard|911|call|calls|said|says|told|tape)\b/i;

export function matchFootage(sentence, item) {
  const label = `${item.linkText || ""} ${item.pageTitle || ""} ${item.file || ""}`;
  const lt = new Set(contentOf(label).toks);
  const { toks, distinctive } = contentOf(sentence);
  const shared = toks.filter((t) => lt.has(t));
  const sharedD = shared.filter((t) => distinctive.has(t));
  if (item.kind === "video") {
    if (!SEES.test(sentence)) return null;
    return { score: +(0.6 + 0.1 * shared.length + 0.15 * sharedD.length).toFixed(2), shared };
  }
  // A released recording is played only where the script quotes what is heard on it.
  if (item.kind === "audio" && item.heard) {
    const quoted = [...String(sentence).matchAll(/[“"]([^”"]{2,160})[”"]/g)].map((m) => m[1]);
    if (!quoted.length || !HEARS.test(sentence)) return null;
    const heard = tokens(item.heard.map((w) => w.w).join(" "));
    for (const q of quoted) {
      const qt = tokens(q);
      const got = qt.filter((t) => heard.includes(t)).length;
      if (qt.length >= 2 && got / qt.length >= 0.6) return { score: 1, quote: q };
    }
  }
  return null;
}

/**
 * candidates(ep, material, places) -> sentences with what each one matches:
 *   { n, p, s, text, words, docs:[{doc, page, from, to, score}], footage:[{id, score}], places:[name], status, question }
 */
export function candidates(script, material, places = []) {
  const all = scriptSentences(script);
  const pageIdx = [];
  for (const d of material.documents) for (const [pg, w] of Object.entries(d.wordsByPage || {})) pageIdx.push({ doc: d.id, title: d.title, page: Number(pg), words: w.words, idx: indexPage(w.words) });
  for (const c of all) {
    c.docs = [];
    for (const P of pageIdx) { const m = matchOnPage(c.text, P.idx); if (m) c.docs.push({ doc: P.doc, page: P.page, title: P.title, excerpt: P.words.slice(m.from, m.to + 1).map((w) => w[4]).join(" ").slice(0, 220), ...m }); }
    c.docs.sort((a, b) => b.score - a.score || b.distinctive - a.distinctive);
    c.docs = c.docs.slice(0, 2);
    c.footage = material.footage.map((f) => ({ id: f.id, kind: f.kind, ...matchFootage(c.text, f) })).filter((f) => f.score);
    c.places = places.filter((pl) => pl.names.some((nm) => c.text.includes(nm))).map((pl) => pl.id);
    c.status = STATUS.test(c.text);
    c.question = isQuestion(c.text);
    c.material = c.docs.length + c.footage.length + c.places.length > 0;
  }
  // Where the accused stands is what the episode says last, not a line from the middle of the
  // story: "he was denied bond" was true in 2023 and is not his status after a plea. When the
  // script has status lines, only the last one and those in the dozen sentences before it count
  // ("He hasn't been convicted of anything" was said at his arrest; Kohberger, 2026-12-09).
  const lastStatus = [...all].reverse().find((c) => c.status);
  if (lastStatus) for (const c of all) if (c.status && c.n < lastStatus.n - 12) { c.status = false; c.earlierStatus = true; }
  return all;
}

const strength = (c) => (c.docs[0] ? c.docs[0].score * (1 + 0.25 * c.docs[0].distinctive) : 0) + c.footage.reduce((a, f) => a + f.score * 1.4, 0) + c.places.length * 0.35;

export const WORDS = { min: 85, target: 125, max: 150 };

// The checks every selection passes, whoever made it. Returns a list of problems.
// requireStatus: false for a part of a series that is not the last, which carries the status on its end card.
export function checkSelection(sel, cands, { requireStatus = true } = {}) {
  const bad = [];
  const by = new Map(cands.map((c) => [c.n, c]));
  if (!Array.isArray(sel.lines) || !sel.lines.length) return ["no lines"];
  if (new Set(sel.lines).size !== sel.lines.length) bad.push("a sentence is used twice");
  for (const n of sel.lines) if (!by.has(n)) bad.push(`sentence ${n} is not in the script`);
  if (bad.length) return bad;
  const words = sel.lines.reduce((a, n) => a + by.get(n).words, 0);
  if (words < WORDS.min) bad.push(`${words} words is too short for a 30-second reel`);
  if (words > WORDS.max) bad.push(`${words} words is too long for a 60-second reel`);
  sel.lines.forEach((n, k) => { const c = by.get(n); if (!c.material && !(k === 0 && c.question) && !c.status) bad.push(`sentence ${n} has nothing real to show under it`); });
  const hook = by.get(sel.lines[0]);
  if (hook.words < 6) bad.push("the hook is a fragment; it has to make sense heard first, with nothing before it");
  // "That happened in a rented house..." points back at a sentence the viewer never heard.
  // What is heard first: a hook cut together with the sentence before it opens on that one
  // (The Plea, 2026-12-11: "In the early morning hours..." came with "You've probably heard...").
  else if (openingQuoted(hook)) bad.push("the hook starts inside someone's quotation, heard before anyone says whose words they are");
  else if (ABOUT_THE_STORY.test(opening(hook))) bad.push("the hook talks about the story instead of telling it; open on a concrete fact or an open question");
  else if (POINTS_BACK.test(opening(hook))) bad.push(`the hook starts with "${opening(hook).split(/\s+/)[0]}", which points back at something the viewer never heard; it has to name who or what it is about`);
  if (sel.hookText) {
    const flat = (s) => String(s).replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
    if (!sel.lines.some((n) => flat(by.get(n).text).includes(flat(sel.hookText)))) bad.push("the on-screen hook is not words of the script");
  }
  if (requireStatus && cands.some((c) => c.status) && !sel.lines.some((n) => by.get(n).status)) bad.push("the episode says where the accused stands and the reel does not");
  return bad;
}

// A selection without a model: the hook is the first open question with material near it (or
// the strongest line), then the strongest lines in the episode's order, then the status line.
// A first sentence that leans on one before it: "That happened...", "But then...".
// "You've probably heard the headline version of what happened in Moscow, Idaho." opened The Plea's
// reel on 2026-12-10: true of the episode, and nothing to stop for.
// Scripts use the typographic apostrophe (You’ve), so both are matched.
export const ABOUT_THE_STORY = /^(you(['’]ve| have)?\s+(probably|may have|might have|likely)\b|you (probably|may|might) (know|have heard|remember)\b|(most|many) (people|of you)\b|if you(['’]ve| have)?\b|let['’]s\b|let me\b|we(['’]ll| will| are going to)\b|today\b|in this episode\b|this is the story\b|here['’]s (the|what)\b)/i;
// "So what did that DNA show..." opened Touch DNA of JonBenet on 2026-12-11: "So" carries on from a line the viewer never heard.
export const POINTS_BACK = /^((that|this|these|those|it|they|then|and|but|also|so|there|here|which)\b|(keep|remember|recall) (that|this|those|these)\b)/i;

// A line read cold, as a cover is: not one that opens by pointing back or talking about the story,
// nor on a time that only means something after the line before ("By then a new District Attorney...",
// JonBenet Thirty Years, 2026-12-11).
export const readsCold = (t) => { const x = String(t).replace(/^["“]/, "").trim(); return !POINTS_BACK.test(x) && !ABOUT_THE_STORY.test(x) && !/^(by then|after that|at that point|since then|from then on|later|soon after|until then|by that time)\b/i.test(x); };

// A line that stands on its own when a clip is cut from the middle of a script: it does not speak to
// the listener or the episode ("Now let's go to...", "Line that up with what you already know"),
// does not lean on a line before it ("It never got that far", "Three days later, ...") and does not
// open on a connective. The narrator's phrasings are the Kohberger draft's (2026-12-13). A pronoun
// subject alone is fine ("She told investigators"): the clip names her earlier.
// joined: the line is cut together with the sentence before it, so it opens on that one's words and
// may begin on a connective or a pronoun; it still may not talk to the listener.
const ADDRESSES = new RegExp([
  "\\b(now|so),?\\s+let['\u2019]s\\b", "^let['\u2019]s\\b", "\\blet me\\b", "\\blet['\u2019]s (go|get|look|turn|unpack|talk|start|take|walk|step|move|back)\\b",
  "\\bline (that|this|it|them) up\\b", "^(now,?\\s+)?line (up|the|that|this|it)\\b",
  "\\bwhat you (already )?(know|heard|saw|remember|recall)\\b", "\\byou already\\b", "\\byou(['\u2019]ll|['\u2019]ve|['\u2019]d)\\b", "\\byou (probably|might|may|can (question|see|imagine|hear|picture|tell)|heard|saw|know|remember|recall|do)\\b", "^you\\b", "\\bdo you\\b", "\\bof you\\b",
  "\\bas we (said|saw|discussed|noted|covered|mentioned|heard)\\b", "\\bwe['\u2019](ll|ve|re)\\b", "\\bwe (will|are going to|saw|said|covered|talked|heard|left|met)\\b", "\\bearlier in this\\b",
  "^(and |but |now |so )?(remember|recall)\\b", "\\bremember (that|this|what|how|them|those|these)\\b", "\\bkeep that (detail|in mind|picture|thought)\\b", "\\bbear (that )?in mind\\b", "^hold (on(to)?|that)\\b", "^(now,?\\s+)?think (about|back|of)\\b", "^(so )?picture\\b",
  "\\bstay with me\\b", "\\bhere['\u2019]s the thing\\b", "^here['\u2019]s\\b", "\\bin this episode\\b", "\\bthis is the story\\b", "\\b(most|many) (people|of you)\\b",
  "^i\\b", "\\b(i['\u2019]ll|i['\u2019]m going to|i want to|i['\u2019]d like to)\\b", "^now\\b",
].join("|"), "i");
// "It never got that far.", "Three days later, ...", "That night ...": the line before is needed to read them.
const LEANS_BACK = new RegExp([
  "^(it|they|he|she|nothing|none|neither|both)\\b.{0,60}\\b(that far|that point|that night|that morning|that day|that time|that moment)\\b",
  "\\bnever got that far\\b", "^(\\w+|\\d+) (seconds?|minutes?|hours?|days?|weeks?|months?|years?) (later|earlier|before|after)\\b", "^(the next|the following|that|the same) (night|morning|day|evening|afternoon|week)\\b",
  "^(later|earlier|meanwhile|afterward|afterwards|soon after|by then|at that point|since then|from then on|until then|by that time|after that)\\b",
].join("|"), "i");
// A period named outright, then a full clause with its own subject: "That fall semester, five female
// University of Idaho students were renting a house together off campus." Or a time of day with a date,
// year or named period: "That night in 1999, five students were home." It points at nothing before it.
// A bare "That night, ..." (no date, year or period) and a bare "That ..." or "There ..." still do.
const SEASON = "(?:(?:early|late|mid)[- ])?(?:fall|spring|summer|winter|autumn)(?: (?:semester|term|quarter|season))?";
const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December)(?: \\d{1,2})?(?:,? \\d{4})?";
const NAMED_PERIOD = new RegExp(`^(?:(?:that|this) ${SEASON}|(?:that|this|the same) (?:night|morning|day|evening|afternoon|week|weekend|month) (?:in|of|on) (?:${SEASON}|${MONTH}|\\d{4}s?)),\\s+(.+)$`, "i");
const OWN_SUBJECT = /^(?:(?:the|a|an|two|three|four|five|six|seven|eight|nine|ten|\d[\d,]*)\s+\S|[A-Z][a-z]+\b)/;
const BARE_PRONOUN = /^(he|she|they|him|her|his|their|them|it|its)\b/i;
const namedPeriod = (x) => { const m = NAMED_PERIOD.exec(x); return !!m && OWN_SUBJECT.test(m[1]) && !BARE_PRONOUN.test(m[1]); };
// What is said in someone's voice is not the narrator addressing the listener: the quoted spans go
// before the listener-address patterns are tried ("...heard a male voice say, "It's okay; I'm going to help you.""
// stands alone). A quote opened and never closed runs to the end of the line.
// The narrator speaking as "I" ("When I started on this one, I expected the usual shape.") is about the
// episode, not the case. Highway names ("I-90") are not it.
const FIRST_PERSON = /\b(I|my|My|me)\b(?!-\d)/;
const outsideQuotes = (x) => x.replace(/"[^"]*"|\u201c[^\u201d]*\u201d|\u201c[^\u201d]*$/g, " ").replace(/\s+/g, " ").trim();
export function standsAlone(text, { joined = false } = {}) {
  const x = String(text || "").replace(/^["\u201c]/, "").trim();
  if (!x) return false;
  const narration = outsideQuotes(String(text || "").trim());
  if (ADDRESSES.test(narration) || FIRST_PERSON.test(narration)) return false;
  if (joined) return true;
  return !(ABOUT_THE_STORY.test(x) || (POINTS_BACK.test(x) && !namedPeriod(x)) || (LEANS_BACK.test(x) && !namedPeriod(x)) || /^(still|yet)\b/i.test(x));
}

// A line whose grammatical subject is a bare pronoun ("She told investigators ...", "Her first thought
// was ...", "At 4 a.m., they ..."), so it needs the line that names the person right before it. A
// leading clause that names someone itself ("When Goncalves got home, she ...") carries its own.
export function pronounSubject(text) {
  const x = String(text || "").replace(/^["\u201c]/, "").trim();
  if (BARE_PRONOUN.test(x) && !/^(him|them)\b/i.test(x)) return true;
  const m = /^([^,]{1,80}),\s+(he|she|they|his|her|their|it|its)\b/i.exec(x);
  if (!m) return false;
  const lead = m[1].trim();
  if (/^(when|after|before|while|as|once|because|although|if|since|until|though)\b/i.test(lead) && lead.split(/\s+/).length >= 3) return false;
  return !/\s[A-Z][a-z]/.test(lead);
}

// The first words heard when a sentence opens the reel: its own, or those of the sentence it is
// cut together with (joinPrevText, set where the voice track has no pause to cut between them).
const opening = (c) => String(c.joinPrevText || c.text).trim();
const openingQuoted = (c) => (c.joinPrevText ? !!c.joinPrevInQuote : !!c.inQuote);

// A selection that breaks no rule but length is cut to fit: the weakest lines between the hook and the
// status line go first, never below the minimum (JonBenet Thirty Years, 2026-12-11: the model gave
// 158 and then 176 words, and the reel was held as if the episode had too little material).
export function trimToFit(sel, cands) {
  const by = new Map(cands.map((c) => [c.n, c]));
  if (!Array.isArray(sel.lines) || sel.lines.some((n) => !by.has(n))) return sel;
  const lines = [...sel.lines];
  const total = () => lines.reduce((a, n) => a + by.get(n).words, 0);
  while (total() > WORDS.max) {
    const body = lines.slice(1).filter((n) => !by.get(n).status);
    if (!body.length) break;
    const weakest = body.reduce((w, n) => (strength(by.get(n)) < strength(by.get(w)) ? n : w));
    if (total() - by.get(weakest).words < WORDS.min) break;
    lines.splice(lines.indexOf(weakest), 1);
  }
  return { ...sel, lines };
}

export function heuristicSelection(cands, { requireStatus = true } = {}) {
  const withM = cands.filter((c) => c.material);
  const scored = [...withM].sort((a, b) => strength(b) - strength(a));
  const standsAlone = (c) => c.words >= 6 && !openingQuoted(c) && !POINTS_BACK.test(opening(c)) && !ABOUT_THE_STORY.test(opening(c));
  const hook = cands.find((c) => c.question && standsAlone(c) && c.n < cands.length * 0.25 && withM.some((m) => Math.abs(m.n - c.n) < 30)) || scored.find(standsAlone);
  if (!hook) return null;
  // The shortest status line when none is short (JonBenet Thirty Years: every one was over 28 words).
  const status = !requireStatus ? null : cands.find((c) => c.status && c.words <= 28 && c.material) || cands.find((c) => c.status && c.words <= 28) || [...cands].filter((c) => c.status && c.words <= 45).sort((a, b) => a.words - b.words)[0];
  const reserve = status && status !== hook ? status.words : 0;
  const picked = [hook];
  let words = hook.words;
  for (const c of scored) {
    if (picked.includes(c) || c === status || c.words > 40) continue;
    if (words + c.words + reserve > WORDS.target + 10) continue;
    picked.push(c); words += c.words;
    if (words + reserve >= WORDS.target) break;
  }
  const body = picked.slice(1).sort((a, b) => a.n - b.n);
  const lines = [hook.n, ...body.map((c) => c.n)];
  if (status && !lines.includes(status.n)) lines.push(status.n);
  const hookText = shortHook(hook.text);
  return { lines, hookText, by: "heuristic" };
}

// The on-screen hook: the sentence itself if it is short, else its last whole sentence or clause,
// starting where a sentence or clause starts. Up to 110 characters before falling back to the last
// twelve words: "students were fatally stabbed in their off-campus rental house on King Road." went
// over The Plea's reel on 2026-12-10 when the clause it belongs to was 101 characters.
// A piece that starts after a comma is a clause only if it opens on a lower-case word that does not
// lean on what came before: not "and her family moved to Austin when she was seven.", not "in April
// 1996, and ...", not "Texas, in April ..." (all Miami, 2026-12-11). "four University of Idaho students
// were fatally stabbed ..." is. A piece that starts a sentence always may.
const LEANS = /^(and|but|or|nor|so|then|which|who|whom|whose|that|because|while|when|where|as|if|in|on|at|of|for|from|with|by|after|before|during|since|until|to|into|than)\b/i;

// ...and only one that opens on its subject: an article, a number, a pronoun or the police. "moved over into
// the passenger's seat so he could drive, ..." (Petito, 2026-12-11) is the second half of a sentence.
const SUBJECT = /^(a|an|the|he|she|they|we|i|you|his|her|their|its|my|our|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|police|officers|detectives|investigators|prosecutors|jurors)\b/; // never a digit: after a comma it is the year of a date ("August 10, 2026, four years later.")
// Not a number that ends the sentence before it: "2022. Her sentencing was..." (Miami, 2026-12-11).
export const clauseStart = (x) => /^[a-z0-9]/.test(x) && !LEANS.test(x) && SUBJECT.test(x) && !/^[\d,:]+[.?!]["”’]?(\s|$)/.test(x);

export function shortHook(text) {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= 80) return t;
  const parts = t.split(/(?<=[,;:—.?!])\s+/);
  for (const max of [80, 110, 130]) {
    for (let i = parts.length - 1; i >= 0; i--) { const tail = parts.slice(i).join(" "); if (tail.length <= max && tail.length >= 20 && (i === 0 || /[.?!]["”'’]?$/.test(parts[i - 1]) || clauseStart(tail))) return tail; }
  }
  // Else the opening whole sentence or clause, when the line is several.
  for (const max of [80, 110]) for (let i = parts.length - 2; i >= 0; i--) { const head = parts.slice(0, i + 1).join(" "); if (head.length <= max && head.length >= 20 && /[.?!:;—]$/.test(head)) return head; }
  // Never a run of words cut mid-clause (Watts, 2026-12-11: "home from the airport and dropped her at
  // the house in Frederick."): the whole line, however long, wraps.
  return t;
}

// The model's on-screen hook is kept only if it is words of the hook sentence that start where a
// sentence or clause starts, end on punctuation and close every quote they open; else shortHook.
export function repairHookText(hookText, sentence) {
  const flat = (x) => String(x || "").replace(/\s+/g, " ").trim();
  const h = flat(hookText), s = flat(sentence);
  if (!h || h === s) return h;
  const at = s.indexOf(h);
  const startsClean = at === 0 || (at > 0 && /[.?!]["”'’]?\s$/.test(s.slice(0, at))) || (at > 0 && /[,;:—]\s$/.test(s.slice(0, at)) && clauseStart(h));
  const endsClean = /[.?!,;:]["”']?$/.test(h);
  const quotesClosed = (h.match(/["“”]/g) || []).length % 2 === 0;
  return startsClean && endsClean && quotesClosed ? h : shortHook(s);
}

export async function modelSelection(ep, cands, { chat, loadConfig, say = console.log, requireStatus = true }) {
  const pool = cands.filter((c) => c.material || c.status || (c.question && c.n < cands.length * 0.4));
  if (pool.length < 4) return null;
  const tag = (c) => [c.docs[0] ? `document "${c.docs[0].title}" p${c.docs[0].page} reads: "${c.docs[0].excerpt}"` : "", ...c.footage.map((f) => `${f.kind}: ${f.id}`), ...c.places.map((p) => `place: ${p}`), c.status ? "STATUS" : "", c.question ? "QUESTION" : ""].filter(Boolean).join("; ");
  const system = [
    "You cut a 30 to 55 second vertical reel for a true-crime podcast episode, made only of real public-record material (released footage, court documents, aerial imagery) with narration cut from the episode's own audio.",
    "You choose WHOLE sentences from the numbered list, which is the episode script. You never write or change words.",
    "Rules:",
    "- The first sentence is the hook: the strangest OPEN question the episode raises, the thing that makes someone stop scrolling. It is heard in the first two seconds. A sentence that ends in a question mark is ideal; otherwise a sentence that sets up an unexplained fact.",
    "- Every other sentence must have material listed in brackets (document, video, audio or place), so what is said is what is on screen.",
    "- For a document, the words it reads are shown. Pick the sentence only if that document text says the same thing as the sentence (same fact, same names or numbers), not merely shares a few words. A court's charging papers and sworn statements are the strongest material.",
    "- The hook must make sense heard first, with nothing before it: a full sentence that names who or what it is about, never a fragment like \"That man?\", and never starting with a word that points back (That, This, It, They, But, And), and never one that talks about the story instead of telling it (\"You've probably heard...\", \"Today we...\").",
    "- Order the rest so the story makes sense told in that order. Prefer specific, concrete sentences (names, times, numbers, what a document or video shows) over general ones.",
    "- Presumption of innocence: never pick a sentence that states or implies guilt of someone not convicted, a defence theory as settled fact, or an accusation against anyone never charged. If any sentence is marked STATUS, end with the one that best says where the accused stands now (convicted, pleaded, acquitted, awaiting trial, appeal).",
    `- Total length ${WORDS.min} to ${WORDS.max} words; aim for about ${WORDS.target}. Six to ten sentences.`,
    "- hookText is what is printed large on screen over the first seconds: an exact, word-for-word excerpt of the hook sentence (or the whole sentence), at most 80 characters.",
    'Reply with one JSON object only: {"lines":[hook number, then the others in order],"hookText":"..."}',
  ].join("\n");
  const user = `Episode: ${ep.title}\n\n` + pool.map((c) => `[${c.n}] (${tag(c) || "no material"}) ${c.text}`).join("\n");
  let lastBad = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const cfg = { ...(await loadConfig()), jsonMode: true, timeoutMs: 120000 };
      const { text, provider } = await chat(system, user + (attempt > 1 ? `\n\nYour last answer broke these rules: ${(lastBad || ["unknown"]).join("; ")}. Follow every rule exactly.` : ""), cfg);
      const j = JSON.parse(String(text).replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
      const sel = { lines: (j.lines || []).map(Number), hookText: String(j.hookText || ""), by: provider };
      // The model's status line may be missing: add the best one, as the rule requires.
      const by = new Map(cands.map((c) => [c.n, c]));
      if (requireStatus && cands.some((c) => c.status) && !sel.lines.some((n) => by.get(n)?.status)) {
        const st = pool.find((c) => c.status && c.words <= 28 && c.material) || pool.find((c) => c.status && c.words <= 28);
        if (st) sel.lines.push(st.n);
      }
      // On-screen hook text that stops mid-clause or opens a quote it never closes ("Fry said
      // this: \"We cannot say that there is no threat") becomes the sentence's own last whole clause.
      // So does one that starts mid-clause ("students were fatally stabbed ...").
      const h = by.get(sel.lines[0]);
      if (h && sel.hookText) sel.hookText = repairHookText(sel.hookText, h.text);
      let bad = checkSelection(sel, cands, { requireStatus });
      // Too long, or a hook that leans on a line before it (JonBenet Thirty Years opened on "But" twice):
      // drop up to two lines from the front, so the next one opens, and cut the rest to fit.
      if (bad.length && bad.every((b) => / is too long for a 60-second reel$|^the hook /.test(b))) {
        for (let k = 0; k <= 2 && k < sel.lines.length - 3; k++) {
          const from = { ...sel, lines: sel.lines.slice(k) };
          if (k) from.hookText = shortHook(by.get(from.lines[0]).text);
          const cut = trimToFit(from, cands);
          if (!checkSelection(cut, cands, { requireStatus }).length) { say(`  model selection (${provider}) repaired: dropped ${sel.lines.filter((n) => !cut.lines.includes(n)).join(", ")}`); return cut; }
        }
      }
      if (!bad.length) return sel;
      say(`  model selection (${provider}) refused: ${bad.join("; ")}`);
      lastBad = bad;
    } catch (e) { say(`  model selection failed: ${e.message}`); }
  }
  return null;
}
