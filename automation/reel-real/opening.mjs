// The opening rule for every short video in the daily rotation (2026-12-22).
//
// Why: the TikTok numbers on 2026-12-22 put the point where most viewers left at 0:02 in both clips
// made to the one-moment standard. In the Petito clip that is the frame where her face cuts to a page
// of the city's report, which then stayed up more than seven seconds: 3.2% watched to the end. The
// Maura Murray clip held her face for its first 5.5 seconds under one plain sentence and 8.6% did.
// (Small numbers, 306 and 146 views.) The accounts that lead with a person's face or real footage and
// one large line on the first frame are the ones with the views, with a host or without. Every reel
// the automatic builder had made up to that day opened on a document, a map or a title card.
//
// So: one large line on screen from the first frame; the first picture is footage or a photograph; no
// document, map or title card in the first five seconds; and no page of text held longer than five.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const OPENING = { hookBy: 0.2, hookFor: 1.5, picturesUntil: 5, longestPage: 5 };
const PICTURE = new Set(["footage", "photo", "camera", "split"]);
const PAGE = new Set(["doc", "document", "page", "title"]);
const NAMES = { doc: "a document", document: "a document", page: "a document", title: "a title card", map: "a map", aerial: "a map", dark: "an empty frame", end: "the end card" };

// One shape for both kinds of timeline: the weekly builder writes { type, a, dur }, a clip's own build { kind, from, to }.
const norm = (s) => { const from = s.a ?? s.from ?? 0; return { kind: s.type || s.kind || null, from, to: s.dur != null ? from + s.dur : s.to ?? from }; };

// timeline.json's contents -> null when the opening holds, else the reason in one line.
export function openingWhy(tl) {
  const shots = (tl?.shots || []).map(norm).sort((x, y) => x.from - y.from);
  if (!shots.length || shots.some((s) => !s.kind)) return "it was built before the opening rule; build it again";
  const early = shots.find((s) => s.from < OPENING.picturesUntil - 0.05 && !PICTURE.has(s.kind));
  if (early) return `it shows ${NAMES[early.kind] || early.kind} at ${early.from.toFixed(1)} s; the first ${OPENING.picturesUntil} s are footage or a photograph`;
  const long = shots.find((s) => PAGE.has(s.kind) && s.to - s.from > OPENING.longestPage + 0.05);
  if (long) return `it holds a page of text for ${(long.to - long.from).toFixed(1)} s at ${long.from.toFixed(1)} s; ${OPENING.longestPage} s is the most`;
  const hook = tl.hook;
  if (!hook?.text) return "nothing is written on its first frame; it needs one large line";
  if (!(hook.from <= OPENING.hookBy) || !(hook.to - hook.from >= OPENING.hookFor)) return `its opening line has to be up by ${OPENING.hookBy} s and stay ${OPENING.hookFor} s`;
  return null;
}

// The same, for a built folder (a clip's out folder, or reel-real).
export function openingWhyIn(dir) {
  let tl;
  try { tl = JSON.parse(readFileSync(join(dir, "work", "timeline.json"), "utf8")); } catch { return "it has no timeline to check its opening by; build it again"; }
  return openingWhy(tl);
}

// The weekly builder's picture track with its first seconds given to the released video, when there is
// one: a page, map or title card planned there is replaced. Without a video the plan is unchanged, and
// openingWhy keeps the reel out of the rotation.
export function footageFirst(shots, videoId) {
  if (!videoId) return shots;
  return shots.map((s) => (s.a < OPENING.picturesUntil - 0.05 && !PICTURE.has(s.type) ? { type: "footage", id: videoId, a: s.a, dur: s.dur, item: s.item } : s));
}
