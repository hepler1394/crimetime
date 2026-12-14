// The rule every consumer of the weekly reel goes through: a reel goes out only if the reel
// audit has passed it since it was built, the same rule episode-publish.mjs holds for an
// episode's audio. instagram-publish.mjs, the studio's Post button and episode-reel-real.mjs
// itself all ask here.
import { statSync, existsSync } from "node:fs";
import { join } from "node:path";

// -> { ok, file, upload, cover, reason, legacy }
export function reelReady(draftDir, ep) {
  const R = ep?.reelReal;
  if (!R) return { ok: false, legacy: true, reason: "this episode has no real-material reel" };
  if (R.status === "held") return { ok: false, reason: `the reel is held: ${R.held}` };
  if (R.status !== "built") return { ok: false, reason: `the reel did not finish building (${R.status || "unknown"})` };
  const file = join(draftDir, R.reel || "reel-real/reel.mp4");
  const upload = join(draftDir, R.upload || "reel-real/reel-upload.mp4");
  if (!existsSync(file)) return { ok: false, reason: `${R.reel} is missing` };
  const A = R.audit;
  if (!A?.at) return { ok: false, reason: "the reel has not been audited. Run: node automation/reel-audit.mjs " + ep.id };
  const audited = Date.parse(A.at);
  const newest = Math.max(statSync(file).mtimeMs, existsSync(upload) ? statSync(upload).mtimeMs : 0);
  if (!(audited >= newest - 5000)) return { ok: false, reason: "the reel was rebuilt after its audit. Run: node automation/reel-audit.mjs " + ep.id };
  if (!A.clean) return { ok: false, reason: `the reel audit found ${A.findings ?? "something"} thing(s) to fix (${A.file || "reel-real/reel-audit.md"})` };
  return { ok: true, file, upload: existsSync(upload) ? upload : file, cover: R.cover ? join(draftDir, R.cover) : null };
}

// The files a build leaves in an output folder: the weekly reel keeps its old names in
// reel-real/; any other folder (a short-video clip) holds clip.mp4 and clip-upload.mp4.
export const clipFiles = (dir) => (/(^|[\\/])reel-real$/.test(dir) ? { video: "reel.mp4", upload: "reel-upload.mp4", audit: "reel-audit.md" } : { video: "clip.mp4", upload: "clip-upload.mp4", audit: "audit.md" });

// The same rule for a clip made by a short-video format, held in clip.dir (relative to the draft):
// audited since it was built, and built since the episode's audio was last audited. A clip is cut
// from voice.wav; if the audio has been re-audited after a repair, the clip may carry the old words.
// -> { ok, file, upload, cover, reason }
export function clipReady(draftDir, ep, clip) {
  if (!clip) return { ok: false, reason: "there is no such clip" };
  if (clip.status === "held") return { ok: false, reason: `the clip is held: ${clip.held}` };
  if (clip.status !== "built") return { ok: false, reason: `the clip did not finish building (${clip.status || "unknown"})` };
  const dir = join(draftDir, clip.dir);
  const F = clipFiles(dir);
  const file = join(dir, F.video), upload = join(dir, F.upload);
  if (!existsSync(file)) return { ok: false, reason: `${clip.dir}/${F.video} is missing` };
  if (ep?.audioAudit?.at && !(Date.parse(clip.builtAt) >= Date.parse(ep.audioAudit.at))) return { ok: false, reason: "the clip was built before the episode's audio was last audited. Build it again" };
  const A = clip.audit;
  if (!A?.at) return { ok: false, reason: "the clip has not been audited" };
  const newest = Math.max(statSync(file).mtimeMs, existsSync(upload) ? statSync(upload).mtimeMs : 0);
  if (!(Date.parse(A.at) >= newest - 5000)) return { ok: false, reason: "the clip was rebuilt after its audit" };
  if (!A.clean) return { ok: false, reason: `the clip audit found ${A.findings ?? "something"} thing(s) to fix (${A.file || `${clip.dir}/${F.audit}`})` };
  return { ok: true, file, upload: existsSync(upload) ? upload : file, cover: clip.cover ? join(draftDir, clip.cover) : null };
}
