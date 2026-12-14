#!/usr/bin/env node
// The footage library. Reels made of typography over stills read as slideshows;
// the ones people stop for are made of the real thing - the press conference
// where the arrest was announced, the courtroom, released body-cam. This holds
// that footage per case, with the provenance attached, so nothing ever gets cut
// into a reel without a recorded source and a rights basis.
//
//   node automation/footage.mjs --list [--case <slug>]
//   node automation/footage.mjs --add <url> --case <slug> [--rights agency] [--note "..."]
//   node automation/footage.mjs --find <sourceId> --q "needle in the haystack"
//   node automation/footage.mjs --clip <sourceId> --in 464 --out 476 \
//        --label "Sacramento County DA, April 25, 2018" [--x 0.5] [--json] \
//        [--kind bodycam|dashcam|interview|recording|court|press] [--faces blur|keep]
//        [--distress yes|no] [--child yes|no] [--uncharged yes|no]
//   A flag you do not give is recorded as null (not checked); a tape plays only a clip whose three flags
//   are all false. A bare --distress means yes.
//   node automation/footage.mjs --restore --case <slug>   (re-cut missing clips)
//
// --add fetches metadata and the auto captions only, never the video. --find
// searches those captions so a clip can be located by what was said. --clip is
// the only step that downloads, and it downloads that section alone.
//
// Rights tiers, recorded per source and printed everywhere:
//   agency   an arm of government publishing its own record (a DA's office, a
//            sheriff, a court stream, an FBI release). Cleanest.
//   court    a court's own livestream or released recording.
//   public   other public-record material with a documented release.
//   news     a news organisation's upload. The underlying event may be public
//            record, but their video is theirs. Short excerpts are commentary,
//            not a licence - Cory decides, and the label always names them.
//   owned    Cory's own footage.
// Anything else is refused.
//
// Each clip also records what it is (kind), what happens to the faces in it (faces) and three
// flags the short-video formats refuse on. faces is "blur" unless a person decided otherwise:
// "keep" is only for a clip in which every face is an on-duty official, a court officer or the
// accused named in the agency's release. The functions below are exported for footage-hunt.mjs.

import { readFile, writeFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { republicationRestriction } from "./reel-real/allowlist.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FOOTAGE = join(__dirname, "studio", "footage");
const YTDLP = ["D:/Dev/GitHub/Glasswing/resources/bin/yt-dlp.exe", "yt-dlp"].find((p) => p === "yt-dlp" || existsSync(p));
const TIERS = ["agency", "court", "public", "news", "owned"];

export const KINDS = ["bodycam", "dashcam", "interview", "recording", "court", "press"];
// The longest section a clip is cut to. The cutter and the footage hunt both read this one number.
export const MAX_CLIP_S = 30;
// What a section from inS to outS is cut to: its own length, never past the cap.
export const clipSeconds = (inS, outS) => Math.min(MAX_CLIP_S, outS - inS);

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i > -1 && args[i + 1] ? args[i + 1] : d; };
const has = (n) => args.includes(n);
const asJson = has("--json");
const out = (o) => console.log(asJson ? JSON.stringify(o) : (o.message || JSON.stringify(o)));
// The library functions throw a Die; the command line prints it and exits 2.
class Die extends Error { constructor(step, message) { super(message); this.step = step; } }
const die = (step, message) => { throw new Die(step, message); };
const say = (m) => { if (!asJson) console.log(m); };

