// Listen again, on purpose, before holding a finished episode.
//
// audio-compare.mjs works on spelling. It can prove two words are the same sound, and it cannot
// tell a clone that mispronounced a word from a transcriber that guessed one. The difference
// between those two is worth a great deal: one is an episode that should not go out, and the
// other is an episode sitting unpublished for nothing.
//
// The evidence that settles it was already on disk. On 2026-09-20 faster-whisper was run twice
// over byte-identical audio of the JonBenet episode: the 21:52 pass heard paragraph 16 cleanly
// and the 08:25 pass heard an extra "passed" in it at confidence 0.16. A finding that does not
// survive a second pass is the transcriber's, not the render's.
//
// So each flagged paragraph is cut out of voice.wav on the silence either side of it and
// transcribed on its own. Decoding one paragraph is a genuinely different draw from decoding it
// inside twenty minutes of speech - which is the point, because most of what was being reported
// were words whisper emits at segment boundaries, and a paragraph on its own has none of the
// boundaries the full file had. If the paragraph comes back clean, the first pass was noise.
//
// A finding has to come back as ITSELF. Two passes that disagree with the script in two
// different ways are two guesses, not a defect: on the JonBenet episode the first pass heard an
// extra "window" in paragraph 6 and the second heard "to miss" for "amiss" in the same
// paragraph, and neither is in the audio. A render that is genuinely wrong sounds wrong both
// times, because both passes are decoding the same waveform - that is why "Capra One" survives
// this and the boundary words do not.

