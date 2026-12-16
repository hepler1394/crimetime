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
let cache = null;
function table() {
  if (cache) return cache;
  try { cache = JSON.parse(readFileSync(FILE, "utf8")).words || {}; } catch { cache = {}; }
  return cache;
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

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whole words only, any case the script used; a possessive or plural rides along
// ("Murdaugh's" becomes "Murdock's").
export function spoken(text) {
  let out = decimalWords(clockWords(String(text ?? "")));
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
export function pronounceAliases() {
  return Object.entries(table()).map(([w, s]) => [s, w]);
}

// Kept for callers that still spread it into an allow list: names are judged by
// pronounceAliases() in audio-compare.mjs now, so nothing goes on the blanket list.
export function pronounceOk() {
  return [];
}
