// node --test automation/test-audio-dropped.mjs
// Words the script has and the voice never said, at the edge of a paragraph. The first listen
// finds such a run by its script words, which name their paragraph exactly; the audit then
// re-homes every finding to the paragraph whose audio holds its seconds, and a DROPPED run's
// seconds are where the NEXT heard word starts. So the tail of paragraph 4 left out of the render
// was confirmed against paragraph 5, which is all there, and cleared as "not there on a second
// listen". The Baseline Brief audit (2026-12-12) found the same: a dropped run that crosses a
// join is checked against one paragraph only.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareWords } from "./audio-compare.mjs";
import { paragraphAt } from "./audio-paragraphs.mjs";
import { confirmFindings, confirmRange } from "./audio-confirm.mjs";

const say = (text, from = 0, step = 0.3, p = 0.99) => text.split(/\s+/).map((w, i) => ({ w, s: +(from + i * step).toFixed(2), e: +(from + i * step + step - 0.04).toFixed(2), p }));

const paras = [
  "Meredith Kercher moved to Perugia in the autumn of 2007. She shared a house with other students from abroad.",
  "The house stood on a hill above the old city. It had four bedrooms and a terrace.",
  "Knox moved in that September. She had a room at the front of the house.",
];
const spans = [[0, 6.2], [6.6, 11.2], [11.6, 15.6]];
const P0 = "Meredith Kercher moved to Perugia in the autumn of 2007. She shared a house";
const P1 = "The house stood on a hill above the old city. It had four bedrooms and a terrace.";
const P2 = "Knox moved in that September. She had a room at the front of the house.";

// Re-homing by the clock: each finding goes to the paragraph whose audio holds its first second.
// The episode audit did this to DROPPED runs too until 2026-12-13, and the reel audit still files
// every finding this way, so the second listen has to cope with a run filed under the wrong one.
const rehome = (fs) => fs.map((f) => {
  const owner = paragraphAt(spans, f.seconds[0]);
  const inside = f.seconds[0] >= spans[owner][0] && f.seconds[0] <= spans[owner][1];
  return inside && owner !== f.pi ? { ...f, pi: owner, movedFrom: f.pi } : f;
});

/* ------------------------------------------------------------ the first listen */

test("a run left out at the end of a paragraph names the paragraphs it belongs to", () => {
  const heard = [...say(P0), ...say(P1, 6.7), ...say(P2, 11.7)];
  const f = compareWords(paras, heard).findings;
  assert.deepEqual(f.map((x) => x.kind), ["DROPPED"]);
  assert.equal(f[0].said, "with other students from abroad");
  assert.deepEqual(f[0].pis, [0, 0]);
  // Its seconds are where the next heard word starts, so the audit moves it to paragraph 1...
  assert.equal(rehome(f)[0].pi, 1);
  // ...and the second listen has to hear both.
  assert.deepEqual(confirmRange(rehome(f)[0]), [0, 1]);
});

test("a run left out across a join covers both paragraphs", () => {
  const heard = [...say(P0), ...say(P1.split(" ").slice(3).join(" "), 6.7), ...say(P2, 11.7)];
  const f = compareWords(paras, heard).findings;
  assert.deepEqual(f.map((x) => x.kind), ["DROPPED"]);
  assert.equal(f[0].said, "with other students from abroad the house stood");
  assert.deepEqual(f[0].pis, [0, 1]);
  assert.deepEqual(confirmRange(rehome(f)[0]), [0, 1]);
});

test("a run left out is reported when it has a number in it", () => {
  const para = "She shared a house with three other women. It had four bedrooms.";
  const f = compareWords([para], say("She shared a house It had four bedrooms.")).findings;
  assert.deepEqual(f.map((x) => [x.kind, x.said]), [["DROPPED", "with 3 other women"]]);
  // A number written another way is still not a finding.
  assert.deepEqual(compareWords(["It cost two thousand dollars."], say("It cost $2,000.")).findings, []);
});

test("anything else is still heard again on its own paragraph", () => {
  assert.deepEqual(confirmRange({ kind: "MISHEARD", pi: 2, pis: [1, 1] }), [2, 2]);
  assert.deepEqual(confirmRange({ kind: "DROPPED", pi: 2 }), [2, 2]);
  assert.deepEqual(confirmRange({ kind: "DROPPED", pi: 2, pis: [2, 2] }), [2, 2]);
});