// What a clip records about itself. faces is "blur" for anything but an explicit "keep".
export function clipFields(o = {}) {
  const kind = o.kind || "recording";
  if (!KINDS.includes(kind)) die("kind", `kind must be one of: ${KINDS.join(", ")}`);
  return { kind, faces: o.faces === "keep" ? "keep" : "blur", distress: flagOf(o.distress), child: flagOf(o.child), uncharged: flagOf(o.uncharged) };
}
// A flag is true for true, "true" or "yes", false for false, "false" or "no", and null for anything else,
// a missing one included: nobody having looked is not the same as having looked and found nothing.
export function flagOf(v) {
  const s = typeof v === "string" ? v.trim().toLowerCase() : v;
  if (s === true || s === "true" || s === "yes") return true;
  if (s === false || s === "false" || s === "no") return false;
  return null;
}
// The command line's reading of --distress yes|no: absent is null, bare (nothing or another option after it) is yes.
export function flagArg(argv, name) {
  const i = argv.indexOf(name);
  if (i < 0) return null;
  const next = argv[i + 1];
  return next == null || next.startsWith("--") ? true : flagOf(next);
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

// ms, when given, kills the command after that long (SIGKILL) and throws, so a stalled download never holds
// the footage hunt, and through it the Monday job, for hours.
const run = (cmd, a, label, ms) => {
  const r = spawnSync(cmd, a, { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...(ms ? { timeout: ms, killSignal: "SIGKILL" } : {}) });
  if (r.error?.code === "ETIMEDOUT") throw new Error(`${label}: stopped after ${Math.round(ms / 60000)} minutes`);
  if (r.status !== 0) throw new Error(`${label}: ${((r.stderr || r.stdout || "").trim()).slice(-400)}`);
  return r.stdout || "";
};
// Every yt-dlp call has a limit: a metadata read, a captions download, a section of up to 40 s of video.
export const YTDLP_META_MS = 3 * 60 * 1000, YTDLP_CAPTIONS_MS = 5 * 60 * 1000, YTDLP_SECTION_MS = 20 * 60 * 1000;
const ytdlp = (a, label, ms) => run(YTDLP, a, label, ms);
const ff = (a, label) => run("ffmpeg", ["-y", "-v", "error", ...a], label);
const probe = (f) => {
  const j = JSON.parse(run("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", f], "probe"));
  const v = (j.streams || []).find((s) => s.codec_type === "video") || {};
  const [fn, fd] = String(v.avg_frame_rate || v.r_frame_rate || "0/1").split("/").map(Number);
  return { seconds: +(j.format?.duration || 0), width: +v.width || 0, height: +v.height || 0, fps: fd ? +(fn / fd).toFixed(3) : 0 };
};

const caseDir = (c) => join(FOOTAGE, c);
const bookPath = (c) => join(caseDir(c), "sources.json");
async function readBook(c) {
  try { return JSON.parse(await readFile(bookPath(c), "utf8")); }
  catch { return { case: c, sources: [] }; }
}
const writeBook = async (c, b) => {
  await mkdir(caseDir(c), { recursive: true });
  await writeFile(bookPath(c), JSON.stringify(b, null, 2) + "\n", "utf8");
};

/* ------------------------------------------------------------------ captions */
// yt-dlp writes rolling auto-captions: every cue repeats the previous line as it
// scrolls. Deduping on the text is what makes a caption search readable.
function parseVtt(txt) {
  const cues = [];
  const re = /(\d\d:\d\d:\d\d\.\d\d\d) --> (\d\d:\d\d:\d\d\.\d\d\d).*?\n([\s\S]*?)(?=\n\n|$)/g;
  const sec = (s) => { const [h, m, r] = s.split(":"); return +h * 3600 + +m * 60 + parseFloat(r); };
  let m; const seen = new Set();
  while ((m = re.exec(txt))) {
    const body = m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (!body || seen.has(body)) continue;
    seen.add(body);
    cues.push({ t: +sec(m[1]).toFixed(2), end: +sec(m[2]).toFixed(2), text: body });
  }
  return cues;
}

