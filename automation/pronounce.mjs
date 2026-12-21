// How the voice clone should say the names it gets wrong.
//
// The clone reads spelling, and a case's names are rarely spelled the way the family says
// them: it read "Murdaugh" as "Mur-daw" (the family says MUR-dock) and "Goncalves" as
// "GON-cal-ves" (gon-SAL-vez), and the audit could not hear either, because a transcriber
// writes the famous spelling whatever it hears. Cory caught both by ear on 2026-10-02.
//
// automation/pronunciations.json maps a written word to a spelling the clone says right.
// Only what is sent to the voice changes: the script, the transcript, the site and the
// captions keep the real spelling. episode-voice.mjs and episode-repair.mjs voice
// spoken(text); episode-audit.mjs compares what it hears with spoken(text) and also accepts
// both spellings, so a transcriber that writes the real name is not a finding.

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "pronunciations.json");
let cache = null, heardCache = null;
function table() {
  if (cache) return cache;
  try { cache = JSON.parse(readFileSync(FILE, "utf8")).words || {}; } catch { cache = {}; }
  return cache;
}
// "heard": what a transcriber writes for a respelled name said RIGHT, when that is neither the
// real spelling nor the respelling. Colleton County is said CALL-tun by South Carolinians, and
// large-v3-turbo writes that "Carlton", even primed with "Colleton" and even for counsel at the
// state Supreme Court (2026-12-20). Without the entry a correct take of the name fails its check.
function heardTable() {
  if (heardCache) return heardCache;
  try { heardCache = JSON.parse(readFileSync(FILE, "utf8")).heard || {}; } catch { heardCache = {}; }
  return heardCache;
}