/* ------------------------------------------------------ end to end, with audio */

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0;

// A stand-in for asr_words.py: given the cut files, it returns what is "really" on the voice
// track inside each one, on the cut's own clock. A cut's name says which paragraphs it holds
// (p000.wav, p000-001.wav), and the cut starts `pad` before the first one's span.
const fakeAsr = (dir, truth) => {
  const file = join(dir, "fake-asr.mjs");
  writeFileSync(file, `import { writeFileSync } from "node:fs";
import { basename } from "node:path";
const truth = ${JSON.stringify(truth)}, spans = ${JSON.stringify(spans)}, pad = 0.15;
const [, , , out, ...files] = process.argv;
const heard = {};
for (const f of files) {
  const [a, b = a] = basename(f, ".wav").slice(1).split("-").map(Number);
  const from = Math.max(0, spans[a][0] - pad), to = spans[b][1] + pad;
  heard[f] = truth.filter((w) => w.s >= from && w.e <= to).map((w) => ({ ...w, s: +(w.s - from).toFixed(3), e: +(w.e - from).toFixed(3) }));
}
writeFileSync(out, JSON.stringify(heard));
`);
  return file;
};

const tone = (wav) => {
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=220:d=15.6:sample_rate=16000", "-ac", "1", wav], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
};

test("end to end: words the render left out at a paragraph's end are held", { skip: !hasFfmpeg && "ffmpeg not on PATH" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "cts-dropped-"));
  try {
    const voice = join(dir, "voice.wav");
    tone(voice);
    // The render really left them out: both listens hear the same thing.
    const heard = [...say(P0), ...say(P1, 6.7), ...say(P2, 11.7)];
    const findings = rehome(compareWords(paras, heard).findings);
    assert.equal(findings[0].pi, 1);
    const res = await confirmFindings(voice, findings, paras, spans, { work: join(dir, "work"), python: process.execPath, asr: fakeAsr(dir, heard) });
    assert.equal(res.ran, true);
    assert.equal(res.kept.length, 1, `cleared: ${JSON.stringify(res.dropped.map((f) => f.why))}`);
    assert.equal(res.kept[0].kind, "DROPPED");
    assert.deepEqual(res.checked.map((c) => [c.pi, c.to]), [[0, 1]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("end to end: a run only the first listen missed is still cleared", { skip: !hasFfmpeg && "ffmpeg not on PATH" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "cts-dropped-"));
  try {
    const voice = join(dir, "voice.wav");
    tone(voice);
    const first = [...say(P0), ...say(P1, 6.7), ...say(P2, 11.7)];
    // The voice said all of it; the second listen writes the whole sentence down.
    const truth = [...say(`${P0} with other students from abroad.`), ...say(P1, 6.7), ...say(P2, 11.7)];
    const findings = rehome(compareWords(paras, first).findings);
    const res = await confirmFindings(voice, findings, paras, spans, { work: join(dir, "work"), python: process.execPath, asr: fakeAsr(dir, truth) });
    assert.equal(res.ran, true);
    assert.equal(res.kept.length, 0);
    assert.equal(res.dropped.length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("end to end: findings in one paragraph and across a join get their own cuts", { skip: !hasFfmpeg && "ffmpeg not on PATH" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "cts-dropped-"));
  try {
    const voice = join(dir, "voice.wav");
    tone(voice);
    // Paragraph 0 loses its tail, and paragraph 2 has a word the clone said wrong.
    const heard = [...say(P0), ...say(P1, 6.7), ...say(P2.replace("September", "December"), 11.7)];
    const findings = rehome(compareWords(paras, heard).findings);
    assert.deepEqual(findings.map((f) => f.kind), ["DROPPED", "MISHEARD"]);
    const res = await confirmFindings(voice, findings, paras, spans, { work: join(dir, "work"), python: process.execPath, asr: fakeAsr(dir, heard) });
    assert.deepEqual(res.checked.map((c) => [c.pi, c.to]), [[0, 1], [2, 2]]);
    assert.deepEqual(res.kept.map((f) => f.kind), ["DROPPED", "MISHEARD"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
