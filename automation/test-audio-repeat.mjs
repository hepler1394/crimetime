// node --test automation/test-audio-repeat.mjs
// A passage read twice, and what the audit makes of it. On 2026-12-13 one sentence of the Knox
// episode was spliced in twice, eight times over, and both whisper models were asked to transcribe
// it: medium.en wrote the copy down for some and decoded others once, stretching a short word over
// the copy ("of" for 1.44 s) or stopping at the first reading; the Baseline Brief audit had seen
// large-v3-turbo do the same. Before this, a copy the second listen dropped was "unstable" and
// not held, and a copy heard confidently was never flagged at all. The numbers below are the real
// ones from those runs where they matter.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareWords } from "./audio-compare.mjs";
import { confirmFindings, heldByTiming, untranscribed, unaccountedIn, speechIn } from "./audio-confirm.mjs";

// Words as asr_words.py returns them, one every `step` seconds from `from`.
const say = (text, from = 0, step = 0.3, p = 0.99) => text.split(/\s+/).map((w, i) => ({ w, s: +(from + i * step).toFixed(2), e: +(from + i * step + step - 0.04).toFixed(2), p }));
const kinds = (para, words) => compareWords([para], words).findings.map((f) => f.kind);

/* ------------------------------------------------------------ the first listen */

test("a sentence heard twice is a repeat, however sure the transcriber was", () => {
  const para = "Knox also picked up a part-time job. She worked at a bar called Le Chic. One account calls it a pub.";
  const words = [...say("Knox also picked up a part-time job."), ...say("She worked at a bar called Le Chic.", 2.4), ...say("She worked at a bar called Le Chic.", 4.9), ...say("One account calls it a pub.", 7.4)];
  const f = compareWords([para], words).findings;
  assert.deepEqual(f.map((x) => x.kind), ["REPEATED"]);
  assert.equal(f[0].heard, "she worked at a bar called le chic");
  assert.deepEqual(f[0].seconds, [4.9, 7.26], "the seconds are the copy's");
  assert.deepEqual(f[0].original, [2.4, 4.76], "and it knows where the first reading was");
  assert.deepEqual(f[0].after, ["1", "account", "calls", "it"], "as tokens: one is 1");
});

test("a repeat the aligner gets lost in is still a repeat, not a mishearing", () => {
  // Knox p5: "Meredith's" heard without its s sent the alignment through the copy, and the audit
  // reported a MISHEARD that a second listen would clear.
  const para = "Now for the name you already know. Amanda Knox was Meredith's roommate. She was 20 years old.";
  const words = [...say("Now for the name you already know"), ...say("Amanda Knox was Meredith roommate", 2.2), ...say("Amanda Knox was Meredith roommate", 3.8), ...say("She was 20 years old", 5.4)];
  assert.deepEqual(kinds(para, words), ["REPEATED"]);
});

test("a repeat at the very end of a paragraph is caught", () => {
  const para = "Four minutes later Sollecito got through to the Carabinieri. If you're not familiar with Italy, the Carabinieri are the national gendarmerie.";
  const tail = "If you're not familiar with Italy, the Carabinieri are the national gendarmerie.";
  assert.deepEqual(kinds(para, [...say("Four minutes later Sollecito got through to the Carabinieri."), ...say(tail, 3), ...say(tail, 7)]), ["REPEATED"]);
});

test("a name spelled two ways in two readings is still one repeat", () => {
  const para = "Meredith was seeing Silenzi, the man downstairs. Amanda was spending her time elsewhere.";
  const words = [...say("Meredith was seeing Silenzi, the man downstairs."), ...say("Meredith was seeing Silenzie, the man downstairs.", 2.4), ...say("Amanda was spending her time elsewhere.", 4.8)];
  assert.deepEqual(kinds(para, words), ["REPEATED"]);
});

test("small words twice, a number split in two, and a script that says it twice are not repeats", () => {
  assert.deepEqual(kinds("they drove away on the highway together", say("they drove away on the the highway together")), []);
  assert.deepEqual(kinds("he took out four thousand dollars that week", say("he took out $4 000 000 that week")), []);
  assert.deepEqual(kinds("It was a very, very long night for the family", say("It was a very, very long night for the family")), []);
  assert.deepEqual(kinds("Run, Forrest, run. Run, Forrest, run. That was the line.", say("Run, Forrest, run. Run, Forrest, run. That was the line.")), []);
});

