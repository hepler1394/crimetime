// Shared by episode-audit.mjs and episode-repair.mjs: line a transcript up against the script
// and say which differences are worth a person's ear. See episode-audit.mjs for what each kind
// means and what this cannot hear.
//
// A finding here is a CANDIDATE, not a verdict. Everything below is orthography: it can rule out
// a difference that is only a spelling ("Knight" written "night"), but it cannot tell a clone
// that mispronounced a word from a transcriber that guessed one. episode-audit.mjs settles that
// by listening to the spot again, which is why each finding carries the seconds it covers.

import { sameSound, isElision } from "./audio-phonetics.mjs";
import { pronounceAliases } from "./pronounce.mjs";

const NUMS = { zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70", eighty: "80", ninety: "90", hundred: "100", thousand: "1000" };
// Accents fold to their base letter BEFORE the strip below, which turns anything
// outside [a-z0-9] into a space. Without that, "JonBenét's" came apart into
// "jonben" and "ts", and the audit then reported the script saying "jonben ts"
// against a transcriber's perfectly good "jonbenese" - a name the show says in
// every other sentence, flagged on every episode about her.
// Name suffixes the transcriber writes the way a newspaper would. The script spells them as
// they are said, so "Randolph Murdaugh the Third" came back as "Randolph Murdaugh III" and
// held the Murdaugh episode on four findings the clone said perfectly. "iv" is left out on
// purpose: in this show it is far more often an IV line than a fourth.
const SUFFIX = { ii: ["the", "second"], iii: ["the", "third"], jr: ["junior"], sr: ["senior"] };
// Titles a transcriber abbreviates whatever was said: the clone reads "Doctor Tony Ruark" and
// faster-whisper writes "Dr. Tony Ruark", which is the same word, not a mispronunciation.
const ABBR = { dr: "doctor", mr: "mister", lt: "lieutenant", sgt: "sergeant", capt: "captain", det: "detective", gov: "governor", sen: "senator", supt: "superintendent" };
// "$3 million" is how a transcriber writes "three million dollars": the dollar sign is the word.
// Without this the "$" was thrown away with the punctuation and "dollars" read as dropped, which
// held the Petito rewrite on 2026-12-02 ("three million dollars to Nichole" heard "$3 million to Nicole").
const MAGNITUDE = /^(thousand|million|billion|trillion)$/;
const dollars = (s) => s.replace(/\$\s?(\d[\d,.]*)(\s+(?:thousand|million|billion|trillion)\b)?/gi, "$1$2 dollars");
// A decimal stays one word, "6.5" as "6d5", so its point survives the punctuation going: without
// it "6.5 miles" heard as "65 miles", or "$1.82" as "$182", read as the same digits (2026-12-16).
// The transcriber's split "1 .6" is the same word. A number written with only a leading point
// (".22-caliber") is left alone; it is said "twenty-two".
export const tokens = (s) => dollars(String(s)).toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[’']/g, "").replace(/(\d),(\d)/g, "$1$2").replace(/(\d) ?\.(\d)/g, "$1d$2").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean).flatMap((w) => SUFFIX[w] || [w]).map((w) => ABBR[w] || w).map((w) => NUMS[w] || w.replace(/(\d+)(st|nd|rd|th)$/, "$1"));

// A number however it is written. tokens() already turns "twenty" into "20", but not the forms
// it has no digit for - "twenties", "forties", "fifteenth" - and those have to count as numbers
// too, or "women in their twenties" against "women in their 20s" reads as a mispronunciation.
const NUMBERISH = /\d|^(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(thir|four|fif|six|seven|eigh|nine)teen|(twen|thir|for|fif|six|seven|eigh|nine)t(y|ies|ieth)|hundred|thousand|million|billion|am|pm|oclock|first|second|third|(four|fif|six|seven|eigh|nin|ten|eleven|twelf)th)s?$/;

// "he'd" is the token "hed"; a transcriber often hears the pronoun alone before a consonant.
const CONTRACTED = { hed: "he", shed: "she", theyd: "they", youd: "you", wed: "we", id: "i" };
const SMALL = new Set("a an the of to in on at by for from with as it its is was are were be that this these those they there their he she his her him them and or but so if then than not no".split(" "));

// What the numbers in a run of tokens come to, in order: "1 1000 6 100" and "1600" are both
// [1600], "20 4" is [24], "8 30" is [8, 30], "507 dollars 000" ("$507" and ",000", which is how a
// transcriber splits "$507,000") is [507000]. tokens() has already turned the number words into
// digits; this puts the pieces back together the way they were said. Added 2026-12-15: the rule
// below forgave any difference that was only numbers, so a clone that said "four hundred" for
// "$4,000", or the wrong age, would have gone out as spelling.
const TENS_PLURAL = { twenties: 20, thirties: 30, forties: 40, fifties: 50, sixties: 60, seventies: 70, eighties: 80, nineties: 90 };
const ORDINAL = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12,
  thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30,
  fortieth: 40, fiftieth: 50, sixtieth: 60, seventieth: 70, eightieth: 80, ninetieth: 90, hundredth: 100, thousandth: 1000 };
const BIG = { million: 1e6, billion: 1e9, trillion: 1e12, thousands: 1e3, hundreds: 100 };
const QUIET = new Set(["dollar", "dollars", "percent"]);   // said with a number, never part of its value
const numberish = (w) => /^\d+(d\d+)?(am|pm|s)?$/.test(w) || w === "point" || BIG[w] != null || ORDINAL[w] != null || TENS_PLURAL[w] != null || QUIET.has(w);
function numberValues(ws) {
  const out = []; let total = 0, cur = null, dec = null;
  const flush = () => { if (dec !== null && !total) out.push(dec); else if (cur !== null || total) out.push(total + (cur ?? 0)); total = 0; cur = null; dec = null; };
  for (let k = 0; k < ws.length; k++) {
    const w0 = ws[k];
    if (w0 === "00" || QUIET.has(w0)) continue;                   // "4:00" is "four"; "$4" is "4 dollars"
    if (w0 === "and" && (cur !== null || total)) continue;        // "a hundred and twenty"
    // A decimal, written ("6d5", from "6.5") or said ("6 point 5"): kept as its text, "6.5".
    const dm = /^(\d+)d(\d+)(s|am|pm)?$/.exec(w0);
    // After "point" the digits are one number ("point 286") or said one at a time ("point 3 2").
    let said = null;
    // With nothing before it, "point two eight six" is a number with only a leading point:
    // Murdaugh's ".286", voiced in words since 2026-12-16.
    if (w0 === "point" && (cur !== null || !total) && dec === null && /^\d+$/.test(ws[k + 1] || "")) {
      if (cur === null) cur = 0;
      said = ws[++k];
      while (/^\d$/.test(said.slice(-1)) && said.length < 6 && /^\d$/.test(ws[k + 1] || "") && /^\d$/.test(ws[k])) said += ws[++k];
    }
    if (dm || said !== null) {
      const text = dm ? `${dm[1]}.${dm[2]}` : `${total + cur}.${said}`;
      if (dm) flush(); else { total = 0; }
      cur = Number(text); dec = text;
      continue;
    }
    if (BIG[w0]) { total += Math.round((cur ?? 1) * BIG[w0]); cur = null; dec = null; continue; }   // "5.32 million"
    if (dec !== null) flush();
    const w = TENS_PLURAL[w0] != null ? String(TENS_PLURAL[w0]) : ORDINAL[w0] != null ? String(ORDINAL[w0]) : w0.replace(/^(\d+)(s|am|pm)$/, "$1");
    if (!/^\d+$/.test(w)) { flush(); continue; }
    const n = Number(w);
    if (w === "1000" && cur !== null && cur < 1000) { total += cur * 1000; cur = null; continue; }
    if (w === "100" && cur !== null && cur < 100) { cur *= 100; continue; }
    // A comma group: "4 000", "3 075", "5 321 770" are the transcriber's "4,000", "3,075", "5,321,770".
    if (/^\d{3}$/.test(w) && cur !== null) { cur = cur * 1000 + n; continue; }
    if (cur !== null) {
      if (cur % 10 === 0 && cur % 100 >= 20 && n < 10) { cur += n; continue; }        // "20 4", "170 5"
      if (cur >= 100 && cur % 100 === 0 && n < 100) { cur += n; continue; }            // "600 20"
      flush();
    } else if (total && n < 1000) { cur = n; continue; }                                // "4000 500"
    cur = n;
  }
  flush();
  return out;
}
// Two runs of numbers are the same when their values are, or when they are the same digits
// written apart or together ("8 30" and "830", "20 24" and "2024"), a minute under ten padded
// or not ("10 6" and "1006").
// A decimal ("6.5", kept as text) matches itself and its two halves apart ("6 5": how a
// transcriber sometimes writes "2:13 p.m.", as "2 .13pm"), never glued together ("65").
function sameNumbers(a, b) {
  const forms = (v) => {
    if (v.some((x) => typeof x === "string")) {
      let acc = [[]];
      // "2 .07pm" is how a transcriber writes "two oh seven p.m.": "2 07" and "2 7" are it too.
      // "0.286" is also the ".286" a transcriber writes without its point, as "286".
      const alts = (x) => { const [i, f] = x.split("."); return [x, `${i} ${f}`, `${i} ${Number(f)}`, ...(i === "0" ? [f] : [])]; };
      for (const x of v) acc = acc.flatMap((p) => (typeof x === "string" ? alts(x) : [String(x)]).map((f) => [...p, f]));
      return new Set(acc.map((p) => p.join(" ")));
    }
    return new Set([v.join(" "), v.join(""), v.map((x, k) => (k && x < 10 ? "0" + x : String(x))).join("")]);
  };
  const fa = forms(a); for (const x of forms(b)) if (fa.has(x)) return true;
  return false;
}

// Consonant skeleton: what is left when spelling guesses are taken out. "laundrie" and
// "laundry" match, "capital" and "capra" do not.
// Soft c is an s ("Cervi"/"Servi"), and s and z are one sound to a transcriber ("Coonts"/"Koontz").
const skel = (w) => w.replace(/x/g, "ks").replace(/c(?=[eiy])/g, "s").replace(/z/g, "s").replace(/[cq]/g, "k").replace(/ph/g, "f").replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1");
// skel works on letters, so a silent k or gh defeats it; soundKeys works on sounds. Both are
// kept: skel is the cheap first answer and the one the older cases were tuned against.
const same = (a, b) => skel(a) === skel(b) || sameSound(a, b);

// The same words heard twice in a row where the script has them once: the clone reading a
// passage twice. Found on the transcript itself rather than through the alignment below, because
// the aligner hides it - on 2026-12-13, with one sentence of the Knox episode spliced in twice, a
// possessive heard without its s ("Meredith" for "Meredith's") sent the alignment through the
// copy and the repeat came out as a MISHEARD, which a second listen then cleared. Words are
// compared by sound, so a name spelled two ways in two readings is still one name. Two small
// words ("the the") are the model's business, as they always were, and so is a run of nothing
// but numbers: a transcriber splits "$4,000" into "4 000" and "a thousand dollars" into
// "1000 1000", which is how the only three hits on every published transcript came about.
const REPEAT_MAX = 40;
function doubledRuns(A, B) {
  const like = (x, y) => x === y || (x.length > 3 && y.length > 3 && same(x, y));
  const twiceIn = (L, k, n) => { for (let m = 0; m < n; m++) if (!like(L[k + m].w, L[k + n + m].w)) return false; return true; };
  // The script says it twice too ("very, very"): then so should the voice.
  const scriptDoubles = (run) => { const n = run.length;
    for (let i = 0; i + 2 * n <= A.length; i++) { let ok = true; for (let m = 0; m < n && ok; m++) ok = like(A[i + m].w, run[m]) && like(A[i + n + m].w, run[m]); if (ok) return true; }
    return false; };
  const out = [];
  for (let k = 0; k < B.length; k++) {
    for (let n = Math.min(REPEAT_MAX, Math.floor((B.length - k) / 2)); n >= 2; n--) {
      if (!twiceIn(B, k, n)) continue;
      const run = B.slice(k, k + n).map((x) => x.w);
      if (run.every((w) => SMALL.has(w) || NUMBERISH.test(w)) || scriptDoubles(run)) continue;
      out.push({ k, n }); k += 2 * n - 1; break;
    }
  }
  return out;
}

// paras: the script's paragraphs. heardWords: [{ w, s, p }] (word, start second, confidence).
// Returns findings as { kind, at (seconds into the voice track), pi (paragraph index), text }.
export function compareWords(paras, heardWords, audioOk = []) {
  const A = []; paras.forEach((t, pi) => tokens(t).forEach((w) => A.push({ w, pi })));
  // The transcriber's words arrive one at a time, so "$3" and "million" are two entries: the
  // "dollars" a "$" stands for is owed until the magnitude word after it, if there is one.
  const B = []; let owed = null, prevRaw = "";
  heardWords.forEach((h) => {
    const at = { s: h.s, e: h.e ?? h.s, p: h.p };
    const raw = String(h.w).trim();
    // A decimal the transcriber wrote as two words, "$3" ".9" or "70" ".7": one number again.
    const frac = /^\.(\d+)(.*)$/.exec(raw), last = B[B.length - 1];
    const lastNum = owed ? B[B.length - 1] : last;
    if (frac && /\d$/.test(prevRaw) && lastNum && /^\d+$/.test(lastNum.w)) {
      lastNum.w = `${lastNum.w}d${frac[1]}`;
      prevRaw = raw;
      const rest = tokens(frac[2]);
      if (!rest.length) return;
      if (owed && !(rest.length === 1 && MAGNITUDE.test(rest[0]))) { B.push(owed); owed = null; }
      rest.forEach((w) => B.push({ w, ...at }));
      if (owed) { B.push({ w: "dollars", implied: true, ...at }); owed = null; }
      return;
    }
    prevRaw = raw;
    const ts = tokens(raw.replace(/^\$/, ""));
    if (owed && !(ts.length === 1 && MAGNITUDE.test(ts[0]))) { B.push(owed); owed = null; }
    ts.forEach((w) => B.push({ w, ...at }));
    if (owed) { B.push({ w: "dollars", implied: true, ...at }); owed = null; }
    if (/^\$\s?\d/.test(raw)) owed = { w: "dollars", implied: true, ...at };
  });
  if (owed) B.push(owed);

  // Greedy alignment with three-word anchors: both sides are the same text almost everywhere,
  // so a full edit-distance table over 4,000 x 4,000 words buys nothing.
  // Every word that matched outright, with the second it was heard. Two paragraphs' worth of
  // these is what tells audio-paragraphs.mjs where one paragraph stops being spoken and the next
  // starts, which a level detector cannot know.
  const paraTimes = paras.map(() => null);
  const mark = (pi, s, e) => { const p = paraTimes[pi] || (paraTimes[pi] = { first: s, last: e }); if (s < p.first) p.first = s; if (e > p.last) p.last = e; };

  const diffs = [], bPi = new Array(B.length).fill(null); let i = 0, j = 0;
  // The paragraphs a run of script words belongs to, first and last: a run the voice left out
  // can start at the end of one paragraph and run into the next.
  const spanOf = (a, b) => b > a ? [A[a].pi, A[b - 1].pi] : null;
  while (i < A.length && j < B.length) {
    if (A[i].w === B[j].w) { mark(A[i].pi, B[j].s, B[j].e || B[j].s); bPi[j] = A[i].pi; i++; j++; continue; }
    // Resync on the nearest run of k matching words. Three is safe in running text; near the
    // end of a paragraph there is no room for three, so fall back to two, then one. Without
    // that, a harmless "the the" five words before the end read as a mispronounced last line.
    let best = null;
    for (const k of [3, 2, 1]) {
      const reach = k === 3 ? 40 : 8;
      for (let d = 1; d <= reach && !best; d++) for (let a = 0; a <= d; a++) { const b = d - a;
        if (i + a + k > A.length || j + b + k > B.length) continue;
        let same = true; for (let n = 0; n < k; n++) if (A[i + a + n].w !== B[j + b + n].w) { same = false; break; }
        if (same) { best = [a, b]; break; } }
      if (best) break;
      if (A.length - i > 6 && B.length - j > 6) break;                       // mid-text: do not resync on one word
    }
    if (!best) best = (A.length - i <= 6 || B.length - j <= 6) ? [A.length - i, B.length - j] : [1, 1];
    const around = [];
    for (let k = 1; k <= 4 && i - k >= 0 && j - k >= 0 && A[i - k].w === B[j - k].w && numberish(A[i - k].w); k++) around.unshift(A[i - k].w);
    const after = [];
    for (let k = 0; k < 4 && A[i + best[0] + k] && B[j + best[1] + k] && A[i + best[0] + k].w === B[j + best[1] + k].w && numberish(A[i + best[0] + k].w); k++) after.push(A[i + best[0] + k].w);
    // A transcriber's ",000" can land just past the matched "dollars": it belongs to the number.
    const heardMore = [];
    for (let k = j + best[1] + after.length; B[k] && /^\d{3}$/.test(B[k].w) && heardMore.length < 2; k++) heardMore.push(B[k].w);
    diffs.push({ numsBefore: around, numsAfter: after, heardMore, pi: A[Math.min(i, A.length - 1)].pi, pis: spanOf(i, i + best[0]), at: B[Math.min(j, B.length - 1)].s, script: A.slice(i, i + best[0]).map((x) => x.w), heard: B.slice(j, j + best[1]), next: B[j + best[1]]?.w || "", nextScript: A[i + best[0]]?.w || "" });
    i += best[0]; j += best[1];
  }
  if (i < A.length) diffs.push({ pi: A[i].pi, pis: spanOf(i, A.length), at: B.length ? B[B.length - 1].s : 0, script: A.slice(i).map((x) => x.w), heard: [], next: "", nextScript: "" });
  if (j < B.length) diffs.push({ pi: A.length ? A[A.length - 1].pi : 0, at: B[j].s, script: [], heard: B.slice(j), next: "", nextScript: "" });

  const okNames = new Set(audioOk.flatMap((n) => tokens(n)));
  // A respelled name (automation/pronunciations.json) is right when it is heard as the
  // respelling or as the real name, and wrong otherwise: "rocklinn" heard as "rocklin" is the
  // clone saying it right, heard as "rockland" is the clone saying it wrong.
  const alias = new Map();
  for (const [say, real, ...heardAs] of pronounceAliases()) {
    const st = tokens(say), rt = tokens(real);
    // A respelling that only adds an accent ("JonBenet" -> "JonBenét") is the same token as the
    // real name, so it is not an alias at all. Registered as one, it sent every "JonBenet" down
    // the strict branch below, where the transcriber's "John Benet" - two words for a name said
    // correctly - can never pass and audioOk is not consulted. That held The Touch DNA of
    // JonBenet for two weeks on a name the clone was saying right.
    // After the real name come the spellings a transcriber writes for the name said right
    // (pronunciations.json "heard"): "Carlton" for Colleton said CALL-tun. The real name stays
    // first; the MISHEARD text below reads it from there.
    if (st.length === 1 && rt.length === 1 && st[0] !== rt[0]) alias.set(st[0], [...(alias.get(st[0]) || []), rt[0], ...heardAs.flatMap((h) => tokens(h))]);
  }
  // Stricter than same(): the respelling exists because the real spelling reads as the wrong
  // sound ("Murdaugh" sounds like "murdaw" by the rules, which is the mistake), and sameSound
  // calls "rocklinn" and "rockland" one word. So the real name counts only as the exact word a
  // transcriber writes for a famous name, and the respelling only by its consonant skeleton.
  const aliasOk = (w, h) => w === h || skel(w) === skel(h) || alias.get(w).includes(h);
  const pairOk = (w, h) => alias.has(w) ? aliasOk(w, h) : (w === h || same(w, h) || allowed(w) || (SMALL.has(w) && SMALL.has(h)));
  // A name on the allow list covers the possessive and the plural of itself: the script token is
  // "jonbenets" where the list says "JonBenet", and an allow list that misses that is no list.
  const allowed = (w) => okNames.has(w) || [...okNames].some((n) => n.length > 3 && sameSound(w, n));
  // What a second listen needs to find the spot again.
  const ev = (d) => ({ seconds: d.heard.length ? [+d.heard[0].s.toFixed(2), +(d.heard[d.heard.length - 1].e || d.heard[d.heard.length - 1].s).toFixed(2)] : [+d.at.toFixed(2), +(d.at + 0.4).toFixed(2)],
    confidence: d.heard.length ? +Math.min(...d.heard.map((x) => x.p)).toFixed(2) : null,
    said: d.script.join(" "), heard: d.heard.map((x) => x.w).join(" ") });
  const findings = [];
  for (const d of diffs) {
    // The "dollars" read into a transcriber's "$" is the transcriber's, not the clone's: where the
    // script has no "dollars" ("he'd lost 5.1 million", heard "$5 .1 million") it is not a word
    // the clone added. Bradley held three good takes on it (2026-12-16).
    if (!d.script.includes("dollars") && d.heard.some((x) => x.implied)) {
      d.heard = d.heard.filter((x) => !x.implied);
      if (!d.script.length && !d.heard.length) continue;
    }
    const sJoin = d.script.join(""), hJoin = d.heard.map((x) => x.w).join("");
    if (sJoin === hJoin) continue;                                             // "van life" / "vanlife"
    if (sJoin === hJoin + d.next || sJoin + d.nextScript === hJoin) continue;  // "bodycam" heard as "body cam", split across the anchor
    // Numbers are written a dozen ways, so a difference that is ONLY about how a number was
    // spelled is not a finding. A run that merely contains one is a different thing: tokens()
    // maps "One" to "1", so "Capital One" read as "Capstone Mutual" used to disappear here
    // without ever being considered - the exact shape of the failure this gate exists for.
    // Judge what is left with the numbers and the small words taken out.
    // Only when something was heard: a run with nothing heard is not a number spelled another
    // way, it is words left out, and before 2026-12-13 any such run with a number in it - "with
    // three other women", "two days after she" - went past this line unreported.
    // Except a number read in the thousands where the script has none: "8:30 p.m." voiced as
    // "eight thousand thirty", which a transcriber writes "8 ,030" or "8,030". Every clock time
    // in every published episode went out that way and this line used to forgive all of them
    // (Cory, 2026-12-15). A three-digit group with a leading zero, or "thousand", is the tell.
    const hw = d.heard.map((x) => x.w);
    // "8,044pm" comes through as "8" and "044pm": the time read in the thousands, with p.m. stuck on.
    const hwT = hw.map((w) => w.replace(/^(\d+)(am|pm)$/, "$1"));
    const sNums = d.script.filter((w) => /^\d+$/.test(w)).map(Number);
    // The glued forms the clone's mistake takes, built from the script's own hour and minute:
    // "8 30" said "eight thousand thirty" is written "8030"; "4 20 5" (four twenty-five) "4025".
    // A transcriber also writes a time said right as "1030", so a glued number counts only when
    // it is this shape, never merely because it has four digits.
    const glued = new Set();
    sNums.forEach((h, k) => {
      const m1 = sNums[k + 1], m2 = sNums[k + 2];
      if (m1 == null || h > 23) return;
      const mins = [m1]; if ([20, 30, 40, 50].includes(m1) && m2 >= 1 && m2 <= 9) mins.push(m1 + m2);
      for (const m of mins) if (m < 60) glued.add(`${h}0${String(m).padStart(2, "0")}`);
    });
    const bigNumber = d.script.some((w) => w === "1000" || w === "thousand" || w === "million" || w === "billion" || w === "trillion" || /^\d{4,}$/.test(w) || /^0\d\d$/.test(w));
    // "eight thousand thirty" written out aligns "eight" and "thirty" and leaves a lone
    // "thousand" with no script word against it; that is the same mistake.
    const loneThousand = !d.script.length && hw.length && hw.every((w) => w === "thousand" || w === "1000");
    const readAsThousands = loneThousand || (d.script.length && d.heard.length && !bigNumber &&
      hwT.some((w) => w === "thousand" || w === "1000" || /^0\d\d$/.test(w) || glued.has(w)));
    // A year is written one way by every transcriber, so two different years are two different
    // things said. Gilgo Beach went out saying "Jessica in 2007" for 2003 and dropping "Melissa in
    // 2009"; the line below forgave it as numbers spelled another way (found 2026-12-13).
    const years = (ws) => ws.filter((w) => /^(1[89]|20)\d\d$/.test(w));
    const sy = years(d.script), hy = years(hw);
    if (!readAsThousands && sy.length && hy.length && sy.join(" ") !== hy.join(" ")) {
      findings.push({ kind: "MISHEARD", at: d.at, pi: d.pi, ...ev(d), text: `script says "${d.script.join(" ")}", it sounds like "${hw.join(" ")}": a different year` });
      continue;
    }
    if (readAsThousands) {
      findings.push({ kind: "MISHEARD", at: d.at, pi: d.pi, ...ev(d), text: `script says "${d.script.join(" ")}", it sounds like "${d.heard.map((x) => x.w).join(" ")}": a time read as a number in the thousands` });
      continue;
    }
    // Any other number: forgiven as spelling only when the values agree.
    const nb = d.numsBefore || [], na = d.numsAfter || [];
    const sv = numberValues([...nb, ...d.script, ...na]), hv = numberValues([...nb, ...hw, ...na, ...(d.heardMore || [])]);
    if (numberValues(d.script).length && numberValues(hw).length && !sameNumbers(sv, hv)) {
      findings.push({ kind: "MISHEARD", at: d.at, pi: d.pi, ...ev(d), text: `script says "${d.script.join(" ")}", it sounds like "${hw.join(" ")}": a different number` });
      continue;
    }
    if ((/\d/.test(sJoin) || /\d/.test(hJoin)) && d.heard.length) {
      // A lone letter is what is left of "a.m." after the punctuation goes; it is not evidence.
      // "point" between two numbers is part of the decimal ("5 point 1" against "5d1"), and a
      // contraction heard without its tail ("hed" as "he") is the same pronoun.
      const core = (ws) => ws.map((w) => CONTRACTED[w] || w).filter((w, n, all) => w.length > 1 && !NUMBERISH.test(w) && !SMALL.has(w) &&
        !(w === "point" && /^\d/.test(all[n - 1] || "") && /^\d/.test(all[n + 1] || "")));
      const sc = core(d.script), hc = core(d.heard.map((x) => x.w));
      if (!sc.length || !hc.length || sc.join(" ") === hc.join(" ")) continue;
      if (sc.length === hc.length && sc.every((w, n) => same(w, hc[n]) || allowed(w))) continue;
    }
    // A plural or a tense the model rounded off: "passenger"/"passengers", "dispersed"/"disperse".
    const [shortW, longW] = sJoin.length <= hJoin.length ? [sJoin, hJoin] : [hJoin, sJoin];
    if (shortW.length >= 4 && longW.startsWith(shortW) && longW.length - shortW.length <= 2) continue;
    // A past tense swallowed by the next word: "planned to spend" is said, and heard, as
    // "plan to spend". Three tries at re-voicing that paragraph all "failed" on it.
    if (shortW.length >= 4 && shortW.endsWith("y") && longW === shortW.slice(0, -1) + "ies") continue;   // "families" heard as "family"
    if (shortW.length >= 4 && /ed$/.test(longW) && longW.replace(/(.)\1ed$/, "$1").replace(/ed$/, "") === shortW.replace(/e$/, "")) continue;
    if (!d.script.length) {
      const weak = d.heard.filter((x) => x.p < 0.2);
      if (weak.length) findings.push({ kind: "ARTIFACT", at: d.at, pi: d.pi, ...ev(d), text: `heard "${d.heard.map((x) => x.w).join(" ")}", which is not in the script (confidence ${Math.min(...weak.map((x) => x.p)).toFixed(2)}): a stutter or a stray sound` });
      continue;
    }
    if (!d.heard.length) { if (d.script.length >= 3) findings.push({ kind: "DROPPED", at: d.at, pi: d.pi, pis: d.pis, ...ev(d), text: `"${d.script.join(" ")}" is in the script and was not heard` }); continue; }
    // A respelled name is judged here and nowhere else: every rule below forgives by sound.
    if (d.script.some((w) => alias.has(w))) {
      const realJoin = d.script.map((w) => alias.has(w) ? alias.get(w)[0] : w).join("");
      if (hJoin === realJoin || (d.script.length === d.heard.length && d.script.every((w, n) => pairOk(w, d.heard[n].w)))) continue;
      // The counts differ when the transcriber joins a neighbour ("long time" as "longtime") or
      // runs a possessive on ("gonsalvezs"). Then judge the whole run by the respelling's own
      // consonant skeleton: as strict on the name as aliasOk is, so "gonzalez" still fails.
      if (d.script.length !== d.heard.length && skel(sJoin) === skel(hJoin)) continue;
      findings.push({ kind: "MISHEARD", at: d.at, pi: d.pi, ...ev(d), text: `script says "${d.script.map((w) => alias.has(w) ? alias.get(w)[0] : w).join(" ")}", it sounds like "${d.heard.map((x) => x.w).join(" ")}"` });
      continue;
    }
    if (same(sJoin, hJoin)) continue;
    // "because" read as "cause" is how the word is said, not a defect in the render.
    if (isElision(d.script, d.heard.map((x) => x.w))) continue;
    if (d.script.every((w) => allowed(w))) continue;
    // A run of names comes back as one difference ("mogen xana kernodle and kaylee" against
    // "mogan zana kernodle and kaley"). When the word counts line up, judge it word by word:
    // every pair has to be the same sound, a name on the allow list, or - the case that held the
    // Miami episode - two small words the model flips between ("account TO police" written
    // "account OF police"), which is already forgiven when it is the whole difference and was
    // only being reported because a name sat next to it.
    if (d.script.length > 1 && d.script.length === d.heard.length &&
        d.script.every((w, n) => w === d.heard[n].w || allowed(w) || same(w, d.heard[n].w) || (SMALL.has(w) && SMALL.has(d.heard[n].w)))) continue;
    if (Math.max(sJoin.length, hJoin.length) < 4) continue;
    if (d.script.length === 1 && d.heard.length === 1 && SMALL.has(sJoin) && SMALL.has(hJoin)) continue;  // from/for, that/it: the model's own coin flips
    findings.push({ kind: "MISHEARD", at: d.at, pi: d.pi, ...ev(d), text: `script says "${d.script.join(" ")}", it sounds like "${d.heard.map((x) => x.w).join(" ")}"` });
  }
  // Every repeat, and nothing the alignment said about the same stretch: the repeat is what
  // happened there, and the MISHEARD or ARTIFACT it caused would only be cleared by a second
  // listen and take the repeat's place in the record.
  const reps = doubledRuns(A, B).map(({ k, n }) => {
    const first = B[k], end1 = B[k + n - 1], second = B[k + n], end2 = B[k + 2 * n - 1];
    let pi = null; for (let q = k + n; q >= 0 && pi == null; q--) pi = bPi[q];
    if (pi == null) for (let q = k + n; q < B.length && pi == null; q++) pi = bPi[q];
    const heard = B.slice(k + n, k + 2 * n).map((x) => x.w).join(" ");
    return { kind: "REPEATED", at: second.s, pi: pi ?? 0,
      seconds: [+second.s.toFixed(2), +(end2.e ?? end2.s).toFixed(2)], original: [+first.s.toFixed(2), +(end1.e ?? end1.s).toFixed(2)],
      after: B.slice(k + 2 * n, k + 2 * n + 4).map((x) => x.w),
      confidence: +Math.min(...B.slice(k + n, k + 2 * n).map((x) => x.p ?? 1)).toFixed(2), said: "", heard,
      text: `"${heard}" was heard twice in a row; the script has it once` };
  });
  const inside = (f, r) => f.seconds && f.seconds[1] >= r.original[0] && f.seconds[0] <= r.seconds[1];
  const kept = findings.filter((f) => !reps.some((r) => inside(f, r)));
  return { findings: [...kept, ...reps].sort((a, b) => a.at - b.at), scriptWords: A.length, heardWordCount: B.length, paraTimes };
}
