// The picture track's shot renderers, shared by the weekly reel and the short-video formats.
// build.mjs decides what is on screen when; this turns one shot description into a 1080x1920
// mp4 of exactly its length. Shot types:
//   footage  a clean take of released footage, slowly pushed in; or, with srcAt, the footage's own
//            frames from srcAt for the shot's length (a short-video piece whose sound is playing)
//   doc      a page of a court document with the narrated words highlighted
//   title    a document's own title page
//   map      a clip of the aerial map render
//   dark     near-black with grain (also the end card's background)
//   page     a whole page fit to width with a slow drift and an optional highlight box
//   split    two shots, each 1080x960, one above the other
//   camera   a piece of another video file filling the top 1080x1056, a second shot below it
import { writeFile, rm, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { tokens } from "../audio-compare.mjs";
import { takes, rangeTake } from "./footage.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const FPS = 30;
export const CREDIT_MAP = "Imagery: USGS / USDA NAIP. Map data © OpenStreetMap contributors, OpenFreeMap";
export const W = 1080, H = 1920;
export const CAMERA_H = 1056;

export const ff = (a, label) => { const r = spawnSync("ffmpeg", ["-y", "-v", "error", ...a], { encoding: "utf8", windowsHide: true, maxBuffer: 256e6 }); if (r.status !== 0) throw new Error(`${label}: ${(r.stderr || "").slice(-800)}`); return r; };
export const enc = ["-c:v", "libx264", "-preset", "medium", "-crf", "15", "-pix_fmt", "yuv420p", "-r", String(FPS)];
export const frames = (d) => Math.round(d * FPS);

const GRADE = "eq=contrast=1.12:saturation=0.72:brightness=-0.035,unsharp=5:5:0.8,noise=alls=7:allf=t+u,vignette=PI/4.2";
const DARK = "eq=contrast=1.18:saturation=0.35:brightness=-0.13,unsharp=5:5:0.7,noise=alls=9:allf=t+u,vignette=PI/3.6";
const VARIANTS = [{ z: [1.0, 1.07], c: [0.5, 0.5] }, { z: [1.35, 1.48], c: [0.5, 0.45] }, { z: [1.6, 1.75], c: [0.5, 0.4] }];

/**
 * Footage is rendered from a copy with every face blurred (faces.py) unless it carries an explicit
 * faces: "keep", which is only ever set by hand. A missing, misspelled or any other value blurs
 * (R66), the weekly reel's footage included. Throws when faces.py cannot run (exit 2: the YuNet
 * model or OpenCV is missing, or the model's hash is wrong), so the clip holds and nothing with
 * faces in it is rendered; there is no fallback to the unblurred take. run is for tests.
 */
export function facesBlurred(item, work, { srcRoot = join(work, ".."), run = spawnSync } = {}) {
  if (!item || item.faces === "keep") return item;
  const src = item.external ? item.file : join(srcRoot, "src", item.file);
  const out = join(work, `blur-${String(item.id || basename(item.file)).replace(/\W+/g, "-").slice(0, 40)}.mp4`);
  if (!existsSync(out)) {
    const r = run("python", ["-I", join(here, "faces.py"), "blur", src, out], { encoding: "utf8", windowsHide: true, maxBuffer: 64e6 });
    if (r.status !== 0) throw new Error(`faces.py ${r.status === 2 ? "cannot run" : "failed"} on ${item.id || item.file}: ${(r.stderr || "").trim().slice(-300)}`);
  }
  return { ...item, external: true, file: out };
}

/**
 * The helpers every shot of one clip shares: the footage takes (prepared once), page images,
 * the document camera, the map segment rotation and the running credits. Nothing here writes
 * outside `work`; `srcRoot` is where the downloaded material lives.
 */
// blur and rangeTake are for tests.
export function makeShotCtx({ material, work, srcRoot, items = [], blur = facesBlurred, rangeTake: ranged = rangeTake }) {
  const fById = new Map(material.footage.map((f) => [f.id, f]));
  const dById = new Map(material.documents.map((d) => [d.id, d]));
  const srcOf = (f) => (f.external ? f.file : join(srcRoot, "src", f.file));
  const takeCache = new Map();
  const takesFor = (id) => { if (!takeCache.has(id)) takeCache.set(id, takes(blur(fById.get(id), work, { srcRoot }), work, srcRoot)); return takeCache.get(id); };
  // A piece of footage from its own start, through the same faces step as every take.
  const rangeFor = (id, from, dur) => ranged(blur(fById.get(id), work, { srcRoot }), work, from, dur, srcRoot);
  // covered: the page with personal identifiers (date of birth, Social Security number) blacked out, for a shot that shows the whole page.
  const pageImg = (d, page, covered = false) => {
    const png = join(d.dir, covered ? `page${page}-covered.png` : `page${page}.png`);
    if (!existsSync(png)) { const r = spawnSync("python", ["-I", join(here, "docs.py"), "render", srcOf(d), d.dir, String(page), ...(covered ? ["covered"] : [])], { encoding: "utf8", windowsHide: true }); if (r.status !== 0) throw new Error(`page ${page}: ${r.stderr}`); }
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
  // The sentence heard under a shot: the cover may use it when the hook cannot go over that picture.
  const lineOf = (v) => items.find((it) => it.id === v.item)?.text || null;
  return { fById, dById, srcOf, work, takesFor, rangeFor, pageImg, camOn, titleRange, mapSeg, lineOf, fUse: new Map(), credits: [] };
}

const probeSize = (file) => {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", file], { encoding: "utf8", windowsHide: true });
  const m = /^(\d+)x(\d+)/.exec((r.stdout || "").trim());
  if (!m) throw new Error(`cannot read the size of ${file}`);
  return { w: +m[1], h: +m[2] };
};

// A full-height render cut to the middle band a half or lower part of the frame needs.
async function cropped(full, out, h, oy, label) {
  const tmp = out.replace(/\.mp4$/, "-full.mp4");
  await full(tmp);
  ff(["-i", tmp, "-vf", `crop=${W}:${h}:0:${oy}`, ...enc, out], label);
  await rm(tmp);
}

// A page image fit to the frame's width and drifted slowly: down a tall page, diagonally over a
// short one. hl is a box in the page image's own pixels ({x0, y0, x1, y1}), or a list of them (one
// to a printed line), faded in at hlStart.
function renderPage(v, out, h) {
  const n = frames(v.dur);
  const { w: iw, h: ih } = probeSize(v.image);
  const sc = W / iw, sh = Math.round((ih * sc) / 2) * 2;
  const hl = [].concat(v.hl || []).map((b) => `,drawbox=x=${Math.round(b.x0 * sc)}:y=${Math.round(b.y0 * sc)}:w=${Math.round((b.x1 - b.x0) * sc)}:h=${Math.round((b.y1 - b.y0) * sc)}:color=0xf4c20d@0.38:t=fill:enable='gte(t,${(v.hlStart ?? 0.5).toFixed(2)})'`).join("");
  const D = `min(1,t/${v.dur.toFixed(3)})`;
  let vf;
  if (sh > h) {
    // Tall: start at the top unless the shot says where (v.from is a 0..1 share of the overflow).
    const a = v.from ?? 0, b = v.to ?? Math.min(1, a + 0.35);
    vf = `scale=${W}:${sh}${hl},crop=${W}:${h}:0:'(ih-${h})*(${a}+(${b - a})*${D})'`;
  } else {
    // Short: the page sits centred on a dark ground that is a little larger than the frame, and
    // the frame drifts across it.
    const px = 72, py = 72;
    vf = `scale=${W}:${sh}${hl},pad=${W + px}:${h + py}:${px / 2}:${Math.round((h + py - sh) / 2)}:color=0x0b0b0b,crop=${W}:${h}:'${px}*${D}':'${py}*${D}'`;
  }
  ff(["-loop", "1", "-framerate", String(FPS), "-t", String(v.dur), "-i", v.image, "-vf", `${vf},noise=alls=4:allf=t+u,fps=${FPS}`, "-frames:v", String(n), "-an", ...enc, out], "page shot");
}

const renderDark = (v, out, h) => ff(["-f", "lavfi", "-i", `color=c=0x050505:s=${W}x${h}:r=${FPS}`, "-vf", `noise=alls=${v.grain ?? 6}:allf=t+u`, "-frames:v", String(frames(v.dur)), ...enc, out], v.type);

// One shot into `out`, `h` rows tall (1920 for a whole frame; 960 for a half of a split, 864 for
// the lower part of a camera shot). The renderers that draw a whole frame are cut to the band.
async function renderOne(v, out, ctx, i, h = H) {
  const n = frames(v.dur);
  const band = (oy, draw) => (h === H ? draw(out) : cropped(draw, out, h, Math.round(oy ?? (H - h) / 2), `${v.type} band ${i}`));
  if (v.type === "footage" && v.srcAt != null) {
    // The piece whose sound is playing: its own frames from srcAt, blurred, stabilised, graded, never pushed
    // in or retimed. Past the clip's end the last frame is held to fill the shot.
    const f = ctx.fById.get(v.id), r = ctx.rangeFor(v.id, v.srcAt, v.dur);
    await band(null, async (o) => (ctx.ffmpeg || ff)(["-i", r.file, "-vf", `scale=${W}:${H}:flags=lanczos,fps=${FPS},${v.dark ? DARK : GRADE},tpad=stop_mode=clone:stop_duration=${Math.ceil(v.dur) + 1},trim=end_frame=${n},setpts=PTS-STARTPTS`,
      "-an", "-frames:v", String(n), ...enc, o], `footage piece ${i}`));
    v.kind = "footage"; v.still = { file: r.file, at: Math.max(0, Math.min(r.secs, v.dur) / 2), line: ctx.lineOf(v) };
    ctx.credits.push({ a: v.a, b: v.a + v.dur, text: `Video: ${f.officeName}${f.label ? `. ${f.label}` : ""}`.slice(0, 120) });
  } else if (v.type === "footage") {
    const f = ctx.fById.get(v.id), tk = ctx.takesFor(v.id);
    if (!tk.length) throw new Error(`no clean frames in ${f.file}`);
    const u = ctx.fUse.get(v.id) || 0; ctx.fUse.set(v.id, u + 1);
    const take = tk[u % tk.length], va = VARIANTS[u % VARIANTS.length];
    const at = Math.max(0, Math.min(take.secs - v.dur, (u * 0.35) % Math.max(0.01, take.secs - v.dur)));
    const zx = `${va.z[0]}+(${(va.z[1] - va.z[0]).toFixed(3)})*on/${n}`;
    await band(null, async (o) => ff(["-ss", at.toFixed(3), "-i", take.file, "-vf", `tpad=stop_mode=clone:stop_duration=4,zoompan=z='${zx}':x='max(0,min(iw-iw/zoom,${va.c[0]}*iw-iw/zoom/2))':y='max(0,min(ih-ih/zoom,${va.c[1]}*ih-ih/zoom/2))':d=1:s=1080x1920:fps=${FPS},${v.dark ? DARK : GRADE},trim=end_frame=${n},setpts=PTS-STARTPTS`,
      "-an", "-frames:v", String(n), ...enc, o], `footage shot ${i}`));
    v.kind = "footage"; v.still = { file: take.file, at: Math.min(take.secs - 0.1, at + v.dur / 2), line: ctx.lineOf(v) };
    ctx.credits.push({ a: v.a, b: v.a + v.dur, text: `Video: ${f.officeName}${f.label ? `. ${f.label}` : ""}`.slice(0, 120) });
  } else if (v.type === "doc" || v.type === "title") {
    const d = ctx.dById.get(v.doc);
    const page = v.type === "title" ? 1 : v.page;
    const [ra, rb] = v.type === "title" ? ctx.titleRange(d) : v.range || v.hl[0];
    const A = ctx.camOn(d, page, ra, rb, v.wide ? 0.78 : v.type === "title" ? 0.7 : 1);
    const B = ctx.camOn(d, page, ra, rb, v.wide ? 0.86 : v.type === "title" ? 0.8 : 1.14, v.wide ? 0 : -40);
    const spec = join(ctx.work, `spec-${i}${h === H ? "" : "-" + h}.json`);
    // The covered page (dates of birth and Social Security numbers blacked out by docs.py render ... covered),
    // as every other picture of a whole page uses; docs.py shot covers the same words again. runPy is for tests.
    const draw = async (o) => {
      await writeFile(spec, JSON.stringify({ words: join(d.dir, "words.json"), image: ctx.pageImg(d, page, true), page, dur: v.dur, out: o, frames: join(ctx.work, "docframes", String(i)),
        camA: A, camB: B, hl: v.type === "title" ? [[ra, rb]] : v.hl, hlStart: v.type === "title" ? 0.35 : 0.15, hlDur: Math.min(1.8, v.dur * 0.6) }));
      const r = (ctx.runPy || spawnSync)("python", ["-I", join(here, "docs.py"), "shot", spec], { encoding: "utf8", windowsHide: true });
      if (r.status !== 0) throw new Error(`document shot ${i}: ${(r.stderr || "").slice(-500)}`);
      await rm(join(ctx.work, "docframes", String(i)), { recursive: true, force: true });
      if (v.dark) { const tmp = o.replace(/\.mp4$/, "-d.mp4"); ff(["-i", o, "-vf", "eq=brightness=-0.16:saturation=0.5", ...enc, tmp], "darken"); await rm(o); await rename(tmp, o); }
    };
    // The highlight sits about 780 px down the whole frame; a band keeps it centred.
    await band(Math.max(0, Math.min(H - h, 780 - h / 2)), draw);
    v.kind = "document"; v.still = { file: out, at: Math.max(0, v.dur - 0.25), words: join(d.dir, "words.json"), page, line: ctx.lineOf(v) };
    ctx.credits.push({ a: v.a, b: v.a + v.dur, text: `${d.title}. ${d.officeName}`.slice(0, 120) });
  } else if (v.type === "map") {
    const seg = ctx.mapSeg(v.place);
    const f = (v.dur / (seg.to - seg.from)).toFixed(4);
    await band(null, async (o) => ff(["-ss", String(seg.from), "-t", String(seg.to - seg.from), "-i", join(ctx.work, "map", `${seg.clip}.mp4`), "-vf", `setpts=${f}*(PTS-STARTPTS),fps=${FPS},noise=alls=5:allf=t+u,tpad=stop_mode=clone:stop_duration=2`, "-frames:v", String(n), "-an", ...enc, o], `map shot ${i}`));
    v.kind = "aerial"; v.still = { file: out, at: v.dur / 2, line: ctx.lineOf(v) };
    ctx.credits.push({ a: v.a, b: v.a + v.dur, text: CREDIT_MAP });
  } else if (v.type === "page") {
    // A shot may name a document page instead of an image: the whole page, identifiers covered, credited.
    const d = v.doc ? ctx.dById.get(v.doc) : null;
    if (d && !v.image) v.image = ctx.pageImg(d, v.page, true);
    renderPage(v, out, h);
    // A cover can be cut from the shot itself, late enough for the highlight to be on.
    v.kind = "page"; v.still = { file: out, at: Math.max(0, v.dur - 0.25), line: ctx.lineOf(v), ...(d ? { words: join(d.dir, "words.json"), page: v.page } : {}) };
    if (d) ctx.credits.push({ a: v.a, b: v.a + v.dur, text: `${d.title}. ${d.officeName}`.slice(0, 120) });
  } else if (v.type === "dark" || v.type === "end") {
    renderDark(v, out, h);
  } else if (v.type === "split") {
    await renderSplit(v, out, ctx, i);
    v.kind = "split"; v.still = { file: out, at: v.dur / 2, line: ctx.lineOf(v) };
  } else if (v.type === "camera") {
    await renderCamera(v, out, ctx, i);
    v.kind = "camera"; v.still = { file: out, at: v.dur / 2, line: ctx.lineOf(v) };
  } else throw new Error(`unknown shot type ${v.type}`);
}

// Two shots of the same length, each rendered 1080x960, one above the other.
async function renderSplit(v, out, ctx, i) {
  const half = (s) => ({ ...s, a: v.a, dur: v.dur, item: v.item });
  const top = out.replace(/\.mp4$/, "-top.mp4"), bot = out.replace(/\.mp4$/, "-bot.mp4");
  await renderOne(half(v.top), top, ctx, i, 960);
  await renderOne(half(v.bottom), bot, ctx, i, 960);
  ff(["-i", top, "-i", bot, "-filter_complex", "[0:v][1:v]vstack=inputs=2[v]", "-map", "[v]", "-frames:v", String(frames(v.dur)), ...enc, out], `split shot ${i}`);
  await rm(top); await rm(bot);
}

// A piece of another video (src, from v.srcAt seconds) filling the top 1080x1056, and the bottom
// shot in the 864 rows under it. The piece's sound is not here: the clip's audio timeline carries it.
async function renderCamera(v, out, ctx, i) {
  const n = frames(v.dur);
  const top = out.replace(/\.mp4$/, "-cam.mp4"), bot = out.replace(/\.mp4$/, "-bot.mp4");
  ff(["-ss", (v.srcAt ?? 0).toFixed(3), "-i", v.src, "-vf", `tpad=stop_mode=clone:stop_duration=4,scale=${W}:${CAMERA_H}:force_original_aspect_ratio=increase,crop=${W}:${CAMERA_H},fps=${FPS},setpts=PTS-STARTPTS`, "-an", "-frames:v", String(n), ...enc, top], `camera piece ${i}`);
  await renderOne({ ...(v.bottom || { type: "dark" }), a: v.a, dur: v.dur, item: v.item }, bot, ctx, i, H - CAMERA_H);
  ff(["-i", top, "-i", bot, "-filter_complex", "[0:v][1:v]vstack=inputs=2[v]", "-map", "[v]", "-frames:v", String(n), ...enc, out], `camera shot ${i}`);
  await rm(top); await rm(bot);
}

/** Renders shot `v` (type, a, dur, item and its own fields) to v.file. Sets v.kind and v.still where the cover or stills use them. */
export async function renderShot(v, i, ctx) {
  await renderOne(v, v.file, ctx, i);
}