test("sound with no words on it: a gap, or a short word stretched over a copy", () => {
  // Knox p100 restart, medium.en: "Knox was also accused of - Knox was also accused - of falsely".
  const words = [{ w: "accused", s: 4.56, e: 4.92 }, { w: "of", s: 4.92, e: 6.36 }, { w: "falsely", s: 6.36, e: 6.7 }];
  const got = untranscribed(words, [{ start: 0, end: 4.5 }], 6.7);
  assert.equal(got.length, 1);
  assert.equal(got[0].stretched, "of");
  assert.ok(got[0].seconds[1] - got[0].seconds[0] > 1.1);
  // A number takes longer to say than its digits suggest; that is not evidence.
  assert.deepEqual(untranscribed([{ w: "2019,", s: 0, e: 0.9 }, { w: "Gabby", s: 0.9, e: 1.2 }], [], 1.2), []);
  // A long pause is silence, not a lost passage.
  assert.deepEqual(untranscribed([{ w: "said,", s: 0, e: 0.4 }, { w: "Gabby", s: 2.4, e: 2.8 }], [{ start: 0.45, end: 2.35 }], 2.8), []);
  // Knox p12: the repeat at the end of the paragraph, with nothing written for it.
  const p12 = untranscribed([{ w: "from", s: 3.4, e: 3.58 }, { w: "Germany.", s: 3.58, e: 3.94 }], [{ start: 0, end: 3.38 }], 6.97);
  assert.equal(p12.length, 1);
  assert.deepEqual(p12[0].seconds, [3.94, 6.97]);
});

/* ----------------------------------------------------------- the second listen */

const copy = { kind: "REPEATED", pi: 0, seconds: [4.9, 7.26], original: [2.4, 4.76], after: ["1", "account"], heard: "she worked at a bar called le chic" };

test("a copy the second listen drops is held on its timing", () => {
  // The second listen heard the first reading and the next sentence, and nothing for the copy.
  const second = [...say("She worked at a bar called Le Chic.", 2.4), ...say("One account calls it a pub.", 7.4)];
  const t = heldByTiming(copy, { speech: 2.1, second });
  assert.equal(t.held, true, t.why);
  assert.match(t.why, /left that time empty/);
  // Or it stretched a word over it: still nothing accounts for the time.
  const stretched = [...say("She worked at a bar called Le", 2.4), { w: "Chic.", s: 4.2, e: 7.0 }, ...say("One account calls it a pub.", 7.4)];
  assert.equal(heldByTiming(copy, { speech: 2.1, second: stretched }).held, true);
});

test("a copy a transcriber invented does not hold", () => {
  // Squeezed into a fraction of the first reading's time.
  assert.equal(heldByTiming({ ...copy, seconds: [4.9, 5.3] }, { speech: 0.4, second: [] }).held, false);
  // Over silence.
  assert.equal(heldByTiming(copy, { speech: 0.3, second: [] }).held, false);
  // Over the next sentence: the second listen hears what comes after it in those seconds.
  const t = heldByTiming(copy, { speech: 2.1, second: say("One account calls it a pub", 4.9) });
  assert.equal(t.held, false);
  assert.match(t.why, /come after the copy/);
});

test("sound with no words stands only if the second listen cannot account for it either", () => {
  const gap = { kind: "UNHEARD", pi: 0, seconds: [3.94, 6.97] };
  assert.equal(heldByTiming(gap, { speech: 2.9, second: [] }).held, true);
  // Knox p12 with turbo, its real timings: it wrote the second reading out in full, so it was
  // the first pass that lost it - and the repeat is then the second listen's REPEATED finding.
  const heard = [["She's", 4.04, 4.38], ["a", 4.38, 4.4], ["mathematics", 4.4, 4.76], ["teacher,", 4.76, 5.16], ["and", 5.32, 5.52],
    ["she's", 5.52, 5.7], ["originally", 5.7, 5.98], ["from", 5.98, 6.16], ["Germany.", 6.16, 6.48]].map(([w, s, e]) => ({ w, s, e, p: 0.99 }));
  assert.equal(heldByTiming(gap, { speech: 2.9, second: heard }).held, false);
  assert.ok(unaccountedIn(heard, 3.94, 6.97) < 1);
});

