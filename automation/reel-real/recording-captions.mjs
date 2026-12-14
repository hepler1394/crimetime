// Captions of a real recording. A real person's words are not the script, so a mistake here puts
// words in someone's mouth. Two ways to a caption, and nothing in between:
//
//   the agency released a transcript   its words, timed to the audio by alignment to one ASR pass;
//   otherwise                          the piece is transcribed twice (medium.en and large-v3-turbo,
//                                      the same two models audio-confirm.mjs listens with), and
//                                      only what both heard is shown.
//
// Where the two passes disagree on a name, a number or a negation the piece is not used. Any other
// single word they cannot agree on is printed as [inaudible] rather than guessed at.
//
// The same words are read for what must not go out: a street address and a telephone number are
// swapped for a label on screen and muted in the audio (a 1 kHz tone, -20 dB).
//
// Word times are seconds from the start of the piece, the clock capWords uses in build.mjs.
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tokens } from "../audio-compare.mjs";
import { busyWith } from "./idle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ASR = join(here, "..", "studio", "asr_words.py");
// The model audio-confirm.mjs uses for its second listen.
export const TURBO = join(homedir(), ".cache", "crimetime", "faster-whisper-large-v3-turbo");

const text = (x) => (typeof x === "string" ? x : x.w);
const withText = (x, w) => (typeof x === "string" ? w : { ...x, w });
const key = (x) => tokens(text(x)).join(" ");

/* ------------------------------------------------------------------ agree */

// Words that start a sentence in capitals without being a name.
const PLAIN = new Set(("a an and are as at be but by can did do does for from had has have he her his how i im ive id ill if in is it its " +
  "me my no not of oh ok okay on or our she so that the their them then there they this to was we well were what when where which who why will with yes you your").split(" "));
const NEGATION = /^(not|never|no|none|nobody|nothing|nowhere|neither|nor|cannot)$/;

const isNumber = (w) => /\d/.test(key(w));
const isNegation = (w) => { const s = text(w).toLowerCase().replace(/[^a-z'’]/g, ""); return NEGATION.test(s) || /n['’]t$/.test(s); };
const isName = (w) => /^\W*\p{Lu}/u.test(text(w)) && !PLAIN.has(key(w));
const critical = (w) => (isNumber(w) ? "number" : isNegation(w) ? "negation" : isName(w) ? "name" : "");

// Needleman-Wunsch over the two passes' words: matches are free, a substitution or a gap costs one.
function align(A, B) {
  const a = A.map(key), b = B.map(key);
  const n = a.length, m = b.length;
  const D = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), D[i - 1][j] + 1, D[i][j - 1] + 1);
  const ops = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { ops.push({ a: i - 1, b: j - 1, same: a[i - 1] === b[j - 1] }); i--; j--; }
    else if (i > 0 && D[i][j] === D[i - 1][j] + 1) { ops.push({ a: i - 1, b: null }); i--; }
    else { ops.push({ a: null, b: j - 1 }); j--; }
  }
  return ops.reverse();
}

/**
 * Two passes over the same piece, as strings or { w, t } words. Case and punctuation are ignored.
 * A disagreement on a name, a number or a negation fails the piece; any other word the passes do
 * not share becomes [inaudible]. The words returned are the first pass's, with its times.
 */
export function agree(wordsA, wordsB) {
  const out = [];
  for (const op of align(wordsA, wordsB)) {
    const x = op.a == null ? null : wordsA[op.a], y = op.b == null ? null : wordsB[op.b];
    if (x && y && op.same) { out.push(x); continue; }
    const kind = (x && critical(x)) || (y && critical(y));
    if (kind) {
      const why = x && y ? `the two passes heard "${text(x)}" and "${text(y)}", which differ on a ${kind}` : `only one pass heard "${text(x || y)}", a ${kind}`;
      return { ok: false, words: [], why };
    }
    if (x) out.push(withText(x, "[inaudible]"));
  }
  // One [inaudible] for a run of them.
  const words = out.filter((w, i) => !(text(w) === "[inaudible]" && i > 0 && text(out[i - 1]) === "[inaudible]"));
  return { ok: true, words, why: "" };
}

/* ------------------------------------------------------------ what is private */

// What the captioner mutes. Part of every kept caption's cache key (formats/tape.mjs cacheKey), so a change
// to the rules below listens to every recording again rather than keeping captions made under the old ones.
// 2 (2026-12-14, review I8): any run of seven digits or more, a Social Security number, "twenty-three" as a
// house number.
export const CAPTIONER_VERSION = 2;

const STREET = new Set(["street", "st", "road", "rd", "avenue", "ave", "drive", "lane", "ln", "court", "ct", "way", "boulevard", "blvd"]);
// Words that are also ordinary English: a street only when written as a name would be.
const AMBIGUOUS = new Set(["drive", "lane", "court", "ct", "way"]);
const NUMBER_WORDS = new Set(("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen " +
  "twenty thirty forty fifty sixty seventy eighty ninety hundred thousand").split(" "));
