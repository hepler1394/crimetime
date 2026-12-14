// The reel audit. episode-audit.mjs audits a whole episode (voice.wav, episode.mp3, twenty
// minutes); this runs the same checks on the reel with the same parts:
//   1. levels on reel.mp4 (-14 LUFS, true peak under -1), length 30 to 60 s;
//   2. words: faster-whisper on the narration exactly as it sits in the reel, aligned against
//      the script with audio-compare.mjs;
//   3. anything flagged heard again on its own with audio-confirm.mjs (the second listen);
//   4. joins: every cut in a pause, no join stepping more than 3 dB, no cut edge on sound.
// A released recording (not Cory's voice) is played as released and is not word-checked. A camera
// piece (another file's own audio, in a short-video format) is word-checked like the voice, and
// its cut edges are checked in its own file, since it is not in voice.wav.
import { readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { compareWords } from "../audio-compare.mjs";
import { spoken, pronounceOk } from "../pronounce.mjs";
import { confirmFindings } from "../audio-confirm.mjs";
import { clipFiles } from "./gate.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const AUTO = join(here, "..");
const ffErr = (a) => spawnSync("ffmpeg", ["-hide_banner", "-nostats", ...a], { encoding: "utf8", windowsHide: true, maxBuffer: 256e6 }).stderr || "";
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
const rms = (f, from, len) => {
  const m = [...ffErr(["-ss", String(Math.max(0, from)), "-t", String(len), "-i", f, "-af", "astats=metadata=0:reset=0", "-f", "null", "-"]).matchAll(/RMS level dB:\s*(-?[\d.inf]+)/g)].map((x) => parseFloat(x[1]));
  return m.length ? m[m.length - 1] : NaN;
};

export const LIMITS = { lufs: [-15.5, -12.5], truePeak: -0.9, seconds: [30, 60], airDb: -33, stepDb: 3, edgeDb: -33 };

// What a join between two pieces can be held for. Only a voice-to-voice join is judged: it is one
// speaker on one chain (VOICE_CHAIN), so it has to be cut in a pause and not step in level. A
// camera piece is another speaker, levelled on a different chain, and a released recording is
// played as released, so a step into or out of either is not a fault (their cut edges are
// checked on their own). Pure, so it can be tested without audio.
export function seamFindings(a, b, { air, before, after, step }) {
  if (a.kind !== "voice" || b.kind !== "voice") return [];
  const out = [];
  // In a pause means well under the speech either side.
  const speech = Math.min(...[before, after].filter(Number.isFinite), -20);
  if (Number.isFinite(air) && (air > LIMITS.airDb || air > speech - 10)) out.push({ kind: "SEAM", at: b.at, text: `the join ${a.id} -> ${b.id} is not in a pause (${air.toFixed(1)} dB there, speech ${speech.toFixed(1)} dB)` });
  if (step !== null && step !== undefined && Math.abs(step) > LIMITS.stepDb) out.push({ kind: "SEAM", at: b.at, text: `the voice steps ${step > 0 ? "up" : "down"} ${Math.abs(step)} dB from ${a.id} to ${b.id}` });
  return out;
}

// dir is the folder a build wrote (the draft's reel-real by default); seconds is the length range
// the format allows.
export async function auditReel(draftDir, ep, { say = console.log, dir = join(draftDir, "reel-real"), seconds = LIMITS.seconds } = {}) {
  const REEL = dir;
  const F = clipFiles(REEL);
  const tl = JSON.parse(await readFile(join(REEL, "work", "timeline.json"), "utf8"));
  const reel = join(REEL, F.video), narration = join(REEL, "work", "narration.wav"), voice = join(draftDir, "voice.wav");
  const findings = [], notes = [];

  const lv = ffErr(["-i", reel, "-af", "ebur128=peak=true", "-f", "null", "-"]);
  const I = parseFloat((/Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/.exec(lv) || [])[1]);
  const TP = parseFloat((/True peak:\s*\n\s*Peak:\s*(-?[\d.]+) dBFS/.exec(lv) || [])[1]);
  const secs = parseFloat(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", reel], { encoding: "utf8", windowsHide: true }).stdout);
  if (!(I > LIMITS.lufs[0] && I < LIMITS.lufs[1])) findings.push({ kind: "LEVEL", text: `integrated loudness ${I} LUFS; the reel target is -14` });
  if (!(TP <= LIMITS.truePeak)) findings.push({ kind: "LEVEL", text: `true peak ${TP} dBFS; it should stay under -1` });
  if (!(secs >= seconds[0] && secs <= seconds[1])) findings.push({ kind: "LENGTH", text: `${secs.toFixed(1)} s; this one is ${seconds[0]} to ${seconds[1]} s` });

  // Everything a person speaks in the clip: the narration and a camera's own words.
  const sItems = tl.items.filter((it) => it.kind === "voice" || it.kind === "camera");
  const paras = sItems.map((it) => spoken(it.text));
  const spans = sItems.map((it) => [it.at, it.at + it.dur]);
  const asrOut = join(REEL, "work", "reel-words.json");
  const r = spawnSync("python", [join(AUTO, "studio", "asr_words.py"), narration, asrOut], { encoding: "utf8", windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  if (r.status !== 0) throw new Error(`asr: ${(r.stderr || "").slice(-400)}`);
  const heard = JSON.parse(await readFile(asrOut, "utf8")).words.map((w) => ({ w: w.w, s: w.s, e: w.e, p: w.p }));
  const audioOk = [...(ep.audioOk || []), ...pronounceOk()];
  const cmp = compareWords(paras, heard, audioOk);
  let cands = cmp.findings.map((f) => { const t0 = f.seconds?.[0]; const k = spans.findIndex(([a, b]) => t0 >= a - 0.1 && t0 <= b + 0.1); return k > -1 ? { ...f, pi: k } : f; });
  let unstable = [];
  if (cands.length) {
    const res = await confirmFindings(narration, cands, paras, spans, { work: join(REEL, "work", "audit-confirm"), asr: join(AUTO, "studio", "asr_words.py"), audioOk, say });
    if (res.ran) { cands = res.kept; unstable = res.dropped; }
  }
  for (const f of cands) findings.push({ ...f, at: f.seconds?.[0] });

  const joins = [];
  for (let k = 0; k < tl.items.length - 1; k++) {
    const a = tl.items[k], b = tl.items[k + 1];
    const air = rms(narration, b.at - 0.02, 0.08);
    const before = a.kind === "voice" || a.kind === "camera" ? rms(narration, Math.max(a.at, a.at + a.lastWord - 1.0), 1.0) : NaN;
    const after = b.kind === "voice" || b.kind === "camera" ? rms(narration, b.at + b.firstWord, 1.0) : NaN;
    const step = Number.isFinite(before) && Number.isFinite(after) ? +(after - before).toFixed(1) : null;
    joins.push({ from: a.id, to: b.id, at: +b.at.toFixed(2), airDb: Number.isFinite(air) ? +air.toFixed(1) : -120, step });
    findings.push(...seamFindings(a, b, { air, before, after, step }));
  }
  // Every cut edge in the dry voice: at the pause floor in the first and last 30 ms of each
  // piece, or a word was clipped. This voice's pauses sit at -35 to -45 dB (digital silence
  // between paragraphs), its words at -10 to -25. A camera piece is held to the same floor in
  // its own file.
  const edges = [];
  for (const it of sItems) {
    const file = it.kind === "camera" ? it.src : voice;
    const head = rms(file, it.srcStart, 0.03), tail = rms(file, it.srcEnd - 0.03, 0.03);
    edges.push({ id: it.id, head: Number.isFinite(head) ? +head.toFixed(1) : -120, tail: Number.isFinite(tail) ? +tail.toFixed(1) : -120 });
    if (head > LIMITS.edgeDb) findings.push({ kind: "CLIPPED", at: it.at, text: `${it.id} starts on sound (${head.toFixed(1)} dB in ${it.kind === "camera" ? "its own file" : "voice.wav"} at ${it.srcStart.toFixed(2)} s)` });
    if (tail > LIMITS.edgeDb) findings.push({ kind: "CLIPPED", at: it.at + it.dur, text: `${it.id} ends on sound (${tail.toFixed(1)} dB in ${it.kind === "camera" ? "its own file" : "voice.wav"} at ${it.srcEnd.toFixed(2)} s)` });
  }
  for (const it of tl.items.filter((x) => x.kind === "audio")) notes.push(`The released recording at ${clock(it.at)} to ${clock(it.at + it.dur)} is not Cory's voice and is not word-checked; it is played as released.`);

  const at = new Date().toISOString();
  const rel = relative(draftDir, join(REEL, F.video)).replace(/\\/g, "/");
  const md = [`# Reel audit: ${ep.title}, ${rel.startsWith("..") ? join(REEL, F.video) : rel}`, "",
    `Audited ${at.slice(0, 16).replace("T", " ")} UTC by automation/reel-audit.mjs. ${secs.toFixed(1)} s, ${I} LUFS, true peak ${TP} dBFS. ${cmp.scriptWords} script words in ${paras.length} spoken lines, ${cmp.heardWordCount} heard.`, "",
    findings.length ? `**${findings.length} thing(s) to fix.**` : "**Nothing caught.** No stutter, dropped word, changed consonant, level problem or hard join survived; that does not mean a person would find nothing.", "",
    ...findings.map((f) => `- ${f.at != null ? clock(f.at) : "whole file"}  ${f.kind}: ${f.text}`),
    ...(unstable.length ? ["", `## Heard once, not twice (${unstable.length})`, "", ...unstable.map((f) => `- ${clock(f.seconds?.[0] ?? 0)}  ${f.kind}: ${f.text} - ${f.why}`)] : []),
    "", "## Joins", "", "| at | from | to | air at the join | voice level step |", "|---|---|---|---|---|",
    ...joins.map((j) => `| ${clock(j.at)} | ${j.from} | ${j.to} | ${j.airDb} dB | ${j.step === null ? "n/a (released recording)" : `${j.step} dB`} |`),
    "", "## Cut edges in the source (first and last 30 ms of each spoken piece)", "", "| line | head | tail |", "|---|---|---|",
    ...edges.map((e) => `| ${e.id} | ${e.head} dB | ${e.tail} dB |`), "", ...notes.map((n) => `- ${n}`), ""].join("\n");
  const mdFile = join(REEL, F.audit);
  await writeFile(mdFile, md, "utf8");
  const mdRel = relative(draftDir, mdFile).replace(/\\/g, "/");
  return { at, clean: findings.length === 0, findings: findings.length, list: findings.map((f) => `${f.kind}: ${f.text}`), where: findings.map((f) => ({ kind: f.kind, at: Number.isFinite(f.at) ? +f.at.toFixed(2) : null, text: f.text })), lufs: I, truePeak: TP, seconds: +secs.toFixed(2), file: mdRel.startsWith("..") ? mdFile : mdRel };
}