test("a breath between sentences is not a lost passage", () => {
  // The back catalogue's false holds, before the rule: whisper pulls the first word of a sentence
  // back over the breath before it ("On" at 1078.84 in Petito), or leaves the breath as a gap of a
  // second or so after the full stop (Gilgo: "case. | Burke", 1.0 s). Both are sound, both are not words.
  assert.deepEqual(untranscribed([{ w: "remains.", s: 0, e: 0.5 }, { w: "On", s: 0.6, e: 1.4 }, { w: "January", s: 1.4, e: 1.8 }], [], 1.8), []);
  assert.deepEqual(untranscribed([{ w: "case.", s: 0, e: 0.4 }, { w: "Burke", s: 1.6, e: 1.9 }], [], 1.9), []);
  // The same gap inside a sentence is evidence, and so is a sentence's worth of time after one.
  assert.equal(untranscribed([{ w: "case", s: 0, e: 0.4 }, { w: "Burke", s: 1.6, e: 1.9 }], [], 1.9).length, 1);
  assert.equal(untranscribed([{ w: "case.", s: 0, e: 0.4 }, { w: "Burke", s: 2.6, e: 2.9 }], [], 2.9).length, 1);
  // "Sr." is said "senior".
  assert.deepEqual(untranscribed([{ w: "Deckley,", s: 0, e: 0.4 }, { w: "Sr.,", s: 0.4, e: 1.2 }, { w: "worked", s: 1.2, e: 1.5 }], [], 1.5), []);
});

test("speechIn counts what is not silence", () => {
  assert.equal(+speechIn([{ start: 1, end: 1.5 }, { start: 3, end: 9 }], 0, 4).toFixed(2), 2.5);
});

/* ------------------------------------------------------ end to end, with audio */

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0;

// A voice track made of tone: a passage, the same passage again, the next sentence. The first
// listen heard the copy; the second listen - a stand-in for large-v3-turbo, run the way
// audio-confirm.mjs runs asr_words.py - drops it.
test("end to end: turbo dropping a real repeat no longer clears it", { skip: !hasFfmpeg && "ffmpeg not on PATH" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "cts-repeat-"));
  try {
    const run = (wav, quietCopy) => {
      // Tone everywhere except the joins between readings; with quietCopy, silence where the copy is.
      const off = `between(t,2.2,2.4)+between(t,4.6,4.9)+between(t,7.1,7.4)${quietCopy ? "+between(t,4.9,7.1)" : ""}`;
      const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=220:d=9.5:sample_rate=16000", "-af", `volume='if(${off},0,0.5)':eval=frame`, "-ac", "1", wav], { encoding: "utf8", windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
    };
    const para = "Knox also picked up a part-time job. She worked at a bar called Le Chic. One account calls it a pub.";
    const first = [...say("Knox also picked up a part-time job."), ...say("She worked at a bar called Le Chic.", 2.4), ...say("She worked at a bar called Le Chic.", 4.9), ...say("One account calls it a pub.", 7.4)];
    const turbo = [...say("Knox also picked up a part-time job."), ...say("She worked at a bar called Le Chic.", 2.4), ...say("One account calls it a pub.", 7.4)];
    const fake = join(dir, "fake-asr.mjs");
    writeFileSync(fake, `import { writeFileSync } from "node:fs";\nconst [, , , out, ...files] = process.argv;\nwriteFileSync(out, JSON.stringify(Object.fromEntries(files.map((f) => [f, ${JSON.stringify(turbo)}]))));\n`);
    const findings = compareWords([para], first).findings;
    assert.deepEqual(findings.map((f) => f.kind), ["REPEATED"]);

    const voice = join(dir, "voice.wav");
    run(voice, false);
    const res = await confirmFindings(voice, findings, [para], [[0, 9.5]], { work: join(dir, "work"), python: process.execPath, asr: fake });
    assert.equal(res.ran, true);
    assert.equal(res.kept.length, 1, `held: ${JSON.stringify(res.dropped.map((f) => f.why))}`);
    assert.equal(res.kept[0].by, "timing");

    // The same transcripts over audio that is silent where the "copy" is: the first listen made it up.
    const silent = join(dir, "silent.wav");
    run(silent, true);
    const res2 = await confirmFindings(silent, findings, [para], [[0, 9.5]], { work: join(dir, "work2"), python: process.execPath, asr: fake });
    assert.equal(res2.kept.length, 0);
    assert.match(res2.dropped[0].why, /speech/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
