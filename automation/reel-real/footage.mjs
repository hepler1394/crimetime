// Released footage, made fit to cut from. Two lessons from the Delphi reel (2026-12-09, Cory:
// the first bridge shot was "a little jumpy/blurry"):
//   - a short official clip has smeared frames where the phone jerked; find the clean run and
//     use only that;
//   - never slow footage by blending frames (that makes ghosts): stabilize, interpolate real
//     motion, and oversample before a push so the zoom does not step a pixel at a time.
// Every take is a 2x oversized 1080x1920 picture: portrait footage fills it, landscape footage
// sits full width over a blurred copy of itself rather than being cropped to a guess.
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const FPS = 30;
const OW = 2160, OH = 3840;

const run = (args, label, cwd) => {
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", ...args], { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 256e6 });
  if (r.status !== 0) throw new Error(`${label}: ${(r.stderr || "").slice(-600)}`);
};
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

// Clean frames: sharp, no black edge from a jerk, no jump. Returns [from, to) runs.
export function cleanRuns(frames) {
  const me = median(frames.map((f) => f.edges)), md = median(frames.slice(1).map((f) => f.diff)) || 1;
  const ok = frames.map((f, i) => f.edges >= 0.72 * me && !(f.border < 6 && f.mean > 30) && !(i > 0 && f.diff > 3.2 * md + 4));
  const runs = [];
  for (let i = 0; i < ok.length;) { if (!ok[i]) { i++; continue; } let j = i; while (j < ok.length && ok[j]) j++; runs.push([i, j]); i = j; }
  return runs.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
}

const frameFilter = (portrait) => portrait
  ? `scale=${OW}:${OH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${OW}:${OH}`
  : `split[a][b];[a]scale=${OW}:${OH}:force_original_aspect_ratio=increase,crop=${OW}:${OH},boxblur=40:2,eq=brightness=-0.18:saturation=0.6[bg];[b]scale=${OW}:-2:flags=lanczos[fg];[bg][fg]overlay=0:(H-h)/2`;

/**
 * takes(item, work, srcRoot?) -> [{ file, secs }]: oversized, stabilized pieces of the footage to cut from.
 * A clip under eight seconds becomes one take of its clean run, slowed by real interpolation to at
 * least 2.8 s; a longer one gives up to three 3-second takes from its sharpest steady stretches.
 */
