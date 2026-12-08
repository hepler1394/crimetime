// The quiz's evidence gate. gen-quiz.mjs wrote quizzes from the model's memory of a topic and
// published them unchecked. On 2026-12-08 that put a question on the site asking which
// "landmark 1955 murder trial" Dr. Paul Kirk brought bloodstain analysis into. The Sheppard
// trial ended in 1954; 1955 is the year of Kirk's post-trial affidavit. A check that only asks
// "is 1955 somewhere in the source" passes that question, because the year is there. It is
// attached to a different event.
//
// So a question is checked twice against the source it was written about (research notes, the
// post, the episode transcript):
//   1. every name and number in the question, its correct answer and its explanation must be
//      in the source (the blog check's matching), and
//   2. every year must sit in a source sentence that also carries the kind of event the
//      question ties the year to: a trial, an affidavit, a conviction, a mailing.
//
// What it cannot see: a claim with no year in it whose names and numbers are all in the source
// but whose relationship between them is wrong. Same limit as blog-check.mjs. A sentence-level
// tie is strict on purpose; a source that splits the year and the event across two sentences
// holds the question, and a held question costs nothing.
import { postTokens } from "./blog-check.mjs";
import { makeFinder, norm } from "./community/update-gate.mjs";

// Kinds of event a year can be tied to. One entry per kind, matched on normalised text.
export const EVENT_KINDS = [
  ["retrial", /\bretri(?:al|als|ed)\b/],
  ["trial", /\b(?:trial|trials|tried)\b/],
  ["affidavit", /\baffidavits?\b/],
  ["conviction", /\bconvict(?:ed|ion|ions)?\b/],
  ["acquittal", /\bacquitt(?:ed|al)\b/],
  ["arrest", /\barrest(?:ed|s)?\b/],
  ["charge", /\b(?:charged|indicted|indictment)\b/],
  ["sentence", /\bsentenc(?:ed|e|ing)\b/],
  ["execution", /\bexecut(?:ed|ion)\b/],
  ["death", /\b(?:died|dies)\b/],
  ["birth", /\bborn\b/],
  ["killing", /\b(?:murdered|killed|slain|stabbed|strangled|shot|murders?|killings?|shootings?|stabbings?|attack(?:ed|s)?)\b/],
  ["disappearance", /\b(?:disappear(?:ed|ance)|vanished|went missing)\b/],
  ["appeal", /\bappeal(?:ed|s)?\b/],
  ["ruling", /\b(?:ruled|ruling|overturned|vacated|reversed|upheld)\b/],
  ["confession", /\bconfess(?:ed|ion)\b/],
  ["plea", /\b(?:plea|pleaded|pled)\b/],
  ["mailing", /\b(?:mailed|mailings?|postmarked|letters?|ciphers?|cryptograms?|sent)\b/],
  ["release", /\b(?:released|paroled|parole)\b/],
  ["escape", /\bescap(?:ed|e)\b/],
  ["identification", /\bidentif(?:ied|ication)\b/],
  ["testimony", /\b(?:testified|testimony)\b/],
  ["solution", /\b(?:solved|deciphered|decoded|cracked)\b/],
];