/* ----------------------------------------------------------------------- add */
export async function addSource({ url, case: caseSlug = "", rights: tier = "", note = "", log = () => {} }) {
  const c = slug(caseSlug);
  if (!c) die("args", "--case <slug> is required");
  if (!TIERS.includes(tier)) die("rights", `--rights must be one of: ${TIERS.join(", ")}. Nothing goes in the library without one.`);
  const dir = join(caseDir(c), "sources");
  await mkdir(dir, { recursive: true });

  const meta = JSON.parse(ytdlp(["--skip-download", "--no-warnings", "-J", url], "yt-dlp metadata", YTDLP_META_MS));
  const id = meta.id;
  // An agency or court upload whose own description limits reuse is not used (the Indiana State
  // Police channel says so of its videos); the sentence is the reason.
  if (tier === "agency" || tier === "court") {
    const said = republicationRestriction(`${meta.description || ""}`);
    if (said) die("restricted", `${meta.channel || meta.uploader || id} limits reuse of ${id}: "${said}" Not added.`);
  }
  log(`  ${meta.channel || meta.uploader} - ${meta.title}`);
  // Captions are the index into an hour of video. Without them --find is blind
  // and the only way to place a clip is to watch the whole thing.
  let cues = [];
  try {
    ytdlp(["--skip-download", "--write-auto-subs", "--write-subs", "--sub-langs", "en.*", "--sub-format", "vtt", "-o", join(dir, "%(id)s.%(ext)s"), url], "yt-dlp captions", YTDLP_CAPTIONS_MS);
    const f = (await readdir(dir)).filter((n) => n.startsWith(id) && n.endsWith(".vtt")).sort()[0];
    if (f) cues = parseVtt(await readFile(join(dir, f), "utf8"));
  } catch (e) { log(`  no captions (${e.message.slice(0, 60)})`); }
  if (cues.length) await writeFile(join(dir, `${id}.cues.json`), JSON.stringify(cues), "utf8");

  const book = await readBook(c);
  const entry = {
    id, url, title: meta.title, channel: meta.channel || meta.uploader || "", channelUrl: meta.channel_url || "",
    uploaded: meta.upload_date || "", seconds: meta.duration || 0,
    rights: tier, note, captions: cues.length, added: new Date().toISOString(), clips: [],
  };
  const at = book.sources.findIndex((s) => s.id === id);
  if (at > -1) entry.clips = book.sources[at].clips || [];
  if (at > -1) book.sources[at] = entry; else book.sources.push(entry);
  await writeBook(c, book);
  const warn = tier === "news" ? " NOTE: news-organisation upload - their video, not a public-domain record. Label it and keep the excerpt short." : "";
  return { ok: true, id, captions: cues.length, message: `Added ${id} (${entry.channel}, ${Math.round(entry.seconds / 60)} min, ${cues.length} caption cues, rights: ${tier}).${warn}` };
}
const add = async () => out(await addSource({ url: opt("--add"), case: opt("--case", ""), rights: opt("--rights", ""), note: opt("--note", ""), log: say }));

/* ---------------------------------------------------------------------- find */
export async function findInCaptions({ id, case: caseSlug = "", q: phrase = "" }) {
  const q = String(phrase).toLowerCase();
  const c = slug(caseSlug);
  if (!c || !q) die("args", "--find <sourceId> --case <slug> --q <phrase>");
  const f = join(caseDir(c), "sources", `${id}.cues.json`);
  if (!existsSync(f)) die("captions", `No captions stored for ${id}. Run --add first.`);
  const cues = JSON.parse(await readFile(f, "utf8"));
  const hits = cues.filter((x) => x.text.toLowerCase().includes(q));
  return { ok: true, hits: hits.slice(0, 25), message: `${hits.length} match${hits.length === 1 ? "" : "es"}` };
}
async function find() {
  const r = await findInCaptions({ id: opt("--find"), case: opt("--case", ""), q: opt("--q", "") });
  if (!asJson) {
    if (!r.hits.length) console.log("  no match");
    for (const h of r.hits) {
      const mm = String(Math.floor(h.t / 60)).padStart(2, "0"), ss = String(Math.floor(h.t % 60)).padStart(2, "0");
      console.log(`  ${mm}:${ss}  (${h.t}s)  ${h.text}`);
    }
  }
  out(r);
}