import { spawnSync } from "node:child_process";
import { readFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { compareWords, tokens } from "./audio-compare.mjs";
import { silences } from "./audio-paragraphs.mjs";

// The same complaint about the same words, however the second pass chose to spell it.
const overlaps = (a, b) => { const B = new Set(tokens(b || "")); return tokens(a || "").some((w) => B.has(w)); };
const sameTime = (f, g) => f.seconds && g.seconds && g.seconds[1] > f.seconds[0] - 0.3 && g.seconds[0] < f.seconds[1] + 0.3;
// A passage read twice, or speech nobody wrote down, comes back as itself if the second pass
// heard a copy, or extra words, over the same seconds - whatever it decided to call them.
const EXTRA = new Set(["REPEATED", "UNHEARD", "ARTIFACT"]);
const sameComplaint = (f, g) => (f.kind === "REPEATED" || f.kind === "UNHEARD")
  ? EXTRA.has(g.kind) && sameTime(f, g)
  : f.kind === g.kind &&
    (f.kind === "ARTIFACT" ? overlaps(f.heard, g.heard) : f.kind === "DROPPED" ? overlaps(f.said, g.said)
      : overlaps(f.said, g.said) || overlaps(f.heard, g.heard));

// THE AUDIO, NOT THE TRANSCRIPT, SETTLES AN EXTRA PASSAGE (2026-12-13)
//
// Everything above trusts the second listen's text, and for a passage read twice that is the
// one witness that cannot be trusted. Whisper models decode with a language model, and a
// language model expects a sentence once: the Baseline Brief audit (2026-12-12) found
// large-v3-turbo leaving a stretch the voice read twice out of its transcript, and on
// 2026-12-13 medium.en did the same here, with a sentence of the Knox episode spliced in twice
// at the end of its paragraph - 2.6 s of speech, and not a word written for it. So a REPEATED or
// UNHEARD finding the second listen does not reproduce is not cleared on that alone. It is
// judged on what the waveform shows, which no decoder can talk itself out of:
//
//   REPEATED  the copy has to last about as long as the first reading (0.6 to 1.67 times: the
//             clone keeps its pace, a transcriber's invented copy gets squeezed or stretched),
//             it has to be speech rather than silence for most of its length, and the second
//             listen must not have put the words that FOLLOW the copy into its seconds - if it
//             did, that time is the next sentence and the first pass made the copy up.
//   UNHEARD   speech with no word on it. Held when the second listen leaves it empty too.
//
// speech: seconds of [f.seconds] that are not silence. second: the second listen's words on the
// voice track's clock. Returns { held, why }.
export function heldByTiming(f, { speech, second = [] }) {
  const [s, e] = f.seconds, len = e - s;
  const here = second.filter((w) => w.e > s + 0.05 && w.s < e - 0.05);
  const covered = here.reduce((t, w) => t + Math.max(0, Math.min(e, w.e) - Math.max(s, w.s)), 0) / (len || 1);
  const said = here.map((w) => w.w).join(" ");
  const sp = (x) => x.toFixed(2);
  if (f.kind === "UNHEARD") {
    const open = unaccountedIn(second, s, e);
    if (open < Math.max(0.3, len * 0.5)) return { held: false, why: `the second listen accounts for that time with words ("${said}"), so the first pass's timing was off` };
    return { held: true, why: `${sp(speech)} s of sound under that stretch and neither listen accounts for it (the second leaves ${sp(open)} s${said ? ` around "${said}"` : ""})` };
  }
  const od = f.original ? f.original[1] - f.original[0] : 0;
  if (!(len >= 0.3 && od > 0)) return { held: false, why: "too short to measure against the first reading" };
  const ratio = len / od;
  if (ratio < 0.6 || ratio > 1.67) return { held: false, why: `the copy lasts ${sp(len)} s against ${sp(od)} s for the first reading: that is the transcriber's timing, not a second reading` };
  if (speech / len < 0.6) return { held: false, why: `only ${Math.round((speech / len) * 100)}% of the copy's ${sp(len)} s is speech` };
  const next = (f.after || []).flatMap((w) => tokens(w)).slice(0, 2);
  const heard = here.flatMap((w) => tokens(w.w));
  if (next.length && covered >= 0.5 && next.every((w, n) => heard[n] === w))
    return { held: false, why: `the second listen hears "${said}" in those seconds, the words that come after the copy` };
  return { held: true, why: `${sp(len)} s of speech where the copy is, ${ratio.toFixed(2)} times as long as the first reading, and the second listen ${covered < 0.5 ? "left that time empty" : `heard "${said}" there`}` };
}

// Seconds of [s, e] that are not silence, given silences on the same clock.
export function speechIn(quiet, s, e) {
  let q = 0;
  for (const g of quiet) q += Math.max(0, Math.min(e, g.end) - Math.max(s, g.start));
  return Math.max(0, e - s - q);
}

// The level below which the dry voice is not sound worth asking about. -30 dB, not the -40 the
// joins are read at: at -40 the published back catalogue had 39 gaps of a second or more "with
// speech", nearly all of them a breath before a paragraph. A level cannot tell a breath from a
// word at any threshold, which is why untranscribed() also asks where in a sentence it is.
export const SPEECH_DB = -30;

// How long a word takes the clone to say, roughly: a tenth of a second plus 70 ms a letter. Only
// ever used to ask whether a word lasted far LONGER than that.
const letters = (w) => (String(w).match(/[a-z]/gi) || []).length;
const expected = (w) => 0.1 + 0.07 * letters(w);
// A number or an acronym is said in more time than its letters suggest ("2019" is four syllables,
// "SBTC" is four letters said one at a time), so its length is no evidence of anything.
// The same goes for an abbreviation ("Sr." is said "senior").
const unmeasurable = (w) => /\d/.test(w) || /^[A-Z]{2,}\W*$/.test(String(w).trim()) || /^[a-z]{1,3}\.\W*$/i.test(String(w).trim());
const endsSentence = (w) => /[.?!]["')\]]*$/.test(String(w || "").trim());

// Sound the transcript has no words for. A passage read twice that a transcriber decodes once
// leaves one of two marks on its timings, and the Knox experiments of 2026-12-13 showed both:
//   a gap   a sentence repeated at the end of a paragraph - medium.en stopped at the first
//           reading and wrote nothing for the 2.6 s of the second;
//   a long word  a phrase restarted mid-sentence - medium.en kept one copy and stretched a
//           short word over the other: "of" lasting 1.44 s, "you're" 1.10, "there's" 1.32.
// Gaps under a second are not used: whisper's word edges are loose, and at sentence boundaries
// across the published back catalogue nearly every short pause read as "speech" (828 of them).
// After a full stop it takes two seconds, and a stretched word only counts mid-sentence: the
// clone breathes between sentences, loud enough to clear any level test, and whisper either
// leaves the breath as a gap or pulls the next word's start back over it ("On", "A", "The" at
// the head of a sentence). Laid over the second listen, those were nine holds in the back
// catalogue, all of them breaths. A sentence read twice is as long as a sentence - Knox p12's
// was 3.0 s - and every restart in the experiments stretched a word in the middle of one.
// words: on the voice track's clock; quiet: silences(voice, SPEECH_DB, 0.1); total: the track's
// length. Each result is the unaccounted stretch, the sound under it, and the words either side.
export function untranscribed(words, quiet, total, { minGap = 1.0, minAfterStop = 2.0, minStretch = 0.5, share = 0.6 } = {}) {
  const out = [];
  const take = (s, e, min, near) => {
    if (e - s < min) return;
    const speech = speechIn(quiet, s, e);
    if (speech >= min * 0.8 && speech / (e - s) >= share) out.push({ seconds: [+s.toFixed(2), +e.toFixed(2)], speech: +speech.toFixed(2), ...near });
  };
  let prev = { w: "", e: 0 };
  for (const w of [...words, { w: "", s: total, e: total }]) {
    const stop = !prev.w || endsSentence(prev.w);
    take(prev.e ?? prev.s, w.s, stop ? minAfterStop : minGap, { before: prev.w, after: w.w });
    if (w.w && !stop && !unmeasurable(w.w)) take(w.s + expected(w.w), w.e ?? w.s, minStretch, { before: w.w, after: w.w, stretched: w.w });
    prev = w;
  }
  return out;
}

// How much of [s, e] the second listen leaves unaccounted for, measured the same way: its gaps,
// and the part of each of its words beyond that word's own length.
export function unaccountedIn(words, s, e) {
  let said = 0;
  for (const w of words) {
    const a = Math.max(s, w.s), b = Math.min(e, Math.min(w.e ?? w.s, unmeasurable(w.w) ? Infinity : w.s + expected(w.w)));
    if (b > a) said += b - a;
  }
  return Math.max(0, e - s - said);
}

// WORDS LEFT OUT ARE HEARD AGAIN WITH EVERY PARAGRAPH THEY TOUCH (2026-12-13)
//
// A DROPPED run is found by its script words, and those name their paragraphs exactly (pis, first
// and last). Its seconds do not: nothing was heard, so they are where the NEXT heard word starts,
// and the audit files every finding under the paragraph whose audio holds its seconds. Words left
// out at the end of paragraph 4 were therefore heard again on paragraph 5 alone, which is all
// there, and cleared as "not there on a second listen". A run that crosses a join had the same
// problem from the other side. So a DROPPED finding is heard again on one cut running from the
// first paragraph its words belong to through the one it was filed under, compared with those
// paragraphs' script together. Everything else is still heard on its own paragraph, cut as before:
// a longer clip is a different decode, and on Kohberger that alone once flipped a verdict.
export function confirmRange(f) {
  if (f.pi == null) return null;
  if (f.kind !== "DROPPED" || !Array.isArray(f.pis)) return [f.pi, f.pi];
  return [Math.min(f.pi, f.pis[0]), Math.max(f.pi, f.pis[1])];
}
const rangeKey = ([a, b]) => `${a}-${b}`;

// findings: from compareWords, each with pi. spans: from paragraphSpans.
// Returns { kept, dropped, checked, ran } - findings partitioned, and which stretches were heard
// again: each checked entry is { pi, to, ... }, paragraphs pi through to.
export async function confirmFindings(voice, findings, paras, spans, { work, python = "python", asr, audioOk = [], pad = 0.15, say = () => {} } = {}) {
  const ranges = new Map();
  for (const f of findings) {
    const r = confirmRange(f);
    if (r && spans[r[0]] && spans[r[1]]) ranges.set(rangeKey(r), r);
  }
  const flagged = [...ranges.values()].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (!flagged.length) return { kept: findings, dropped: [], checked: [], ran: false };

  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const cuts = [];
  const name = ([a, b]) => `p${String(a).padStart(3, "0")}${b > a ? `-${String(b).padStart(3, "0")}` : ""}.wav`;
  for (const range of flagged) {
    const key = rangeKey(range);
    // The cut also covers any extra passage in the paragraph: speech nobody transcribed can sit
    // past the last word the paragraph's span was read from. Only those: widened for every
    // finding, a MISHEARD whose seconds ran into the next paragraph took the start of it into
    // the cut, and turbo decoded the longer clip differently (Kohberger paragraph 5, 2026-12-13,
    // confirmed a "Goncalves" that the same audio had cleared on 12-04).
    let s = spans[range[0]][0], e = spans[range[1]][1];
    for (const f of findings) {
      const r = confirmRange(f);
      if (r && rangeKey(r) === key && f.seconds && (f.kind === "REPEATED" || f.kind === "UNHEARD")) { s = Math.min(s, f.seconds[0]); e = Math.max(e, f.seconds[1]); }
    }
    const out = join(work, name(range));
    const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-ss", Math.max(0, s - pad).toFixed(3), "-to", (e + pad).toFixed(3), "-i", voice, "-ac", "1", "-ar", "16000", out],
      { encoding: "utf8", windowsHide: true });
    if (r.status === 0) cuts.push({ key, range, file: out, from: Math.max(0, s - pad) });
  }
  if (!cuts.length) return { kept: findings, dropped: [], checked: [], ran: false };

  // The second listen is a different, larger model when one is on disk. Two passes of medium.en
  // share one set of habits, so a name it cannot spell comes back wrong both times and looks
  // confirmed: on 2026-12-02 it heard "Goncalves" (voiced "Gonsalvez") as "Gonzalez" in the same
  // paragraphs twice and held Kohberger, where large-v3-turbo heard "Gonsalves" in six of the
  // seven and agreed with it only where the clone really said "Consalves". A real fault in the
  // render ("Capra One") is in the waveform, and any model hears it.
  const second = process.env.CTS_CONFIRM_MODEL || join(homedir(), ".cache", "crimetime", "faster-whisper-large-v3-turbo");
  const env = { ...process.env, PYTHONIOENCODING: "utf-8" };
  if (existsSync(join(second, "model.bin"))) env.ASR_MODEL = second;
  say(`Listening again to ${cuts.length} flagged paragraph(s) on their own${env.ASR_MODEL ? " with large-v3-turbo" : ""}...`);
  const heardPath = join(work, "heard.json");
  const r = spawnSync(python, [asr, "--batch", heardPath, ...cuts.map((c) => c.file)],
    { encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024, env });
  if (r.status !== 0) {
    say(`  second pass failed (${(r.stderr || "").trim().slice(-200)}); keeping every finding.`);
    return { kept: findings, dropped: [], checked: [], ran: false };
  }
  const words = JSON.parse(await readFile(heardPath, "utf8"));

  // The second listen's words go onto the voice track's clock, so its findings and its silences
  // can be laid over the first pass's.
  const checked = [], secondPass = new Map(), secondWords = new Map();
  for (const c of cuts) {
    const off = c.from;
    const onClock = (words[c.file] || []).map((w) => ({ ...w, s: w.s + off, e: (w.e ?? w.s) + off }));
    secondWords.set(c.key, onClock);
    const again = compareWords(paras.slice(c.range[0], c.range[1] + 1), onClock, audioOk).findings;
    secondPass.set(c.key, again);
    checked.push({ pi: c.range[0], to: c.range[1], key: c.key, clean: again.length === 0, again: again.map((f) => `${f.kind}: ${f.text}`) });
  }
  const kept = [], dropped = [];
  let quiet = null;
  for (const f of findings) {
    const range = confirmRange(f), key = range && rangeKey(range);
    if (!key || !secondPass.has(key)) { kept.push(f); continue; }
    const again = secondPass.get(key);
    const match = again.find((g) => sameComplaint(f, g));
    if (match) { kept.push(f); continue; }
    if ((f.kind === "REPEATED" || f.kind === "UNHEARD") && f.seconds) {
      if (!quiet) quiet = silences(voice, SPEECH_DB, 0.1);
      const t = heldByTiming(f, { speech: speechIn(quiet, f.seconds[0], f.seconds[1]), second: secondWords.get(key) });
      if (t.held) { kept.push({ ...f, by: "timing", why: t.why }); continue; }
      dropped.push({ ...f, why: t.why });
      continue;
    }
    dropped.push({ ...f, why: again.length ? `the second pass heard it differently again (${again[0].text})` : "not there on a second listen" });
  }
  for (const c of checked) {
    const here = kept.filter((f) => { const r = confirmRange(f); return r && rangeKey(r) === c.key; });
    const byTiming = here.filter((f) => f.by === "timing");
    const label = c.to > c.pi ? `paragraphs ${c.pi}-${c.to}` : `paragraph ${c.pi}`;
    say(`  ${label}: ${here.length ? `confirmed (${here.length})${byTiming.length ? ` - ${byTiming.length} by timing: ${byTiming[0].why}` : ""}` : c.clean ? "clean on a second listen" : `unstable - the second pass heard ${c.again[0]}`}`);
  }
  return { kept, dropped, checked, ran: true };
}
