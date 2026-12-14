// Cuts the reel: narration from the audited voice track, the released recordings where the
// script quotes them, and a picture track of real material that changes every two to three
// seconds, with the script's words as captions, a credit for whatever is on screen, and the
// end card. Writes reel.mp4, reel-upload.mp4 (under 10 MB), stills, cover.jpg and the
// timeline the reel audit reads.
import { writeFile, mkdir, rm, stat, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { VOICE_CHAIN, ensureBeds } from "../episode-music.mjs";
import { tokens } from "../audio-compare.mjs";
import { shotsFor, PW } from "./places.mjs";
import { takes } from "./footage.mjs";
import { makeCover, coverSources, coverDocs } from "./cover.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");
export const FPS = 30;
const OVERLAP = 0.10;
const END_DUR = 3.4;
const CREDIT_MAP = "Imagery: USGS / USDA NAIP. Map data © OpenStreetMap contributors";

const ff = (a, label) => { const r = spawnSync("ffmpeg", ["-y", "-v", "error", ...a], { encoding: "utf8", windowsHide: true, maxBuffer: 256e6 }); if (r.status !== 0) throw new Error(`${label}: ${(r.stderr || "").slice(-800)}`); return r; };
const enc = ["-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p", "-r", String(FPS)];
const frames = (d) => Math.round(d * FPS);

const GRADE = "eq=contrast=1.12:saturation=0.72:brightness=-0.035,unsharp=5:5:0.8,noise=alls=7:allf=t+u,vignette=PI/4.2";
const DARK = "eq=contrast=1.18:saturation=0.35:brightness=-0.13,unsharp=5:5:0.7,noise=alls=9:allf=t+u,vignette=PI/3.6";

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

/**
 * build({ draftDir, ep, items, material, places, hookText, prevCovers, say })
 *   items: in reel order. Voice: { id, kind: "voice", text, start, end, words, cand }.
 *          Recording: { id, kind: "audio", footageId, start, end, quote, capWords }.
 */
// The line over the hook: the episode's title. Never the case title, which is usually the
// accused's name ("Scott Peterson" over the Laci reel, 2026-12-13; Cory's rule since 12-12 is that
// a lead names the victims or the place), and never a slug (Miami and Bradley carried
// "courtney-clenney-and-the-killing-of-christian-obumseli-in-mi" as caseTitle, 2026-12-11).
export const kickerOf = (ep) => ep.title;

