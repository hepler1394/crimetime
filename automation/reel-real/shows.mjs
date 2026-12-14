// What a clip's caption says is on screen, from what the build credited. Shared by the weekly reel
// (episode-reel-real.mjs) and the short-video formats (episode-clip.mjs) so the two cannot differ.
// A document credit reads "<title>. <office>"; documents are "the court record itself" only when
// every one of them names a court as its office, else "the documents themselves". Released footage and audio
// is "released by the court" when it came from the court (the library's court tier, or a credit naming a
// court), "by the investigators" when it came from an agency, and "by the investigators and the court" for both.
import { createHash } from "node:crypto";

// A short reference of the clip's own, the last line of its caption ("Ref: cts-1a2b3c"): the posting task finds
// a clip already up by this, never by the first line, which two clips of one episode can share (ledger 229).
export const clipRef = (draft, key) => `cts-${createHash("sha1").update(`${draft}/${key}`).digest("hex").slice(0, 6)}`;
export const refLine = (ref) => `Ref: ${ref}`;

const OTHER = /^(Video|Audio|Imagery):/;
const COURT = /\bcourts?\b/i;
const officeOf = (credit) => String(credit).split(/(?<!\b[A-Z])\. /).pop();
// "Video: <office>. <label>" -> the office. The material's own office names come first (the credit is built from
// one, so the longest that the credit starts with is the office); only without them is the text split, and then
// never after a single capital letter ("U.S. District Court for the District of Idaho. Hearing": R84).
const releaserOf = (credit, footage = []) => {
  const body = String(credit).replace(/^(Video|Audio):\s*/, "").trim();
  const named = footage.map((f) => f.officeName).filter((n) => n && (body === n || body.startsWith(`${n}. `))).sort((a, b) => b.length - a.length)[0];
  return named || body.split(/(?<!\b[A-Z])\. /)[0].trim();
};

// footage: the clip's material.footage, for the tier of each recording (optional; without it the credits decide).
export function showsOf(items, credits, footage = []) {
  const shows = [];
  const by = new Set();
  const courtFootage = (f) => !!f && (f.rights === "court" || COURT.test(f.officeName || ""));
  for (const it of items) if (it.kind === "audio") { const f = footage.find((x) => x.id === it.footageId); by.add(courtFootage(f) ? "court" : "investigators"); }
  for (const c of credits) {
    if (!/^(Video|Audio):/.test(c)) continue;
    const office = releaserOf(c, footage);
    by.add(COURT.test(office) || footage.some((f) => f.officeName === office && f.rights === "court") ? "court" : "investigators");
  }
  if (by.size) shows.push(`footage and audio released by ${by.size === 2 ? "the investigators and the court" : by.has("court") ? "the court" : "the investigators"}`);
  const docs = credits.filter((c) => !OTHER.test(c));
  if (docs.length) shows.push(docs.every((c) => /\bcourts?\b/i.test(officeOf(c))) ? "the court record itself" : "the documents themselves");
  if (credits.some((c) => /^Imagery:/.test(c))) shows.push("the place from public aerial imagery");
  return shows;
}