// A clock time goes to the voice in words. Written "8:30 p.m." the clone read the colon as
// nothing and said "eight thousand thirty p.m."; "2:13" came out "two thousand thirteen". Every
// published episode with a time in it was voiced that way, about 170 of them, and the audit let
// every one through because it forgives any difference that is only about how a number is
// written (Cory, 2026-12-15). Only the voice changes; script, transcript and captions keep "8:30".
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty"];
const upTo59 = (n) => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
// A time with seconds ("11:55:42 a.m.", a 911 call log) is said "eleven fifty-five a.m. and
// forty-two seconds". Written out, the clone read it in the thousands on every take, and the
// Kohberger correction was held on that one line three repairs running (2026-12-16).
export function clockWords(text) {
  return String(text ?? "").replace(/(?<![\d:.,$])\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?![:\d])(\s*[ap]\.?\s?m\.?(?![a-z]))?/gi, (all, h, m, s, ampm, at, str) => {
    const H = +h, M = +m;
    const hour = upTo59(H);
    const said = M === 0 ? (ampm ? hour : `${hour} o'clock`) : M < 10 ? `${hour} oh ${ONES[M]}` : `${hour} ${upTo59(M)}`;
    // "a.m." that also ends the sentence gives its full stop to the seconds.
    const ends = ampm && /\.$/.test(ampm) && /^(\s+["'\u201c]?[A-Z]|\s*$)/.test(str.slice(at + all.length));
    const secs = s == null ? "" : ` and ${upTo59(+s)} ${+s === 1 ? "second" : "seconds"}${ends ? "." : ""}`;
    return said + (ampm ? (/^\s/.test(ampm) ? ampm : " " + ampm) : "") + secs;
  });
}

// A decimal goes to the voice in words too, its fraction digit by digit: "5.32 million dollars"
// is "five point three two million dollars". Written, the clone could read it as "five thirty-two
// million", and the Bradley episode went out saying $532 million for $5.32 million (found
// 2026-12-16). Money with cents ("$1.82") and a number with only a leading point (".22-caliber")
// are left as they are.
const TENS_ALL = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const upTo99 = (n) => n < 20 ? ONES[n] : TENS_ALL[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
const upTo999 = (n) => n < 100 ? upTo99(n) : `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? " " + upTo99(n % 100) : ""}`;
export function decimalWords(text) {
  return String(text ?? "").replace(/(?<![\d.,$])(\d{1,3})\.(\d{1,3})(?![\d.])/g, (all, i, f) =>
    `${upTo999(Number(i))} point ${[...f].map((d) => ONES[Number(d)]).join(" ")}`);
}

// A number with only a leading point is said "point two eight six" unless it is a calibre:
// Murdaugh's ".286" blood alcohol content was heard as "28.6" (2026-12-16). ".22-caliber",
// ".300 Blackout" and ".45 ACP" stay as written; "twenty-two caliber" is how they are said.
const CALIBRE = /^\s*-?\s*(caliber|calibre|cal|rifles?|pistols?|revolvers?|handguns?|guns?|shotguns?|rounds?|bullets?|shells?|casings?|cartridges?|ammunition|ammo|magnum|mag|blackout|winchester|remington|acp|special|auto|colt|smith|swift|long|short|rimfire|wmr|spl|semi)\b/i;
export function leadingPointWords(text) {
  return String(text ?? "").replace(/(?<![\p{L}\p{N}.,$])\.(\d{1,4})(?!\d)/gu, (all, f, at, str) =>
    CALIBRE.test(str.slice(at + all.length)) ? all : `point ${[...f].map((d) => ONES[Number(d)]).join(" ")}`);
}

// A number written with comma groups goes to the voice in words: "1,772-acre" is "one thousand
// seven hundred seventy-two-acre". Written, the clone read Murdaugh's "1,772" as "one thousand
// seven, seventy-two", and Bradley's "1,600 names" as "600" (2026-12-16). Money ("$4,000") and a
// grouped number with a decimal part or an ordinal ending ("1,772nd") are left as written.
const grouped = (n) => {
  const parts = [];
  for (const [v, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) if (n >= v) { parts.push(`${upTo999(Math.floor(n / v))} ${name}`); n %= v; }
  if (n) parts.push(upTo999(n));
  return parts.join(" ");
};
export function groupedWords(text) {
  return String(text ?? "").replace(/(?<![\p{L}\p{N}.,$])(\d{1,3}(?:,\d{3})+)(?!\d|,\d|\.\d|[a-z])/gu, (all, n) => {
    const v = Number(n.replace(/,/g, ""));
    return v < 1e12 ? grouped(v) : all;
  });
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whole words only, any case the script used; a possessive or plural rides along
// ("Murdaugh's" becomes "Murdock's").
export function spoken(text) {
  let out = groupedWords(leadingPointWords(decimalWords(clockWords(String(text ?? "")))));
  for (const [word, say] of Object.entries(table())) {
    // Letter boundaries rather than \b, which does not count an accented letter as part of a
    // word ("Rosselló"). The respelling is voiced as written: in capitals it can be read out
    // letter by letter.
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(word)}(?![\\p{L}\\p{N}])`, "giu"), () => say);
  }
  return out;
}

// What a respelling may be heard as: [respelling, real spelling] for every listed name.
// audio-compare.mjs accepts a respelled word only when the transcriber wrote that word or the
// real name, never anything at all. Until 2026-10-06 both spellings went on the audit's blanket
// allow list instead, and a name on that list passes however it is heard: Golden State Killer
// went through clean with the clone still saying "Rockland" for Rocklin, and the audit could
// never have caught a bad "Murdaugh" either - the failure this file was written for.
// A name with a "heard" entry also carries those spellings: [respelling, real, ...heard].
export function pronounceAliases() {
  const heard = heardTable();
  return Object.entries(table()).map(([w, s]) => [s, w, ...(heard[w] || [])]);
}

// Kept for callers that still spread it into an allow list: names are judged by
// pronounceAliases() in audio-compare.mjs now, so nothing goes on the blanket list.
export function pronounceOk() {
  return [];
}
