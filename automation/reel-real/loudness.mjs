// Loudness of a mix: measure it (the same ebur128 summary the reel audit reads) and master it to a
// target in measured passes. A single-pass loudnorm is dynamic and converges slowly, so a short or
// sparse mix (speech over a quiet bed) lands under the target; a straight gain would push the
// peaks past the true-peak limit. master() applies the gain that reaches the target, holds the
// peaks with an oversampled limiter, measures the result and corrects from the measurement.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { ff as realFf } from "./shots.mjs";

const realFfErr = (a) => spawnSync("ffmpeg", ["-hide_banner", "-nostats", ...a], { encoding: "utf8", windowsHide: true, maxBuffer: 256e6 }).stderr || "";

// Integrated loudness and true peak out of ffmpeg's ebur128=peak=true summary text.
export function parseEbur(text) {
  return {
    I: parseFloat((/Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/.exec(text) || [])[1]),
    TP: parseFloat((/True peak:\s*\n\s*Peak:\s*(-?[\d.]+) dBFS/.exec(text) || [])[1]),
  };
}

export function measure(file, { ffErr = realFfErr } = {}) {
  return parseEbur(ffErr(["-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"]));
}

export const MAX_GAIN_DB = 20;
export const TP_CEILING = -1.0; // what master() promises; the audit holds above -0.9

export function master(inWav, outWav, { target = -14, tp = -2.0, ff = realFf, ffErr = realFfErr } = {}) {
  const limit = Math.pow(10, tp / 20).toFixed(4);
  const step = (src, dst, gain) => ff(["-i", src, "-af", `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${limit}:level=false:attack=5:release=50:latency=1,aresample=48000`, "-c:a", "pcm_f32le", "-ar", "48000", "-ac", "2", dst], "master");
  const ok = (m) => Math.abs(m.I - target) <= 0.5 && m.TP <= TP_CEILING;
  let m = measure(inWav, { ffErr });
  if (!Number.isFinite(m.I)) throw new Error(`master: could not measure ${inWav}`);
  // A mix that needs a huge gain is bed only or has a silent or failed voice piece; boosting it
  // would put the bed in the foreground and pass the level check. Refuse it.
  if (target - m.I > MAX_GAIN_DB) throw new Error(`the mix measures ${m.I.toFixed(1)} LUFS; reaching ${target} would need +${(target - m.I).toFixed(1)} dB, so something in it is missing or silent`);
  const made = [];
  let src = inWav, best = null, passes = 0;
  while (passes < 3) {
    passes++;
    const dst = outWav.replace(/(\.\w+)?$/, `.pass${passes}$1`);
    step(src, dst, target - m.I);
    made.push(dst);
    m = measure(dst, { ffErr });
    // Closest to the target wins; a result over the true-peak ceiling never beats one under it.
    const score = (x) => Math.abs(x.I - target) + (x.TP > TP_CEILING ? 100 : 0);
    if (!best || score(m) < score(best.m)) best = { file: dst, m };
    if (ok(m)) break;
    src = dst;
  }
  ff(["-i", best.file, "-c", "copy", outWav], "master out");
  for (const f of made) rmSync(f, { force: true });
  return { I: best.m.I, TP: best.m.TP, passes };
}
