// What a clip's caption says is on screen, from what the build credited. Shared by the weekly reel
// (episode-reel-real.mjs) and the short-video formats (episode-clip.mjs) so the two cannot differ.
// A document credit reads "<title>. <office>"; documents are "the court record itself" only when
// every one of them names a court as its office, else "the documents themselves".
const OTHER = /^(Video|Audio|Imagery):/;
const officeOf = (credit) => String(credit).split(". ").pop();

export function showsOf(items, credits) {
  const shows = [];
  if (items.some((i) => i.kind === "audio") || credits.some((c) => /^Video:/.test(c))) shows.push("footage and audio released by the investigators");
  const docs = credits.filter((c) => !OTHER.test(c));
  if (docs.length) shows.push(docs.every((c) => /\bcourts?\b/i.test(officeOf(c))) ? "the court record itself" : "the documents themselves");
  if (credits.some((c) => /^Imagery:/.test(c))) shows.push("the place from public aerial imagery");
  return shows;
}
