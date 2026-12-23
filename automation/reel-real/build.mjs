// Cuts the reel: narration from the audited voice track, the released recordings where the
// script quotes them, and a picture track of real material that changes every two to three
// seconds, with the script's words as captions, a credit for whatever is on screen, and the
// end card. Writes reel.mp4, reel-upload.mp4 (under 10 MB), stills, cover.jpg and the
// timeline the reel audit reads.
import { writeFile, mkdir, rm, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { VOICE_CHAIN, ensureBeds } from "../episode-music.mjs";
import { tokens } from "../audio-compare.mjs";
import { PW } from "./places.mjs";
import { makeCover, coverSources, coverDocs } from "./cover.mjs";
import { makeShotCtx, renderShot, ff, enc, frames, FPS } from "./shots.mjs";
import { clipFiles } from "./gate.mjs";
import { footageFirst } from "./opening.mjs";
import { master } from "./loudness.mjs";
import { muteFilter } from "./recording-captions.mjs";

export { FPS };
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");
const OVERLAP = 0.10;
const END_DUR = 3.4;

const lcs = (a, b) => {
  const m = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1]);
  const pairs = []; let i = 0, j = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; } else if (m[i + 1][j] >= m[i][j + 1]) i++; else j++; }
  return pairs;
};
const curly = (w) => w.replace(/"/g, (q, o, s) => (o === 0 || s[o - 1] === " " ? "“" : "”"));

// The caption is the script, never the transcriber: each script word takes the time of the heard
// word it matches, and words heard differently are placed between their neighbours.
function timed(text, heardWords, dur) {
  const shown = text.split(/\s+/).filter(Boolean);
  const exp = []; shown.forEach((w, di) => tokens(w).forEach((tk) => exp.push({ tk, di })));
  const heard = []; heardWords.forEach((h, hi) => tokens(h.w).forEach((tk) => heard.push({ tk, hi })));
  const at = new Array(shown.length).fill(null);
  for (const [i, j] of lcs(exp.map((x) => x.tk), heard.map((x) => x.tk))) if (at[exp[i].di] === null) at[exp[i].di] = heardWords[heard[j].hi].s;
  for (let di = 0; di < at.length; di++) if (at[di] === null) {
    let a = di - 1; while (a >= 0 && at[a] === null) a--;
    let b = di + 1; while (b < at.length && at[b] === null) b++;
    const ta = a >= 0 ? at[a] : 0.1, tb = b < at.length ? at[b] : dur - 0.3;
    at[di] = ta + ((tb - ta) * (di - a)) / (b - a);
  }
  return shown.map((w, i) => ({ w: curly(w), t: +at[i].toFixed(2) }));
}

// Clauses first (broken after punctuation), then balanced chunks of about 20 characters, never
// inside a run of capitalised words, and a lone short word rides with the chunk before it.
function chunk(ws) {
  const clauses = []; let cl = [];
  ws.forEach((w) => { cl.push(w); if (/[.,!?:;”]$/.test(w.w)) { clauses.push(cl); cl = []; } });
  if (cl.length) clauses.push(cl);
  const chunks = [];
  const txt = (a) => a.map((x) => x.w).join(" ");
  for (const c of clauses) {
    const len = txt(c).length, target = len / Math.max(1, Math.ceil(len / 21));
    const cap = (w, i) => i > 0 && /^[A-Z“"]/.test(w.w);
    let cur = [];
    c.forEach((w, i) => {
      const prev = cur[cur.length - 1];
      if (cur.length && txt(cur).length + 1 + w.w.length > target + 3 && !(prev && cap(prev, i - 1) && cap(w, i))) { chunks.push(cur); cur = []; }
      cur.push(w);
    });
    if (cur.length) chunks.push(cur);
  }
  for (let i = chunks.length - 1; i > 0; i--) if (chunks[i].length === 1 && txt(chunks[i - 1]).length + txt(chunks[i]).length < 26) { chunks[i - 1] = chunks[i - 1].concat(chunks[i]); chunks.splice(i, 1); }
  return chunks;
}

// An audio item whose picture is the video it came from (the footage format) shows no waveform over it, and
// that picture keeps its own "Video:" credit; every other released recording is drawn as a waveform and credited as audio.
export const showsWave = (it) => it.kind === "audio" && !it.onVideo;

// What a released recording shows over its waveform: the item's own label (the tape names the date), else
// the office alone.
export const waveLabel = (it, f) => (it.label ? it.label.slice(0, 90) : `Released recording: ${f.officeName}`.slice(0, 70));

// The captions of a released recording, on the clip's clock. A quoted line stays whole; a recording with
// more than a line's worth of words is chunked like narration, each caption handing over to the next.
export function recordingCaps(it) {
  const ws = it.capWords.map((w) => ({ w: w.w, t: +(it.at + w.t).toFixed(3) }));
  const parts = ws.length > 14 ? chunk(ws) : [ws];
  return parts.map((c, i) => ({ a: c[0].t - 0.15, b: i < parts.length - 1 ? parts[i + 1][0].t - 0.15 : it.at + it.dur, quote: true, words: c }));
}

// The video bitrate (kbit/s) that keeps an upload at 9.3 MB beside 128 kbit/s audio.
export const uploadBitrateK = (totalSeconds) => Math.floor((9.3 * 8 * 1024) / totalSeconds - 128);

// The line over the hook: the victims first (ep.clipKicker, from automation/clip-kickers.json),
// else the episode's title. Never caseTitle: it is usually the accused's name, and some carry a
// slug ("courtney-clenney-and-the-killing-of-christian-obumseli-in-mi", 2026-12-11).
export const kickerOf = (ep) => ep.clipKicker || ep.title;

// Every map in a planned picture, including the halves of a split and the lower part of a camera
// shot. A map is a satellite view, and a clip carries at most aerialMax of them.
export function countAerials(shots) {
  const n = (s) => (!s ? 0 : s.type === "map" ? 1 : n(s.top) + n(s.bottom));
  return shots.reduce((a, s) => a + n(s), 0);
}

// The frames a cover can be made from. makeCover knows three kinds (footage, document, aerial), so
// a page stands in as a document and a split or camera shot as footage. When the clip has none of
// the wanted kinds, the cover falls back to `fallback`, a frame of the finished clip, rather than
// calling makeCover with nothing to draw.
export function coverFrames(vis, kinds, fallback) {
  const slot = { footage: "footage", document: "document", aerial: "aerial", page: "document", split: "footage", camera: "footage" };
  const out = {};
  for (const k of kinds) {
    const vs = vis.filter((v) => v.kind === k && v.still);
    const v = k === "document" ? vs.find((x) => x.type === "doc" && x.hl?.length) || vs[0] : k === "aerial" ? vs.find((x) => /orbit/.test(x.file)) || vs[0] : vs[0];
    if (v && !out[slot[k]]) out[slot[k]] = v.still;
  }
  if (!Object.keys(out).length && fallback) out.footage = fallback;
  return out;
}

// A page turn: a shot flagged `turn` slides in over the one before it for TURN seconds. The turn is a
// join of the picture track only (the voice and the clip's clock are untouched): the shot before it
// is rendered TURN longer, and the two overlap that long, so every shot still starts at its own `a`.
export const TURN = 0.35;

/** The shots joined by turns, in runs: [[shot, turned shot, turned shot], [shot], ...]. A run is cut as one file. */
export function joinGroups(vis) {
  const groups = [];
  for (const v of vis) { if (v.turn && groups.length) groups[groups.length - 1].push(v); else groups.push([v]); }
  return groups;
}

/** The filter graph that turns a run of shots into one clip: input k is shot k; the last output is [x<n-1>]. */
export function turnFilter(group) {
  return group.slice(1).map((v, j) => `${j ? `[x${j}]` : "[0:v]"}[${j + 1}:v]xfade=transition=slideleft:duration=${TURN}:offset=${+(v.a - group[0].a).toFixed(3)}[x${j + 1}]`).join(";");
}

/**
 * The picture track the weekly reel uses: a pool of real shots for each piece (footage, document
 * pages, aerials) cut every two to three seconds. Returns shots without the end card; build adds
 * that. ctx: { material, places, endAt, aerialMax = 1 }. Items need `at` and `dur`.
 *
 * At most aerialMax shots are maps (2026-12-13): the weekly reel had run to six aerials of one
 * place on episodes with little else to show, which is the same picture over and over.
 */
export function defaultPicture(items, ctx) {
  const { material, places, endAt, aerialMax = 1 } = ctx;
  // The document a line with nothing of its own falls back on: the one the reel's narration matches
  // most, not the first found (Petito's hook opened over a Utah Supreme Court argument calendar, 2026-12-11).
  const docUse = new Map();
  for (const it of items) for (const m of it.cand?.docs || []) docUse.set(m.doc, (docUse.get(m.doc) || 0) + 1);
  if (items.some((it) => it.doc)) for (const it of items) if (it.doc) docUse.set(it.doc.doc, (docUse.get(it.doc.doc) || 0) + 1);
  const primaryDoc = [...material.documents].sort((x, y) => (docUse.get(y.id) || 0) - (docUse.get(x.id) || 0))[0] || null;
  const primaryPlace = places[0] || null;
  const video = material.footage.find((f) => f.kind === "video");
  // What stands in for a map once the aerial allowance is spent.
  const fallback = () => (primaryDoc ? { type: "title", doc: primaryDoc.id } : video ? { type: "footage", id: video.id } : { type: "dark" });

  // A list of shot makers for one piece, in the order they should come.
  const poolFor = (it) => {
    const pool = [];
    const c = it.cand || {};
    const vids = (c.footage || []).filter((f) => f.kind === "video").map((f) => f.id);
    if (it.kind === "beat") return [{ type: "dark" }];
    if (it.kind === "camera") return [{ type: "camera", src: it.src, bottom: it.bottom || { type: "dark" } }];
    if (it.kind === "audio") {
      if (video) pool.push({ type: "footage", id: video.id, dark: true }, { type: "footage", id: video.id, dark: true });
      else if (it.doc) pool.push({ type: "doc", doc: it.doc.doc, page: it.doc.page, hl: [[it.doc.from, it.doc.to]], dark: true });
      else if (primaryDoc) pool.push({ type: "title", doc: primaryDoc.id, dark: true });
      return pool;
    }
    for (const id of vids) pool.push({ type: "footage", id }, { type: "footage", id });
    for (const m of c.docs || []) pool.push({ type: "doc", doc: m.doc, page: m.page, hl: [], wide: true, range: [m.from, m.to] }, { type: "doc", doc: m.doc, page: m.page, hl: [[m.from, m.to]], range: [m.from, m.to] });
    for (const p of c.places || []) pool.push({ type: "map", place: p }, { type: "map", place: p });
    if (!pool.length || c.status) {
      if (primaryDoc) pool.push({ type: "title", doc: primaryDoc.id });
      if (primaryPlace) pool.push({ type: "map", place: primaryPlace.id });
      if (video) pool.push({ type: "footage", id: video.id });
    }
    return pool;
  };

  const vis = [];
  let maps = 0;
  items.forEach((it, k) => {
    const a = k === 0 ? 0 : it.at;
    const b = k < items.length - 1 ? items[k + 1].at : endAt;
    let pool = poolFor(it);
    if (!pool.length) pool = [fallback()];
    const single = it.kind === "beat" || it.kind === "camera";
    const n = single ? 1 : Math.max(1, Math.min(Math.ceil((b - a) / 3.0), Math.max(pool.length, Math.ceil((b - a) / 3.4))));
    const rest = pool.filter((s) => s.type !== "map");
    for (let i = 0; i < n; i++) {
      let s = pool[i % pool.length];
      if (s.type === "map" && maps >= aerialMax) s = rest.length ? rest[i % rest.length] : fallback();
      if (s.type === "map") maps++;
      const shot = { ...s, a: +(a + ((b - a) * i) / n).toFixed(3), dur: +((b - a) / n).toFixed(3), item: it.id };
      if (s.type === "camera") shot.srcAt = +(it.start + Math.max(0, a - it.at)).toFixed(3);
      vis.push(shot);
    }
  });
  // The first seconds belong to the released video when there is one (opening.mjs).
  return footageFirst(vis, video?.id);
}

/**
 * build({ draftDir, ep, items, material, places, hookText, prevCovers, say, outDir, picture, overlay, endStatus, kicker, aerialMax, coverKinds })
 *   items: in clip order.
 *     voice   { id, kind: "voice", text, start, end, words, cand }: cut from the draft's voice.wav
 *     audio   { id, kind: "audio", footageId, start, end, quote, capWords, mute? }: a released recording; mute is the spans captionRecording says to silence (a tone covers them)
 *     beat    { id, kind: "beat", dur }: silence, the bed plays
 *     camera  { id, kind: "camera", src, start, end, text, words, bottom? }: a piece of another
 *             file with its own audio, captioned and word-checked like voice
 *   outDir: where everything is written (default the draft's reel-real). The downloaded material
 *     is always read from the draft's reel-real/src.
 *   picture(items, ctx) -> Shot[]: what is on screen (default defaultPicture); the end card is added.
 *   overlay: extra fields for overlay.html, or a function (items, { endAt, total }) -> those fields once the items have `at` and `dur`: clock [{a, b, text, min, from}], clockBig, labels [{a, b, text}], part, bigWave, split {a, b, top, bottom}.
 *   hookLines: shrink the on-screen hook until it fits that many lines. coverHook: the cover's text when it differs from the on-screen hook (a series part carries its label there).
 *   coverFrame: { at, printed?, credit? } or (items, { endAt, total }) -> that: the moment of the finished clip the cover is made from when the clip has no frame of the wanted kinds (a tape: its waveform with a line of the recording), the words printed on it, and its credit.
 *   endStatus: a line on the end card. kicker: the hook's yellow line. coverKinds: restrict the cover's frames.
 */
export async function build({ draftDir, ep, items, material, places, hookText, prevCovers, say = console.log,
  outDir = join(draftDir, "reel-real"), picture = defaultPicture, overlay: extraOverlay = {}, endStatus = null, kicker = kickerOf(ep), aerialMax = 1, coverKinds = null, coverHook = hookText, hookLines = null, coverFrame = null }) {
  const REEL = outDir;
  const WORK = join(REEL, "work");
  const VOICE = join(draftDir, "voice.wav");
  const FILES = clipFiles(REEL);
  await mkdir(join(WORK, "aud"), { recursive: true });
  const fById = new Map(material.footage.map((f) => [f.id, f]));
  const srcOf = (f) => (f.external ? f.file : join(draftDir, "reel-real", "src", f.file));
  // A library clip's sound is its .wav; its mp4 has none.
  const soundOf = (f) => f.audioFile || srcOf(f);

  /* ---------------- audio timeline: each piece cut in its pauses, crossfaded 0.10 s */
  // Fades and overlaps fit inside the air each cut actually has (locate's headAir / tailAir): a
  // clone that leaves 0.08 s after a word gets a 0.07 s fade, not a 0.12 s one over the syllable.
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  for (const it of items) {
    it.fadeIn = it.headAir != null ? clamp(it.headAir - 0.005, 0.015, 0.06) : 0.06;
    it.fadeOut = it.tailAir != null ? clamp(it.tailAir - 0.005, 0.015, 0.12) : 0.12;
  }
  let t = 0.08;
  items.forEach((it, k) => {
    it.dur = it.kind === "beat" ? +it.dur.toFixed(3) : +(it.end - it.start).toFixed(3); it.at = +t.toFixed(3);
    const next = items[k + 1];
    // A beat has no sound to crossfade with.
    it.overlapNext = next && it.kind !== "beat" && next.kind !== "beat" ? Math.min(OVERLAP, it.fadeOut, next.fadeIn) : 0;
    t = it.at + it.dur - it.overlapNext;
  });
  const speechEnd = t;
  const endAt = +(speechEnd + 0.25).toFixed(3);
  const TOTAL = +(endAt + END_DUR).toFixed(3);
  // The picture is planned before any audio is cut: a plan that breaks a rule fails at once. The
  // satellite view appears at most aerialMax times in a clip, whoever planned the picture.
  const vis = picture(items, { material, places, endAt, total: TOTAL, aerialMax });
  const aerials = countAerials(vis);
  if (aerials > aerialMax) throw new Error(`the picture has ${aerials} aerial (map) shots, including split and camera halves; a clip may have ${aerialMax}`);
  vis.push({ type: "end", a: endAt, dur: +(TOTAL - endAt).toFixed(3), item: "end" });
  const pieces = [];
  for (const [k, it] of items.entries()) {
    if (it.kind === "beat") continue;
    const f = join(WORK, "aud", `${String(k).padStart(2, "0")}-${it.id}.wav`);
    const fades = `afade=t=in:st=0:d=${it.fadeIn.toFixed(3)},afade=t=out:st=${(it.dur - it.fadeOut).toFixed(3)}:d=${it.fadeOut.toFixed(3)}`;
    const src = it.kind === "voice" ? VOICE : it.kind === "camera" ? it.src : soundOf(fById.get(it.footageId));
    const recNorm = "highpass=f=90,lowpass=f=7000,loudnorm=I=-17:TP=-2";
    const chain = it.kind === "voice" ? `${VOICE_CHAIN},${fades}` : `${recNorm},${fades}`;
    // A released recording's private spans (an address, a telephone number: recording-captions.mjs)
    // are silenced and covered with a tone before anything else touches the sound.
    const mute = it.kind === "audio" ? muteFilter(it.mute || [], { pre: `asetpts=PTS-STARTPTS,${recNorm}`, post: fades }) : null;
    if (mute) ff(["-ss", it.start.toFixed(3), "-t", it.dur.toFixed(3), "-i", src, "-filter_complex", mute, "-map", "[o]", "-ac", "2", "-ar", "48000", f], `cut ${it.id}`);
    else ff(["-ss", it.start.toFixed(3), "-t", it.dur.toFixed(3), "-i", src, "-af", `asetpts=PTS-STARTPTS,${chain}`, "-ac", "2", "-ar", "48000", f], `cut ${it.id}`);
    pieces.push({ f, at: it.at, kind: it.kind });
  }
  // The narration alone, for the audit: the spoken pieces (the voice and a camera's own words) on the clip's clock.
  const vp = pieces.filter((p) => p.kind === "voice" || p.kind === "camera");
  ff([...vp.flatMap((p) => ["-i", p.f]), "-filter_complex", vp.map((p, k) => `[${k}:a]adelay=${Math.round(p.at * 1000)}|${Math.round(p.at * 1000)}[n${k}]`).join(";") + ";" +
    vp.map((_, k) => `[n${k}]`).join("") + `amix=inputs=${vp.length}:normalize=0:duration=longest,apad=whole_dur=${TOTAL}[a]`, "-map", "[a]", "-t", String(TOTAL), "-ar", "48000", join(WORK, "narration.wav")], "narration");
  const beds = await ensureBeds(ep.theme);
  const ducks = items.filter((it) => it.kind === "audio" || it.kind === "camera").map((it) => `between(t,${(it.at - 0.2).toFixed(2)},${(it.at + it.dur + 0.1).toFixed(2)})`);
  const duck = ducks.length ? `if(${ducks.join("+")},0.12,0.55)` : "0.55";
  const nb = pieces.length;
  const fl = pieces.map((p, k) => `[${k}:a]adelay=${Math.round(p.at * 1000)}|${Math.round(p.at * 1000)}[p${k}]`);
  fl.push(`[${nb}:a]atrim=0:${endAt + 0.6},asetpts=PTS-STARTPTS,volume='${duck}':eval=frame,afade=t=in:st=0:d=0.6,afade=t=out:st=${(endAt - 0.4).toFixed(2)}:d=0.9[bed]`);
  fl.push(`[${nb + 1}:a]atrim=0:${END_DUR + 0.6},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.3,afade=t=out:st=${(END_DUR - 1.2).toFixed(2)}:d=1.2,adelay=${Math.round((endAt - 0.15) * 1000)}|${Math.round((endAt - 0.15) * 1000)}[out]`);
  fl.push(`${pieces.map((_, k) => `[p${k}]`).join("")}[bed][out]amix=inputs=${nb + 2}:normalize=0:duration=longest,apad=whole_dur=${TOTAL},atrim=0:${TOTAL}[a]`);
  const MIX = join(WORK, "mix.wav");
  ff([...pieces.flatMap((p) => ["-i", p.f]), "-stream_loop", "-1", "-i", beds.bed, "-i", beds.outro, "-filter_complex", fl.join(";"), "-map", "[a]", "-c:a", "pcm_f32le", "-ar", "48000", "-ac", "2", join(WORK, "mix-raw.wav")], "mix");
  const lvl = master(join(WORK, "mix-raw.wav"), MIX);
  say(`  level: ${lvl.I} LUFS, true peak ${lvl.TP} dBTP (${lvl.passes} pass${lvl.passes === 1 ? "" : "es"})`);
  say(`  audio: ${items.length} pieces, speech to ${speechEnd.toFixed(1)} s, clip ${TOTAL.toFixed(1)} s`);

  /* ---------------- what is on screen under each piece */
  const SHOTS = join(WORK, "shots");
  await rm(SHOTS, { recursive: true, force: true });
  await mkdir(SHOTS, { recursive: true });
  const ctx = makeShotCtx({ material, work: WORK, srcRoot: join(draftDir, "reel-real"), items });
  const credits = ctx.credits;
  for (const [i, v] of vis.entries()) {
    v.file = join(SHOTS, `${String(i).padStart(2, "0")}-${v.type}.mp4`);
    // A shot the next one turns over runs TURN longer, under the turn.
    const under = vis[i + 1]?.turn ? TURN : 0;
    v.dur = +(v.dur + under).toFixed(3);
    await renderShot(v, i, ctx);
    v.dur = +(v.dur - under).toFixed(3);
  }
  // Audio items name their source over the waveform; their credit replaces the picture's.
  for (const it of items.filter(showsWave)) {
    const f = fById.get(it.footageId);
    for (const c of credits) if (c.a >= it.at - 0.01 && c.a < it.at + it.dur) c.text = `Audio: ${f.officeName}`;
  }
  const list = join(WORK, "shots.txt");
  const runs = [];
  for (const [gi, g] of joinGroups(vis).entries()) {
    if (g.length === 1) { runs.push(g[0].file); continue; }
    const turned = join(SHOTS, `turned-${String(gi).padStart(2, "0")}.mp4`);
    ff([...g.flatMap((v) => ["-i", v.file]), "-filter_complex", turnFilter(g), "-map", `[x${g.length - 1}]`, "-an", ...enc, turned], `page turns ${gi}`);
    runs.push(turned);
  }
  await writeFile(list, runs.map((f) => `file '${f.replace(/\\/g, "/")}'`).join("\n"));
  const BASE = join(WORK, "base.mp4");
  ff(["-f", "concat", "-safe", "0", "-i", list, ...enc, BASE], "concat");
  say(`  picture: ${vis.length} shots (${vis.filter((v) => v.kind === "footage").length} footage, ${vis.filter((v) => v.kind === "document").length} document, ${vis.filter((v) => v.kind === "aerial").length} aerial)`);

  /* ---------------- captions, credits, waveform, overlay */
  const caps = [];
  for (const it of items) {
    if (it.kind === "beat" || (it.kind === "camera" && !it.text)) continue;
    if (it.kind === "audio") { caps.push(...recordingCaps(it)); continue; }
    const ws = timed(it.text, it.words, it.dur).map((w) => ({ ...w, t: +(it.at + w.t).toFixed(3) }));
    for (const c of chunk(ws)) caps.push({ a: c[0].t - 0.06, b: 0, words: c });
  }
  caps.forEach((c, i) => { if (!c.quote) c.b = i < caps.length - 1 ? Math.min(caps[i + 1].a, c.words[c.words.length - 1].t + 1.4) : c.words[c.words.length - 1].t + 1.2; });
  const waves = items.filter(showsWave).map((it) => {
    const f = fById.get(it.footageId);
    const r = spawnSync("ffmpeg", ["-v", "error", "-ss", String(it.start), "-t", String(it.dur), "-i", soundOf(f), "-ac", "1", "-ar", "12000", "-f", "s16le", "-"], { maxBuffer: 64e6, windowsHide: true });
    const s = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 2));
    const per = 12000 / FPS, env = [];
    for (let i = 0; i < s.length; i += per) { let acc = 0; for (let j = i; j < Math.min(s.length, i + per); j++) acc += s[j] * s[j]; env.push(Math.sqrt(acc / per) / 32768); }
    const peak = Math.max(...env) || 1;
    return { a: it.at, b: it.at + it.dur, fps: FPS, env: env.map((v) => +Math.pow(v / peak, 0.7).toFixed(3)), label: waveLabel(it, f) };
  });
  const overlay = { hook: hookText ? { a: 0, b: Math.min(3.6, items[0].dur + 0.4), kicker, text: hookText, ...(hookLines ? { maxLines: hookLines } : {}) } : null, caps, credits, waves, end: [endAt, TOTAL + 1], logo: pathToFileURL(join(ROOT, "images", "logo.png")).href, title: ep.title, ...(typeof extraOverlay === "function" ? extraOverlay(items, { endAt, total: TOTAL }) : extraOverlay) };
  if (endStatus) overlay.endStatus = endStatus;
  await writeFile(join(WORK, "overlay.json"), JSON.stringify(overlay, null, 1));
  const OV = join(WORK, "ov");
  await rm(OV, { recursive: true, force: true });
  await mkdir(OV, { recursive: true });
  const { chromium } = await import(pathToFileURL(PW).href);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    await page.addInitScript((d) => { window.OVERLAY = d; }, overlay);
    await page.goto(pathToFileURL(join(here, "overlay.html")).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => window.READY === true);
    for (let f = 0; f < frames(TOTAL); f++) {
      await page.evaluate((tt) => window.setT(tt), f / FPS);
      await page.screenshot({ path: join(OV, `${String(f).padStart(5, "0")}.png`), omitBackground: true });
    }
  } finally { await browser.close(); }

  /* ---------------- compose, upload copy, stills, cover */
  const OUT = join(REEL, FILES.video);
  ff(["-i", BASE, "-framerate", String(FPS), "-i", join(OV, "%05d.png"), "-i", MIX, "-filter_complex", "[0:v][1:v]overlay=0:0:format=auto,format=yuv420p[v]", "-map", "[v]", "-map", "2:a",
    "-t", String(TOTAL), "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", OUT], "compose");
  await rm(OV, { recursive: true, force: true });
  const UP = join(REEL, FILES.upload);
  const vk = uploadBitrateK(TOTAL);
  ff(["-i", OUT, "-c:v", "libx264", "-preset", "slow", "-b:v", `${vk}k`, "-maxrate", `${Math.round(vk * 1.5)}k`, "-bufsize", `${vk * 2}k`, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", UP], "upload copy");
  const kinds = coverKinds || ["footage", "document", "aerial"];
  const stills = [["still-1-hook.jpg", 1.2]];
  for (const k of kinds) { const v = vis.find((x) => x.kind === k && x.a > 1.5) || vis.find((x) => x.kind === k); if (v) stills.push([`still-${stills.length + 1}-${k}.jpg`, v.a + v.dur * (k === "document" ? 0.9 : 0.5)]); }
  for (const v of vis.filter((x) => x.kind && x.a > 1.5)) { if (stills.length >= 4) break; const at = v.a + v.dur / 2; if (stills.every(([, s]) => Math.abs(s - at) > 4)) stills.push([`still-${stills.length + 1}-${v.kind}.jpg`, at]); }
  for (const [n, at] of stills) ff(["-ss", at.toFixed(2), "-i", OUT, "-frames:v", "1", "-q:v", "2", join(REEL, n)], n);
  // The cover: the strongest frame of each kind (footage: the sharpest take; document: a close
  // highlight at its end; aerial: an orbit) and the hook.
  const cf = typeof coverFrame === "function" ? coverFrame(items, { endAt, total: TOTAL }) : coverFrame;
  const frameSrc = coverFrames(vis, kinds, { file: OUT, at: 1.2, ...(cf ? { at: cf.at, ...(cf.printed ? { printed: cf.printed } : {}) } : {}) });
  const primaryPlace = places[0] || null;
  const cover = await makeCover({ reelDir: REEL, work: WORK, frames: frameSrc, hook: coverHook, prev: prevCovers, say,
    lines: items.filter((it) => it.kind === "voice").map((it) => it.text),
    sources: { ...coverSources({ documents: coverDocs(material.documents, frameSrc.document), footage: material.footage, place: primaryPlace }), ...(cf?.credit ? { footage: cf.credit } : {}) } });
  const timeline = { total: TOTAL, endAt, hook: overlay.hook ? { text: overlay.hook.text, from: overlay.hook.a, to: overlay.hook.b } : null, items: items.map((it) => ({ id: it.id, kind: it.kind, at: it.at, dur: it.dur, srcStart: it.start ?? null, srcEnd: it.end ?? null, text: it.text || it.quote || null, firstWord: it.words?.[0]?.s ?? null, lastWord: it.words?.length ? it.words[it.words.length - 1].e : null, footageId: it.footageId || null, src: it.kind === "camera" ? it.src : null })),
    shots: vis.map(({ type, kind, a, dur, item }) => ({ type, kind, a, dur, item })) };
  await writeFile(join(WORK, "timeline.json"), JSON.stringify(timeline, null, 2));
  const mb = async (f) => +((await stat(f)).size / 1048576).toFixed(2);
  return { seconds: TOTAL, endAt, mb: await mb(OUT), uploadMb: await mb(UP), stills: stills.map(([n]) => n), cover, shots: vis.length, timeline, outDir: REEL, credits: [...new Set(credits.map((c) => c.text))] };
}