const SPOKEN_DIGIT = { zero: 1, oh: 1, o: 1, one: 1, two: 1, three: 1, four: 1, five: 1, six: 1, seven: 1, eight: 1, nine: 1 };

const bare = (w) => text(w).toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
// How many digits a word contributes to a telephone number: written ("208", "555-0134", "(208)") or spoken ("five"). 0 if none.
function digitsOf(w) {
  const s = text(w).trim().replace(/[,;:!?]+$/, "");
  if (/^[([]?\d[\d\-.)\]]*$/.test(s)) return s.replace(/\D/g, "").length;
  return SPOKEN_DIGIT[bare(w)] ? 1 : 0;
}
// A house number: digits, a number word, or a hyphenated one ("twenty-three", "one-hundred").
const isStreetNumber = (w) => /^\d{1,6}$/.test(bare(w)) || NUMBER_WORDS.has(bare(w)) || (/^[a-z]+(-[a-z]+)+$/.test(bare(w)) && bare(w).split("-").every((p) => NUMBER_WORDS.has(p)));
const startOf = (words, i) => (typeof words[i] === "object" && words[i].t != null ? words[i].t : i);
const endOf = (words, i) => {
  const x = words[i];
  if (typeof x === "object" && x.e != null) return x.e;
  if (i + 1 < words.length) return startOf(words, i + 1);
  return typeof x === "object" && x.t != null ? x.t + 0.5 : i + 1;
};
const capital = (w) => /^\W*\p{Lu}/u.test(text(w));

/**
 * Where a street address, a telephone number or any other long number is said. words: strings or { w, t, e? }.
 * Returns [{ from, to, why: "address" | "phone" | "number", i, j }] in order: from and to are seconds (the
 * word's index when it has no time), i and j the first and last word.
 */
export function privateSpans(words) {
  const spans = [];
  const used = new Set();
  const add = (i, j, why) => { spans.push({ from: startOf(words, i), to: endOf(words, j), why, i, j }); for (let k = i; k <= j; k++) used.add(k); };
  // A run of digits, written or spoken, seven or more in all, is muted whole: a telephone number (seven, ten
  // or eleven), a Social Security number ("123-45-6789", nine), an account or licence number. A year, a time
  // or a six-digit case number is not.
  for (let i = 0; i < words.length;) {
    if (!digitsOf(words[i])) { i++; continue; }
    let j = i, n = 0;
    while (j < words.length && digitsOf(words[j])) n += digitsOf(words[j++]);
    if (n >= 7) add(i, j - 1, n === 7 || n === 10 || n === 11 ? "phone" : "number");
    i = j;
  }
  // A street address: a number, then within four words a street word.
  for (let k = 0; k < words.length; k++) {
    if (used.has(k) || !STREET.has(bare(words[k]))) continue;
    let i = -1;
    for (let c = k - 1; c >= Math.max(0, k - 4); c--) if (isStreetNumber(words[c]) && !used.has(c)) { i = c; break; }
    if (i < 0) continue;
    if (AMBIGUOUS.has(bare(words[k])) && !capital(words[k]) && !words.slice(i + 1, k).some(capital)) continue;
    while (i > 0 && isStreetNumber(words[i - 1]) && !used.has(i - 1)) i--;
    add(i, k, "address");
  }
  return spans.sort((x, y) => x.i - y.i);
}

/** The words with each private span swapped for one label word that keeps the span's first time. */
export function applyPrivate(words, spans) {
  const out = [];
  for (let k = 0; k < words.length; k++) {
    const s = spans.find((x) => x.i === k);
    if (!s) { out.push(words[k]); continue; }
    out.push(withText(words[k], s.why === "address" ? "[address removed]" : "[number removed]"));
    k = s.j;
  }
  return out;
}

/**
 * The filter_complex that silences the spans of a piece (input 0) and lays a 1 kHz tone at -20 dB
 * over them (aevalsrc, because the sine filter's own peak is -18 dBFS and the tone is to peak at -20). pre runs on the piece before the gate, post on the result; the output pad is [o].
 * null when there is nothing to mute.
 */
export function muteFilter(spans, { pre = "asetpts=PTS-STARTPTS", post = "anull" } = {}) {
  if (!spans.length) return null;
  const gate = spans.map((s) => `between(t,${s.from.toFixed(3)},${s.to.toFixed(3)})`).join("+");
  return `[0:a]${pre},volume=0:enable='${gate}'[m];aevalsrc='0.1*sin(2*PI*1000*t)':s=48000:c=stereo,volume=0:enable='not(${gate})'[t];` +
    `[m]aformat=channel_layouts=stereo[ms];[ms][t]amix=inputs=2:normalize=0:duration=first,${post}[o]`;
}

/* ------------------------------------------------------------------ listening */

// The piece itself, 16 kHz mono, in a folder of its own.
async function cutPiece(file, start, end) {
  const dir = await mkdtemp(join(tmpdir(), "cts-cap-"));
  const out = join(dir, "piece.wav");
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-ss", Number(start).toFixed(3), "-t", (end - start).toFixed(3), "-i", file, "-vn", "-ac", "1", "-ar", "16000", out], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`cannot cut the piece: ${(r.stderr || "").slice(-300)}`);
  return out;
}

