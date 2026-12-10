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