export function takes(item, work, srcRoot = join(work, "..")) {
  const src = item.external ? item.file : join(srcRoot, "src", item.file);
  const tag = basename(item.file).replace(/\W+/g, "-").slice(0, 40);
  const sharpFile = join(work, `sharp-${tag}.json`);
  const long = item.seconds > 8;
  if (!existsSync(sharpFile)) {
    const input = long ? join(work, `probe-${tag}.mp4`) : src;
    if (long) run(["-i", src, "-vf", "fps=5,scale=480:-2", "-an", "-t", "600", input], "sample");
    const r = spawnSync("python", ["-I", join(here, "docs.py"), "sharp", input, sharpFile], { encoding: "utf8", windowsHide: true });
    if (r.status !== 0) throw new Error(`sharpness: ${(r.stderr || "").slice(-300)}`);
  }
  const S = JSON.parse(readFileSync(sharpFile, "utf8"));
  const portrait = (item.height || S.h) > (item.width || S.w);
  const out = [];
  if (!long) {
    const [a, b] = cleanRuns(S.frames)[0] || [0, S.frames.length];
    const n = b - a, secs = n / S.fps;
    if (secs < 0.5) return [];
    const stretch = Math.max(1, 2.8 / secs);
    const file = join(work, `take-${tag}-0.mp4`);
    if (!existsSync(file)) {
      const trf = `stab-${tag}.trf`;
      const clean = `trim=start_frame=${a}:end_frame=${b},setpts=PTS-STARTPTS`;
      run(["-i", src, "-vf", `${clean},vidstabdetect=shakiness=5:accuracy=15:result=${trf}`, "-f", "null", "-"], "stab detect", work);
      const slow = stretch > 1.05 ? `setpts=${stretch.toFixed(3)}*PTS,minterpolate=fps=${FPS}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1` : `fps=${FPS}`;
      run(["-i", src, "-filter_complex", `[0:v]${clean},vidstabtransform=input=${trf}:smoothing=10:zoom=2:optzoom=0,hqdn3d=2:2:4:4,${slow},${frameFilter(portrait)},unsharp=7:7:0.5,format=yuv420p[v]`,
        "-map", "[v]", "-an", "-c:v", "libx264", "-crf", "14", "-preset", "medium", file], "master", work);
    }
    out.push({ file, secs: +(secs * stretch).toFixed(2) });
  } else {
    // Sampled at 5 fps: 3-second windows ranked by sharpness and steadiness, kept apart.
    const F = S.frames, win = 15;
    const scored = [];
    for (let i = 0; i + win <= F.length; i += 5) {
      const w = F.slice(i, i + win);
      if (w.some((f) => f.mean < 18)) continue;
      scored.push({ t: i / 5, s: w.reduce((x, f) => x + f.edges, 0) / win - 0.6 * w.reduce((x, f) => x + f.diff, 0) / win });
    }
    scored.sort((a, b) => b.s - a.s);
    const picked = [];
    for (const c of scored) { if (picked.every((p) => Math.abs(p.t - c.t) > 6)) picked.push(c); if (picked.length === 3) break; }
    picked.sort((a, b) => a.t - b.t).forEach((p, k) => {
      const file = join(work, `take-${tag}-${k}.mp4`);
      if (!existsSync(file)) {
        const trf = `stab-${tag}-${k}.trf`;
        run(["-ss", p.t.toFixed(2), "-t", "3.2", "-i", src, "-vf", `vidstabdetect=shakiness=5:accuracy=15:result=${trf}`, "-f", "null", "-"], "stab detect", work);
        run(["-ss", p.t.toFixed(2), "-t", "3.2", "-i", src, "-filter_complex", `[0:v]vidstabtransform=input=${trf}:smoothing=10:zoom=2:optzoom=0,hqdn3d=2:2:4:4,fps=${FPS},${frameFilter(portrait)},unsharp=7:7:0.5,format=yuv420p[v]`,
          "-map", "[v]", "-an", "-c:v", "libx264", "-crf", "14", "-preset", "medium", file], "take", work);
      }
      out.push({ file, secs: 3.2, from: p.t });
    });
  }
  return out;
}

/**
 * rangeTake(item, work, from, dur, srcRoot?) -> { file, secs }: the footage from `from` for `dur` seconds,
 * stabilised and oversized exactly as a take is (vidstabtransform smoothing=10:zoom=2:optzoom=0, hqdn3d,
 * the same frame), but never slowed, interpolated or moved: a short clip's piece is shown as the moment
 * its sound comes from (review I6). The caller passes the blurred copy (shots.mjs facesBlurred).
 * run and exists are for tests.
 */
export function rangeTake(item, work, from, dur, srcRoot = join(work, ".."), { run: ffmpeg = run, exists = existsSync, probe = probeSize } = {}) {
  const src = item.external ? item.file : join(srcRoot, "src", item.file);
  const tag = `${basename(item.file).replace(/\W+/g, "-").slice(0, 40)}-r${Math.round(from * 100)}-${Math.round(dur * 100)}`;
  const file = join(work, `range-${tag}.mp4`);
  if (!exists(file)) {
    const size = item.width && item.height ? { w: item.width, h: item.height } : probe(src);
    const trf = `stab-${tag}.trf`;
    const cut = ["-ss", from.toFixed(3), "-t", dur.toFixed(3), "-i", src];
    ffmpeg([...cut, "-vf", `vidstabdetect=shakiness=5:accuracy=15:result=${trf}`, "-f", "null", "-"], "stab detect", work);
    ffmpeg([...cut, "-filter_complex", `[0:v]vidstabtransform=input=${trf}:smoothing=10:zoom=2:optzoom=0,hqdn3d=2:2:4:4,fps=${FPS},${frameFilter(size.h > size.w)},unsharp=7:7:0.5,format=yuv420p[v]`,
      "-map", "[v]", "-an", "-c:v", "libx264", "-crf", "14", "-preset", "medium", file], "range", work);
  }
  return { file, secs: +dur.toFixed(2) };
}

function probeSize(file) {
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", file], { encoding: "utf8", windowsHide: true });
  const m = /^(\d+)x(\d+)/.exec((r.stdout || "").trim());
  if (!m) throw new Error(`cannot read the size of ${file}`);
  return { w: +m[1], h: +m[2] };
}