// One pass: "medium" is medium.en, "turbo" is large-v3-turbo. The same script and the same
// models audio-confirm.mjs uses.
async function listen(wav, model) {
  const env = { ...process.env, PYTHONIOENCODING: "utf-8" };
  delete env.ASR_MODEL;
  if (model === "turbo") env.ASR_MODEL = TURBO;
  const outJson = join(dirname(wav), `${model}.json`);
  const r = spawnSync("python", [ASR, "--batch", outJson, wav], { encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024, env });
  if (r.status !== 0) throw new Error(`${model} pass failed: ${(r.stderr || "").trim().slice(-300)}`);
  const all = JSON.parse(await readFile(outJson, "utf8"));
  return (all[wav] || []).map((x) => ({ w: x.w, t: x.s, e: x.e }));
}

// The transcript's words laid on the recording's: matched ones take the ASR word's time, the rest
// are spread between their neighbours.
function timeTranscript(transcript, heard, length) {
  const T = (Array.isArray(transcript) ? transcript : String(transcript).split(/\s+/)).map(text).filter(Boolean);
  const ops = align(T, heard);
  const t = new Array(T.length).fill(null);
  let matched = 0;
  for (const op of ops) if (op.a != null && op.b != null && op.same) { t[op.a] = heard[op.b].t; matched++; }
  const anchors = t.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
  if (!anchors.length) return { words: [], matched, ratioT: 0, ratioA: 0 };
  for (let i = 0; i < T.length; i++) {
    if (t[i] != null) continue;
    const p = anchors.filter((a) => a < i).pop(), q = anchors.find((a) => a > i);
    if (p == null) t[i] = Math.max(0, +(t[q] - 0.3 * (q - i)).toFixed(2));
    else if (q == null) t[i] = Math.min(Math.max(length - 0.1, t[p]), +(t[p] + 0.3 * (i - p)).toFixed(2));
    else t[i] = +(t[p] + ((t[q] - t[p]) * (i - p)) / (q - p)).toFixed(2);
  }
  return { words: T.map((w, i) => ({ w, t: t[i] })), matched, ratioT: matched / T.length, ratioA: matched / Math.max(1, heard.length) };
}

const PAD = 0.08;

/**
 * captionRecording(file, start, end, { transcript }) -> { ok, words: {w, t}[], mute, source, why }
 * start and end are seconds into the file. With an agency transcript (a string or its words) the
 * captions are its words, timed by alignment to one pass of large-v3-turbo; otherwise both passes
 * must agree (see agree). mute: the spans, in seconds from start, whose sound must be silenced
 * (see muteFilter); their words are already labels in `words`.
 * Holds (ok false, with why) while a render or audit is running, because both want every core.
 * asr, cut, busy, turboDir are for tests.
 */
export async function captionRecording(file, start, end, { transcript = null, asr = listen, cut = cutPiece, busy = busyWith, turboDir = TURBO } = {}) {
  // verdict: the failure is about the recording's content (a disagreement, no speech, a transcript that
  // is not this recording's), so it holds for this file as long as it is unchanged. Any other failure
  // (busy, a missing model, a crashed pass, a failed cut) is about this PC now and is not a verdict.
  const no = (why, verdict = false) => ({ ok: false, words: [], mute: [], source: transcript ? "agency-transcript" : "transcription", why, ...(verdict ? { verdict: true } : {}) });
  const b = busy();
  if (b) return no(`a render or audit is running (${b}); the piece is not transcribed now`);
  const hasTurbo = existsSync(join(turboDir, "model.bin"));
  if (!transcript && !hasTurbo) return no(`large-v3-turbo is not installed at ${turboDir}, so there is no second listen; listening twice to one model proves nothing`);
  let wav = null;
  try {
    wav = await cut(file, start, end);
    let words, source;
    if (transcript) {
      const heard = await asr(wav, hasTurbo ? "turbo" : "medium");
      const T = timeTranscript(transcript, heard, end - start);
      if (!T.words.length || T.ratioT < 0.6 || T.ratioA < 0.5) return no(`the agency transcript does not match this recording: ${T.matched} of its ${T.words.length} words were heard in ${heard.length} heard`, true);
      words = T.words; source = "agency-transcript";
    } else {
      const [A, B] = [await asr(wav, "medium"), await asr(wav, "turbo")];
      const g = agree(A, B);
      if (!g.ok) return no(g.why, true);
      if (!g.words.length) return no("no speech was heard", true);
      words = g.words; source = "transcription";
    }
    const spans = privateSpans(words);
    return { ok: true, words: applyPrivate(words, spans).map((w) => ({ w: w.w, t: w.t })), mute: spans.map((s) => ({ ...s, from: Math.max(0, +(s.from - PAD).toFixed(3)), to: +(s.to + PAD).toFixed(3) })), source, why: "" };
  } catch (e) {
    return no(e.message);
  } finally {
    if (wav) { await rm(wav, { force: true }); if (dirname(wav).includes("cts-cap-")) await rm(dirname(wav), { recursive: true, force: true }); }
  }
}
