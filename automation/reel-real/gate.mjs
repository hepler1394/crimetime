// The rule every consumer of the weekly reel goes through: a reel goes out only if the reel
// audit has passed it since it was built, the same rule episode-publish.mjs holds for an
// episode's audio. instagram-publish.mjs, the studio's Post button and episode-reel-real.mjs
// itself all ask here.
import { statSync, existsSync } from "node:fs";
import { join } from "node:path";

// The rules a weekly reel is built under, recorded by makeReel as reelReal.rules. 2: every face in its
// footage blurred unless marked "keep" by hand (R66), and the caption's "shows" line from what the build
// credited (R77, shows.mjs). A reel built before them may show a victim's face or call a city's documents
// "the court record itself", so the daily rotation (clips-plan.mjs buildPool, clips-post.mjs) takes a reel
// only at this version. reelReady does not ask: the weekly reel's own posting is unchanged.
export const REEL_RULES = 2;
export const REEL_RULES_WHY = "built before blur-by-default and the caption rule; rebuild with episode-reel-real.mjs";
// null when the episode's reel was built under the current rules, else the reason it is left out.
export const reelRulesWhy = (ep) => (ep?.reelReal?.rules === REEL_RULES ? null : REEL_RULES_WHY);

// -> { ok, file, upload, cover, reason, legacy }
export function reelReady(draftDir, ep) {
  const R = ep?.reelReal;
  if (!R) return { ok: false, legacy: true, reason: "this episode has no real-material reel" };
  if (R.status === "held") return { ok: false, reason: `the reel is held: ${R.held}` };
  if (R.status !== "built") return { ok: false, reason: `the reel did not finish building (${R.status || "unknown"})` };
  const file = join(draftDir, R.reel || "reel-real/reel.mp4");
  const upload = join(draftDir, R.upload || "reel-real/reel-upload.mp4");
  if (!existsSync(file)) return { ok: false, reason: `${R.reel} is missing` };
  // Cut from voice.wav: a reel built before the audio's last audit may carry words a repair replaced.
  const built = Date.parse(R.builtAt) || statSync(file).mtimeMs;
  if (ep?.audioAudit?.at && !(built >= Date.parse(ep.audioAudit.at))) return { ok: false, reason: `the reel was built before the episode's audio was last audited. Run: node automation/episode-reel-real.mjs ${ep.id} --force` };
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
function clipReadyOne(draftDir, ep, clip) {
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

// "Part 2 of 3" -> { index: 2, of: 3 }, read from what the build recorded (the clip's own `of`, else
// its part label); null for a clip that is not one part of a set.
export function setOf(clip) {
  const m = /^Part (\d+) of (\d+)$/.exec(String(clip?.part || ""));
  const of = Number(clip?.of) || (m ? Number(m[2]) : 0);
  return of > 1 ? { index: m ? Number(m[1]) : null, of } : null;
}
// The key of one part of the set that clip belongs to: "series-1" -> "series-3".
export const siblingKey = (key, index) => String(key).replace(/\d+$/, String(index));

// The rule for a clip made by a short-video format. A part of a set (a series) is ready only when every
// part of that set, 1..of, is itself ready: "Part 1 of 3" never goes out without Parts 2 and 3. The
// gate is the guarantee; the build also records the siblings of a held part as held.
// -> { ok, file, upload, cover, reason }
export function clipReady(draftDir, ep, clip) {
  const own = clipReadyOne(draftDir, ep, clip);
  const set = setOf(clip);
  if (!set || !/\d$/.test(clip.key)) return own;
  for (let i = 1; i <= set.of; i++) {
    const sib = (ep?.clips || []).find((c) => c.key === siblingKey(clip.key, i));
    const label = `Part ${i} of ${set.of}`;
    if (!sib) return { ok: false, reason: `a series goes out whole, and ${label} has no record` };
    const r = sib === clip || sib.key === clip.key ? own : clipReadyOne(draftDir, ep, sib);
    if (!r.ok) return { ok: false, reason: sib.key === clip.key ? r.reason : `a series goes out whole, and ${label} is not ready: ${r.reason}` };
  }
  return own;
}