export async function build({ draftDir, ep, items, material, places, hookText, prevCovers, say = console.log }) {
  const REEL = join(draftDir, "reel-real");
  const WORK = join(REEL, "work");
  const VOICE = join(draftDir, "voice.wav");
  await mkdir(join(WORK, "aud"), { recursive: true });
  const fById = new Map(material.footage.map((f) => [f.id, f]));
  const dById = new Map(material.documents.map((d) => [d.id, d]));
  const srcOf = (f) => (f.external ? f.file : join(REEL, "src", f.file));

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
    it.dur = +(it.end - it.start).toFixed(3); it.at = +t.toFixed(3);
    const next = items[k + 1];
    it.overlapNext = next ? Math.min(OVERLAP, it.fadeOut, next.fadeIn) : 0;
    t = it.at + it.dur - it.overlapNext;
  });
  const speechEnd = t;
  const endAt = +(speechEnd + 0.25).toFixed(3);
  const TOTAL = +(endAt + END_DUR).toFixed(3);
  const pieces = [];
  for (const [k, it] of items.entries()) {
    const f = join(WORK, "aud", `${String(k).padStart(2, "0")}-${it.id}.wav`);
    const fades = `afade=t=in:st=0:d=${it.fadeIn.toFixed(3)},afade=t=out:st=${(it.dur - it.fadeOut).toFixed(3)}:d=${it.fadeOut.toFixed(3)}`;
    const src = it.kind === "voice" ? VOICE : srcOf(fById.get(it.footageId));
    const chain = it.kind === "voice" ? `${VOICE_CHAIN},${fades}` : `highpass=f=90,lowpass=f=7000,loudnorm=I=-17:TP=-2,${fades}`;
    ff(["-ss", it.start.toFixed(3), "-t", it.dur.toFixed(3), "-i", src, "-af", `asetpts=PTS-STARTPTS,${chain}`, "-ac", "2", "-ar", "48000", f], `cut ${it.id}`);
    pieces.push({ f, at: it.at, kind: it.kind });
  }
  // The narration alone, for the audit: the voice pieces on the reel's clock.
  const vp = pieces.filter((p) => p.kind === "voice");
  ff([...vp.flatMap((p) => ["-i", p.f]), "-filter_complex", vp.map((p, k) => `[${k}:a]adelay=${Math.round(p.at * 1000)}|${Math.round(p.at * 1000)}[n${k}]`).join(";") + ";" +
    vp.map((_, k) => `[n${k}]`).join("") + `amix=inputs=${vp.length}:normalize=0:duration=longest,apad=whole_dur=${TOTAL}[a]`, "-map", "[a]", "-t", String(TOTAL), "-ar", "48000", join(WORK, "narration.wav")], "narration");
  const beds = await ensureBeds(ep.theme);
  const ducks = items.filter((it) => it.kind === "audio").map((it) => `between(t,${(it.at - 0.2).toFixed(2)},${(it.at + it.dur + 0.1).toFixed(2)})`);
  const duck = ducks.length ? `if(${ducks.join("+")},0.12,0.55)` : "0.55";
  const nb = pieces.length;
  const fl = pieces.map((p, k) => `[${k}:a]adelay=${Math.round(p.at * 1000)}|${Math.round(p.at * 1000)}[p${k}]`);
  fl.push(`[${nb}:a]atrim=0:${endAt + 0.6},asetpts=PTS-STARTPTS,volume='${duck}':eval=frame,afade=t=in:st=0:d=0.6,afade=t=out:st=${(endAt - 0.4).toFixed(2)}:d=0.9[bed]`);
  fl.push(`[${nb + 1}:a]atrim=0:${END_DUR + 0.6},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.3,afade=t=out:st=${(END_DUR - 1.2).toFixed(2)}:d=1.2,adelay=${Math.round((endAt - 0.15) * 1000)}|${Math.round((endAt - 0.15) * 1000)}[out]`);
  fl.push(`${pieces.map((_, k) => `[p${k}]`).join("")}[bed][out]amix=inputs=${nb + 2}:normalize=0:duration=longest,apad=whole_dur=${TOTAL},atrim=0:${TOTAL},loudnorm=I=-14:TP=-1.5:LRA=11[a]`);
  const MIX = join(WORK, "mix.wav");
  ff([...pieces.flatMap((p) => ["-i", p.f]), "-stream_loop", "-1", "-i", beds.bed, "-i", beds.outro, "-filter_complex", fl.join(";"), "-map", "[a]", "-ar", "48000", "-ac", "2", MIX], "mix");
  say(`  audio: ${items.length} pieces, speech to ${speechEnd.toFixed(1)} s, reel ${TOTAL.toFixed(1)} s`);

  /* ---------------- what is on screen under each piece */
  // Footage takes, document pages, map clips: prepared once.
  const takeCache = new Map();
  const takesFor = (id) => { if (!takeCache.has(id)) takeCache.set(id, takes(fById.get(id), WORK)); return takeCache.get(id); };
  const pageImg = (d, page) => {
    const png = join(d.dir, `page${page}.png`);
    if (!existsSync(png)) { const r = spawnSync("python", ["-I", join(here, "docs.py"), "render", srcOf(d), d.dir, String(page)], { encoding: "utf8", windowsHide: true }); if (r.status !== 0) throw new Error(`page ${page}: ${r.stderr}`); }
    return png;
  };
  const docWords = (d, page) => d.wordsByPage[String(page)].words;
  const box = (d, page, a, b) => { const ws = docWords(d, page).slice(a, b + 1); return { x0: Math.min(...ws.map((w) => w[0])), x1: Math.max(...ws.map((w) => w[2])), y0: Math.min(...ws.map((w) => w[1])), y1: Math.max(...ws.map((w) => w[3])) }; };
  // Camera on a highlight: about 780 px down the frame, clear of the hook and the captions.
  const camOn = (d, page, a, b, mul = 1, dx = 0) => {
    const bx = box(d, page, a, b);
    const sc = Math.max(0.34, Math.min(0.85, 880 / Math.max(200, bx.x1 - bx.x0))) * mul;
    return [(bx.x0 + bx.x1) / 2 + dx, (bx.y0 + bx.y1) / 2 + (960 - 780) / sc, +sc.toFixed(3)];
  };
  // The document's own title on its first page, for lines about where the case stands.
  const titleRange = (d) => {
    const ws = docWords(d, 1);
    const want = tokens(d.title);
    let best = null;
    for (let i = 0; i < ws.length; i++) {
      let k = 0, j = i;
      while (j < ws.length && k < want.length && tokens(ws[j][4]).join(" ") === want[k]) { j++; k++; }
      if (k === want.length && k) { best = [i, j - 1]; break; }
    }
    return best || [0, Math.min(ws.length - 1, 6)];
  };
  const mapUse = new Map();
  const mapSeg = (placeId) => {
    const order = ["approach", "orbit", "rise"].map((m) => [`${placeId}-${m}`, m]);
    const k = mapUse.get(placeId) || 0; mapUse.set(placeId, k + 1);
    const [clip, m] = order[k % 3]; const secs = m === "rise" ? 4.2 : 3.4; const half = k >= 3;
    return { clip, from: half ? secs / 2 : 0, to: half ? secs : Math.min(secs, secs * 0.6 + 0.4) };
  };
  // The document a line with nothing of its own falls back on: the one the reel's narration matches
  // most, not the first found (Petito's hook opened over a Utah Supreme Court argument calendar, 2026-12-11).
  const docUse = new Map();
  for (const it of items) for (const m of it.cand?.docs || []) docUse.set(m.doc, (docUse.get(m.doc) || 0) + 1);
  if (items.some((it) => it.doc)) for (const it of items) if (it.doc) docUse.set(it.doc.doc, (docUse.get(it.doc.doc) || 0) + 1);
  const primaryDoc = [...material.documents].sort((x, y) => (docUse.get(y.id) || 0) - (docUse.get(x.id) || 0))[0] || null;
  const primaryPlace = places[0] || null;
  const fUse = new Map();
  const VARIANTS = [{ z: [1.0, 1.07], c: [0.5, 0.5] }, { z: [1.35, 1.48], c: [0.5, 0.45] }, { z: [1.6, 1.75], c: [0.5, 0.4] }];

  // A list of shot makers for one piece, in the order they should come.
  const poolFor = (it) => {
    const pool = [];
    const c = it.cand || {};
    const vids = (c.footage || []).filter((f) => f.kind === "video").map((f) => f.id);
    if (it.kind === "audio") {
      const v = material.footage.find((f) => f.kind === "video");
      if (v) pool.push({ type: "footage", id: v.id, dark: true }, { type: "footage", id: v.id, dark: true });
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
      const v = material.footage.find((f) => f.kind === "video");
      if (v) pool.push({ type: "footage", id: v.id });
    }
    return pool;
  };

  const vis = [];
  items.forEach((it, k) => {
    const a = k === 0 ? 0 : it.at;
    const b = k < items.length - 1 ? items[k + 1].at : endAt;
    const pool = poolFor(it);
    const n = Math.max(1, Math.min(Math.ceil((b - a) / 3.0), Math.max(pool.length, Math.ceil((b - a) / 3.4))));
    for (let i = 0; i < n; i++) vis.push({ ...pool[i % pool.length], a: +(a + ((b - a) * i) / n).toFixed(3), dur: +((b - a) / n).toFixed(3), item: it.id });
  });
  vis.push({ type: "end", a: endAt, dur: +(TOTAL - endAt).toFixed(3), item: "end" });

  const SHOTS = join(WORK, "shots");
  await rm(SHOTS, { recursive: true, force: true });
  await mkdir(SHOTS, { recursive: true });
  const credits = [];
  // The sentence heard under a shot: the cover may use it when the hook cannot go over that picture.
  const lineOf = (v) => items.find((it) => it.id === v.item)?.text || null;
  for (const [i, v] of vis.entries()) {
    const out = join(SHOTS, `${String(i).padStart(2, "0")}-${v.type}.mp4`); v.file = out;
    const n = frames(v.dur);
    if (v.type === "footage") {
      const f = fById.get(v.id), tk = takesFor(v.id);
      if (!tk.length) throw new Error(`no clean frames in ${f.file}`);
      const u = fUse.get(v.id) || 0; fUse.set(v.id, u + 1);
      const take = tk[u % tk.length], va = VARIANTS[u % VARIANTS.length];
      const at = Math.max(0, Math.min(take.secs - v.dur, (u * 0.35) % Math.max(0.01, take.secs - v.dur)));
      const zx = `${va.z[0]}+(${(va.z[1] - va.z[0]).toFixed(3)})*on/${n}`;
      ff(["-ss", at.toFixed(3), "-i", take.file, "-vf", `tpad=stop_mode=clone:stop_duration=4,zoompan=z='${zx}':x='max(0,min(iw-iw/zoom,${va.c[0]}*iw-iw/zoom/2))':y='max(0,min(ih-ih/zoom,${va.c[1]}*ih-ih/zoom/2))':d=1:s=1080x1920:fps=${FPS},${v.dark ? DARK : GRADE},trim=end_frame=${n},setpts=PTS-STARTPTS`,
        "-an", "-frames:v", String(n), ...enc, out], `footage shot ${i}`);
      v.kind = "footage"; v.still = { file: take.file, at: Math.min(take.secs - 0.1, at + v.dur / 2), line: lineOf(v) };
      credits.push({ a: v.a, b: v.a + v.dur, text: `Video: ${f.officeName}${f.label ? `. ${f.label}` : ""}`.slice(0, 120) });
    } else if (v.type === "doc" || v.type === "title") {
      const d = dById.get(v.doc);
      const page = v.type === "title" ? 1 : v.page;
      const [ra, rb] = v.type === "title" ? titleRange(d) : v.range || v.hl[0];
      const A = camOn(d, page, ra, rb, v.wide ? 0.78 : v.type === "title" ? 0.7 : 1);
      const B = camOn(d, page, ra, rb, v.wide ? 0.86 : v.type === "title" ? 0.8 : 1.14, v.wide ? 0 : -40);
      const spec = join(WORK, `spec-${i}.json`);
      await writeFile(spec, JSON.stringify({ words: join(d.dir, "words.json"), image: pageImg(d, page), page, dur: v.dur, out, frames: join(WORK, "docframes", String(i)),
        camA: A, camB: B, hl: v.type === "title" ? [[ra, rb]] : v.hl, hlStart: v.type === "title" ? 0.35 : 0.15, hlDur: Math.min(1.8, v.dur * 0.6) }));
      const r = spawnSync("python", ["-I", join(here, "docs.py"), "shot", spec], { encoding: "utf8", windowsHide: true });
      if (r.status !== 0) throw new Error(`document shot ${i}: ${(r.stderr || "").slice(-500)}`);
      await rm(join(WORK, "docframes", String(i)), { recursive: true, force: true });
      if (v.dark) { const tmp = out.replace(/\.mp4$/, "-d.mp4"); ff(["-i", out, "-vf", "eq=brightness=-0.16:saturation=0.5", ...enc, tmp], "darken"); await rm(out); await rename(tmp, out); }
      v.kind = "document"; v.still = { file: out, at: Math.max(0, v.dur - 0.25), words: join(d.dir, "words.json"), page, line: lineOf(v) };
      credits.push({ a: v.a, b: v.a + v.dur, text: `${d.title}. ${d.officeName}`.slice(0, 120) });
    } else if (v.type === "map") {
      const seg = mapSeg(v.place);
      const f = (v.dur / (seg.to - seg.from)).toFixed(4);
      ff(["-ss", String(seg.from), "-t", String(seg.to - seg.from), "-i", join(WORK, "map", `${seg.clip}.mp4`), "-vf", `setpts=${f}*(PTS-STARTPTS),fps=${FPS},noise=alls=5:allf=t+u,tpad=stop_mode=clone:stop_duration=2`, "-frames:v", String(n), "-an", ...enc, out], `map shot ${i}`);
      v.kind = "aerial"; v.still = { file: out, at: v.dur / 2, line: lineOf(v) };
      credits.push({ a: v.a, b: v.a + v.dur, text: CREDIT_MAP });
    } else {
      ff(["-f", "lavfi", "-i", `color=c=0x050505:s=1080x1920:r=${FPS}`, "-vf", "noise=alls=6:allf=t+u", "-frames:v", String(n), ...enc, out], "end");
    }
  }
  // Audio items name their source over the waveform; their credit replaces the picture's.
  for (const it of items.filter((x) => x.kind === "audio")) {
    const f = fById.get(it.footageId);
    for (const c of credits) if (c.a >= it.at - 0.01 && c.a < it.at + it.dur) c.text = `Audio: ${f.officeName}`;
  }
  const list = join(WORK, "shots.txt");
  await writeFile(list, vis.map((v) => `file '${v.file.replace(/\\/g, "/")}'`).join("\n"));
  const BASE = join(WORK, "base.mp4");
  ff(["-f", "concat", "-safe", "0", "-i", list, ...enc, BASE], "concat");
  say(`  picture: ${vis.length} shots (${vis.filter((v) => v.kind === "footage").length} footage, ${vis.filter((v) => v.kind === "document").length} document, ${vis.filter((v) => v.kind === "aerial").length} aerial)`);

  /* ---------------- captions, credits, waveform, overlay */
  const caps = [];
  for (const it of items) {
    if (it.kind === "audio") { const ws = it.capWords.map((w) => ({ w: w.w, t: +(it.at + w.t).toFixed(3) })); caps.push({ a: ws[0].t - 0.15, b: it.at + it.dur, quote: true, words: ws }); continue; }
    const ws = timed(it.text, it.words, it.dur).map((w) => ({ ...w, t: +(it.at + w.t).toFixed(3) }));
    for (const c of chunk(ws)) caps.push({ a: c[0].t - 0.06, b: 0, words: c });
  }
  caps.forEach((c, i) => { if (!c.quote) c.b = i < caps.length - 1 ? Math.min(caps[i + 1].a, c.words[c.words.length - 1].t + 1.4) : c.words[c.words.length - 1].t + 1.2; });
  const waves = items.filter((it) => it.kind === "audio").map((it) => {
    const f = fById.get(it.footageId);
    const r = spawnSync("ffmpeg", ["-v", "error", "-ss", String(it.start), "-t", String(it.dur), "-i", srcOf(f), "-ac", "1", "-ar", "12000", "-f", "s16le", "-"], { maxBuffer: 64e6, windowsHide: true });
    const s = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 2));
    const per = 12000 / FPS, env = [];
    for (let i = 0; i < s.length; i += per) { let acc = 0; for (let j = i; j < Math.min(s.length, i + per); j++) acc += s[j] * s[j]; env.push(Math.sqrt(acc / per) / 32768); }
    const peak = Math.max(...env) || 1;
    return { a: it.at, b: it.at + it.dur, fps: FPS, env: env.map((v) => +Math.pow(v / peak, 0.7).toFixed(3)), label: `Released recording: ${f.officeName}`.slice(0, 70) };
  });
  const overlay = { hook: { a: 0, b: Math.min(3.6, items[0].dur + 0.4), kicker: kickerOf(ep), text: hookText }, caps, credits, waves, end: [endAt, TOTAL + 1], logo: pathToFileURL(join(ROOT, "images", "logo.png")).href, title: ep.title };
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
  const OUT = join(REEL, "reel.mp4");
  ff(["-i", BASE, "-framerate", String(FPS), "-i", join(OV, "%05d.png"), "-i", MIX, "-filter_complex", "[0:v][1:v]overlay=0:0:format=auto,format=yuv420p[v]", "-map", "[v]", "-map", "2:a",
    "-t", String(TOTAL), "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", OUT], "compose");
  await rm(OV, { recursive: true, force: true });
  const UP = join(REEL, "reel-upload.mp4");
  const vk = Math.floor((9.3 * 8 * 1024) / TOTAL - 128);
  ff(["-i", OUT, "-c:v", "libx264", "-preset", "slow", "-b:v", `${vk}k`, "-maxrate", `${Math.round(vk * 1.5)}k`, "-bufsize", `${vk * 2}k`, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", UP], "upload copy");
  const kinds = ["footage", "document", "aerial"];
  const stills = [["still-1-hook.jpg", 1.2]];
  for (const k of kinds) { const v = vis.find((x) => x.kind === k && x.a > 1.5) || vis.find((x) => x.kind === k); if (v) stills.push([`still-${stills.length + 1}-${k}.jpg`, v.a + v.dur * (k === "document" ? 0.9 : 0.5)]); }
  for (const v of vis.filter((x) => x.kind && x.a > 1.5)) { if (stills.length >= 4) break; const at = v.a + v.dur / 2; if (stills.every(([, s]) => Math.abs(s - at) > 4)) stills.push([`still-${stills.length + 1}-${v.kind}.jpg`, at]); }
  for (const [n, at] of stills) ff(["-ss", at.toFixed(2), "-i", OUT, "-frames:v", "1", "-q:v", "2", join(REEL, n)], n);
  // The cover: the strongest frame of each kind (footage: the sharpest take; document: a close
  // highlight at its end; aerial: an orbit) and the hook.
  const pickStill = (k) => { const vs = vis.filter((v) => v.kind === k); const v = k === "document" ? vs.find((x) => x.type === "doc" && x.hl?.length) || vs[0] : k === "aerial" ? vs.find((x) => /orbit/.test(x.file)) || vs[0] : vs[0]; return v?.still || null; };
  const frameSrc = Object.fromEntries(kinds.map((k) => [k, pickStill(k)]).filter(([, v]) => v));
  const cover = await makeCover({ reelDir: REEL, work: WORK, frames: frameSrc, hook: hookText, prev: prevCovers, say,
    lines: items.filter((it) => it.kind === "voice").map((it) => it.text),
    sources: coverSources({ documents: coverDocs(material.documents, frameSrc.document), footage: material.footage, place: primaryPlace }) });
  const timeline = { total: TOTAL, endAt, items: items.map((it) => ({ id: it.id, kind: it.kind, at: it.at, dur: it.dur, srcStart: it.start, srcEnd: it.end, text: it.text || it.quote, firstWord: it.words?.[0]?.s ?? null, lastWord: it.words?.length ? it.words[it.words.length - 1].e : null, footageId: it.footageId || null })),
    shots: vis.map(({ type, kind, a, dur, item }) => ({ type, kind, a, dur, item })) };
  await writeFile(join(WORK, "timeline.json"), JSON.stringify(timeline, null, 2));
  const mb = async (f) => +((await stat(f)).size / 1048576).toFixed(2);
  return { seconds: TOTAL, endAt, mb: await mb(OUT), uploadMb: await mb(UP), stills: stills.map(([n]) => n), cover, shots: vis.length, timeline, credits: [...new Set(credits.map((c) => c.text))] };
}