/* ---------------------------------------------------------------------- clip */
// The cut itself, shared by --clip and --restore. Clips are not in git: they are
// downloads, and sources.json holds everything needed to make them again.
// The video filter a library clip is cut through. Vertical is the format, so the frame is cropped, not
// letterboxed. The rate is set to 30 first so the clip runs as long as its .wav whatever the source's rate (a
// 60 fps upload played at half speed and a 25 fps one at 1.2x through the old zoompan, which stamps frames by
// count: R84 OS2). No push is baked in: the weekly reel's takes add their own zoom (reel-real/shots.mjs
// VARIANTS) and a footage piece must show the frames of the moment heard, unmoved. Exported for a test.
export const clipFilter = (xf) => [
  `fps=30`,
  `scale=1080:1920:force_original_aspect_ratio=increase`,
  `crop=1080:1920:(iw-1080)*${xf.toFixed(3)}:(ih-1920)/2`,
  `setsar=1`,
].join(",");

async function cut(c, src, { inS, outS, label, xf, fields = clipFields() }) {
  const id = src.id;
  const dur = clipSeconds(inS, outS);

  const work = join(caseDir(c), ".work");
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const raw = join(work, "raw.mp4");
  // --download-sections pulls the seconds we asked for instead of an hour of
  // press conference; a 12 s cut is a few MB rather than a few hundred.
  const pad = 1.5; // yt-dlp cuts on keyframes, so ask wide and trim exactly after
  ytdlp(["--no-warnings", "-f", "bestvideo[height<=1080]+bestaudio/best[height<=1080]",
    "--download-sections", `*${Math.max(0, inS - pad)}-${outS + pad}`, "--force-keyframes-at-cuts",
    "--merge-output-format", "mp4", "-o", raw, src.url], "yt-dlp section", YTDLP_SECTION_MS);
  const meta = probe(raw);
  const lead = Math.min(pad, inS);

  const clipId = `${id}-${Math.round(inS)}`;
  const clips = join(caseDir(c), "clips");
  await mkdir(clips, { recursive: true });
  const file = join(clips, `${clipId}.mp4`);
  // Vertical is the format, so the frame has to be cropped, not letterboxed - a
  // pillarboxed 16:9 in a reel reads as a repost. Cover-scale, crop to 9:16 at
  // the chosen centre, and hold a very slow push so the shot is never static.
  const vf = clipFilter(xf);
  ff(["-ss", lead.toFixed(2), "-i", raw, "-t", dur.toFixed(2), "-vf", vf, "-an",
    "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-r", "30", file], "clip video");
  // The clip's own audio is kept beside it: a cold open needs the real voice,
  // and a reel cut under narration does not.
  const wav = join(clips, `${clipId}.wav`);
  ff(["-ss", lead.toFixed(2), "-i", raw, "-t", dur.toFixed(2), "-vn", "-ac", "2", "-ar", "48000", wav], "clip audio");
  await rm(work, { recursive: true, force: true });

  // sourceFps: the downloaded section's frame rate. A clip cut before 2026-12-14 has none and was cut through the old
  // zoompan chain (retimed unless the source was 30 fps, with a baked push); Task 17 re-cuts those.
  const rec = { id: clipId, file: `clips/${clipId}.mp4`, audio: `clips/${clipId}.wav`, in: inS, out: +(inS + dur).toFixed(2), seconds: +dur.toFixed(2), label, x: xf, source: id, ...fields, sourceFps: meta.fps || null, cut: new Date().toISOString() };
  return { rec, bytes: (await stat(file)).size, meta };
}