// "post-trial" and "pretrial" name what is NOT the trial, so they never count as the trial kind.
// "murder trial" is a trial, not a second event: the modifier is dropped.
const prep = (s) => norm(s).replace(/\b(?:post|pre)[- ]?trial\b/g, " ").replace(/\b(?:murder|homicide) (?=trial|retrial|conviction|charge|case)/g, "");
const YEAR = /(?<![\w.,$])(1[5-9]\d\d|20\d\d)(?![\w])/g;
// A full stop after a title or an initial does not end a sentence ("Dr. Paul Kirk", "Craig P.
// Bauer", "Sheppard v. Maxwell"). Without this the year and its event land in different halves.
const ABBREV = /(?:\b(?:Dr|Mr|Mrs|Ms|Jr|Sr|St|Lt|Sgt|Det|Capt|Gov|Sen|Rep|Prof|Inc|No|vs|v)|\b[A-Z])\.$/;
const sentences = (s) => {
  const out = [];
  for (const line of String(s || "").split(/\n+/)) {
    let cur = "";
    for (const piece of line.split(/(?<=[.!?]["”’)]?)\s+/)) {
      cur = cur ? `${cur} ${piece}` : piece;
      if (!ABBREV.test(piece)) { out.push(cur.trim()); cur = ""; }
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out.filter(Boolean);
};
const STOP = new Set("that this with from which what when where were was have been their there they them than then into about after before between during would could should also only most more some such very case year years first last over under while whose known been being each other".split(" "));
const contentWords = (s) => new Set(prep(s).replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w) && !/^\d+$/.test(w)));

// For one claim sentence: each year and the event kinds the sentence ties to it. A kind in the
// same clause as a year belongs to that year; a kind in a clause with no year belongs to the
// years of the nearest clause that has one ("In 1955, Kirk filed an affidavit").
export function yearClaims(sentence) {
  const clauses = [];
  let at = 0;
  for (const part of String(sentence).split(/[,;:]| - | – | — /)) {
    const text = prep(part);
    clauses.push({ at, years: [...text.matchAll(YEAR)].map((m) => m[1]), kinds: EVENT_KINDS.filter(([, re]) => re.test(text)).map(([k]) => k) });
    at += 1;
  }
  const withYears = clauses.filter((c) => c.years.length);
  if (!withYears.length) return [];
  const byYear = new Map();
  const give = (clause, kinds) => { for (const y of clause.years) { if (!byYear.has(y)) byYear.set(y, new Set()); for (const k of kinds) byYear.get(y).add(k); } };
  for (const c of clauses) {
    if (c.years.length) { give(c, c.kinds); continue; }
    if (!c.kinds.length) continue;
    const nearest = withYears.reduce((a, b) => (Math.abs(b.at - c.at) < Math.abs(a.at - c.at) ? b : a));
    give(nearest, c.kinds);
  }
  return [...byYear].map(([year, kinds]) => ({ year, kinds: [...kinds] }));
}

// Index the source once: its sentences, normalised, with the years each one holds.
export function indexSource(source) {
  const rows = sentences(source).map((s) => { const text = prep(s); return { text, years: new Set([...text.matchAll(YEAR)].map((m) => m[1])), words: contentWords(s) }; });
  return { rows: rows.filter((r) => r.years.size), found: makeFinder(source) };
}

// Years in `text` that the source does not tie to the event `text` describes.
export function untiedYears(text, index) {
  const out = [];
  for (const sentence of sentences(text)) {
    const mine = contentWords(sentence);
    for (const { year, kinds } of yearClaims(sentence)) {
      const rows = index.rows.filter((r) => r.years.has(year));
      if (!rows.length) { out.push({ year, missing: true, reason: `${year} is not in the source` }); continue; }
      if (kinds.length) {
        const res = kinds.map((k) => EVENT_KINDS.find(([n]) => n === k)[1]);
        if (!rows.some((r) => res.every((re) => re.test(r.text)))) out.push({ year, reason: `${year} is in the source, but not in a sentence about the ${kinds.join(" and ")} the question ties it to` });
        continue;
      }
      // No recognised kind of event beside the year: ask for a source sentence with the year
      // that shares at least two of the claim's own content words.
      if (!rows.some((r) => [...mine].filter((w) => r.words.has(w)).length >= 2)) out.push({ year, reason: `${year} is in the source, but no sentence with it matches what the question says happened` });
    }
  }
  return out;
}

// One question: { q, options, answer, explain }. Wrong options are not claims and are not checked.
export function checkQuestion(question, index) {
  const reasons = [];
  const right = question.options?.[question.answer] ?? "";
  const claim = { title: "", body: [`${question.q} ${right}.`, question.explain || ""] };
  const missing = new Set();
  for (const block of claim.body) for (const t of postTokens(block)) if (!index.found(t)) missing.add(t);
  if (missing.size) reasons.push(`not in the source: ${[...missing].join(", ")}`);
  const seen = new Set();
  // A year the source lacks altogether is already in `missing`; say it once.
  for (const block of claim.body) for (const u of untiedYears(block, index)) if (!u.missing && !seen.has(u.reason)) { seen.add(u.reason); reasons.push(u.reason); }
  return reasons;
}

// A whole quiz against its source. Held questions come out; a quiz that keeps fewer than
// `min` questions, or has no source to be checked against, is held whole.
export function checkQuiz(quiz, source, { min = 3 } = {}) {
  const questions = quiz.questions || [];
  if (!String(source || "").trim()) return { ok: false, kept: [], held: questions.map((q) => ({ q: q.q, reasons: ["no source to check against"] })), why: "no source to check against" };
  const index = indexSource(source);
  const kept = [], held = [];
  for (const q of questions) {
    const reasons = checkQuestion(q, index);
    if (reasons.length) held.push({ q: q.q, reasons }); else kept.push(q);
  }
  const ok = kept.length >= min;
  return { ok, kept, held, why: ok ? "" : `only ${kept.length} of ${questions.length} questions are supported by the source` };
}