export async function cutClip({ id, case: caseSlug = "", in: inArg = -1, out: outArg = -1, label = "", x = 0.5, kind, faces, distress, child, uncharged }) {
  const c = slug(caseSlug);
  const inS = parseFloat(inArg);
  const outS = parseFloat(outArg);
  const xf = Math.max(0, Math.min(1, parseFloat(x))); // horizontal crop centre, 0 left .. 1 right
  const fields = clipFields({ kind, faces, distress, child, uncharged });
  if (!c || !id || inS < 0 || outS <= inS) die("args", "--clip <sourceId> --case <slug> --in <sec> --out <sec>");
  if (!label) die("args", "--label is required: every clip carries its source on screen.");
  const book = await readBook(c);
  const src = book.sources.find((x) => x.id === id);
  if (!src) die("source", `${id} is not in the ${c} library. Run --add first.`);
  const { rec, bytes, meta } = await cut(c, src, { inS, outS, label, xf, fields });
  src.clips = (src.clips || []).filter((y) => y.id !== rec.id).concat([rec]);
  await writeBook(c, book);
  return { ok: true, ...rec, message: `Clip ${rec.id} ${rec.seconds.toFixed(1)}s (${(bytes / 1048576).toFixed(1)} MB) from ${meta.width}x${meta.height} - "${label}"` };
}
const clip = async () => out(await cutClip({ id: opt("--clip"), case: opt("--case", ""), in: opt("--in", "-1"), out: opt("--out", "-1"), label: opt("--label", ""), x: opt("--x", "0.5"),
  kind: opt("--kind"), faces: opt("--faces"), distress: flagArg(args, "--distress"), child: flagArg(args, "--child"), uncharged: flagArg(args, "--uncharged") }));

/* ------------------------------------------------------------------- restore */
// Clips are gitignored, so a fresh clone has sources.json and no video. This cuts
// every registered clip that is missing, from the same source and the same in and
// out points, which is the reason the library records them.
async function restore() {
  const c = slug(opt("--case", ""));
  if (!c) die("args", "--restore --case <slug>");
  const book = await readBook(c);
  let made = 0, had = 0;
  for (const src of book.sources) {
    for (const cl of src.clips || []) {
      if (existsSync(join(caseDir(c), cl.file))) { had++; continue; }
      say(`  cutting ${cl.id}`);
      await cut(c, src, { inS: cl.in, outS: cl.out, label: cl.label, xf: cl.x ?? 0.5 });
      made++;
    }
  }
  out({ ok: true, made, had, message: `${made} clip${made === 1 ? "" : "s"} cut, ${had} already on disk.` });
}

/* ---------------------------------------------------------------------- list */
async function list() {
  const only = opt("--case", "");
  await mkdir(FOOTAGE, { recursive: true });
  const cases = (await readdir(FOOTAGE, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).filter((n) => !only || n === slug(only));
  const all = [];
  for (const c of cases) {
    const book = await readBook(c);
    all.push({ case: c, sources: book.sources });
    if (asJson) continue;
    console.log(`\n${c}`);
    for (const s of book.sources) {
      console.log(`  [${s.rights}] ${s.channel} - ${s.title}`);
      console.log(`      ${s.url}  ${Math.round(s.seconds / 60)} min, ${s.captions} cues`);
      for (const cl of s.clips || []) console.log(`      clip ${cl.id}  ${cl.seconds}s  "${cl.label}"`);
    }
    if (!book.sources.length) console.log("  (empty)");
  }
  out({ ok: true, cases: all, message: `${all.length} case folder${all.length === 1 ? "" : "s"}` });
}

/* ---------------------------------------------------------------------- main */
async function main() {
  try {
    if (!YTDLP) die("yt-dlp", "yt-dlp not found.");
    if (has("--add")) await add();
    else if (has("--find")) await find();
    else if (has("--clip")) await clip();
    else if (has("--restore")) await restore();
    else await list();
  } catch (e) {
    out({ ok: false, step: e instanceof Die ? e.step : "run", message: e.message });
    process.exit(2);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
