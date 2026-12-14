// Each reel's cover, from its own material. Cory, 2026-12-09, of the Instagram grid of black
// title cards with the same caution-tape band: "see all thse posts on insta look the same and
// broing". So no shared band and no title card: the most striking frame of this reel (the
// footage, the highlighted line of the document, or the place from the air) with the hook in
// type that reads at thumbnail size. Kind and colour change from one episode to the next: the
// grid puts the newest top-left, so the cover beside this one is the previous episode's and the
// one below it is three back.
import { readFile, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PW } from "./places.mjs";
import { clauseStart, readsCold } from "./select.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const STYLES = ["bottom", "top", "block"];
// What each style looks like, for the variety rule: its dominant colour.
export const STYLE_COLOUR = { bottom: "red", top: "yellow", block: "redblock" };

// The covers of the episodes published before this one, newest first: [{ slug, kind, style }].
// An episode without a real-material reel had the old black title card.
export async function previousCovers(automationDir, slug, n = 3) {
  const eps = (JSON.parse(await readFile(join(automationDir, "studio-episodes.json"), "utf8")).episodes || [])
    .filter((e) => e.date).sort((a, b) => b.date.localeCompare(a.date));
  const drafts = join(automationDir, "studio", "drafts");
  const bySlug = new Map();
  for (const d of await readdir(drafts)) {
    try { const ep = JSON.parse(await readFile(join(drafts, d, "episode.json"), "utf8")); if (ep.slug) bySlug.set(ep.slug, ep); } catch { /* not a draft */ }
  }
  const i = eps.findIndex((e) => e.slug === slug);
  const before = i >= 0 ? eps.slice(i + 1) : eps;
  return before.slice(0, n).map((e) => {
    const c = bySlug.get(e.slug)?.reelReal?.coverInfo;
    return c ? { slug: e.slug, kind: c.kind, style: c.style } : { slug: e.slug, kind: "titlecard", style: "titlecard" };
  });
}

// The kind and style least like the neighbours: the previous cover (beside it) weighs most, the
// one three back (below it in the grid) next, the one two back least.
export function chooseCover(available, prev) {
  const w = [3, 1, 2];
  let best = null;
  for (const kind of available) for (const style of STYLES) {
    let pen = 0;
    prev.forEach((p, k) => { if (p.kind === kind) pen += w[k] || 1; if (p.style === style) pen += w[k] || 1; });
    pen += available.indexOf(kind) * 0.1 + STYLES.indexOf(style) * 0.05;
    if (!best || pen < best.pen) best = { kind, style, pen };
  }
  return best;
}

export const ATTRIBUTED = /\b(believes?|believed|says?|said|alleges?|alleged|accused|according to|told|claims?|claimed|testified|thinks?|thought)\b/i;

// Words in quotation marks go on a cover only when they are printed on the material in its
// picture. 2026-12-10: Kohberger's cover set the police chief's "We cannot say that there is no
// threat to the community." over the affidavit, credited to the affidavit; the affidavit does not
// say it. Footage and aerial frames carry no printed words, so they never carry a quotation.
const normWords = (s) => String(s || "").toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9']+/g, " ").trim();
export function quotesOnMaterial(text, printed) {
  const q = [...String(text).matchAll(/["“]([^"“”]+)["”]/g)].map((m) => normWords(m[1])).filter(Boolean);
  if (!q.length) return true;
  const p = ` ${normWords(printed)} `;
  return q.every((x) => p.includes(` ${x} `));
}

// The cover's words for one picture: the hook, else the sentence heard under that picture, else
// the reel's other sentences in order; the first whose quotations the picture carries.
// A whole line before a cut one: Watts's cover read "Her friend and colleague Nickole Utoft Atkinson..."
// while the reel had whole short lines of its own (2026-12-11). The hook first, then the line heard
// under the cover picture, then the rest of the narration; a line cut with "..." only if none is whole.
export function coverLine({ hook, frame, printed = "", lines = [] }) {
  // Lines other than the hook have to read cold; the hook has passed that check already.
  const all = [hook, ...[frame?.line, ...lines].filter((x) => x && readsCold(x))].filter(Boolean);
  const whole = all.filter((c) => !coverText(c).endsWith("..."));
  for (const c of [...whole, ...all.filter((x) => !whole.includes(x))]) {
    const t = coverText(c);
    // A line with a quotation mark it never opens or closes is the tail of someone's words
    // (Petito's "So why not try to make it as a career?\""), though coverText drops the stray mark.
    const partQuote = ((String(c).match(/["“”]/g) || []).length % 2) === 1;
    if (quotesOnMaterial(partQuote ? `"${t.replace(/["“”]/g, "")}"` : t, printed)) return { text: t, from: c };
  }
  return null;
}

// The words printed on the page a document frame shows ("" for footage and aerial frames).
export async function printedOn(frame) {
  // A frame that carries its own printed words (a recording's captions on screen) says so.
  if (frame?.printed) return String(frame.printed);
  if (!frame?.words || !frame.page) return "";
  try { const w = JSON.parse(await readFile(frame.words, "utf8")); return (w.words?.[String(frame.page)]?.words || []).map((x) => x[4]).join(" "); }
  catch { return ""; }
}

// A short line for the thumbnail, from the hook's own words: the whole sentence up to 90
// characters, else its last clause if that is short, else its first words.
export function coverText(hook) {
  const balanced = (x) => ((x.match(/["“”]/g) || []).length % 2 ? x.replace(/["“”]/g, "") : x);
  const len = (x) => x.replace(/["“”]/g, "").length;
  let t = String(hook).replace(/\s+/g, " ").trim();
  t = t.charAt(0).toUpperCase() + t.slice(1); // a clause of the sentence still opens the cover
  if (len(t) <= 56 && /^["“].*["”]$/.test(t)) return t;
  if (t.length <= 44) return balanced(t);
  // A whole sentence reads better small than a fragment reads large: up to 90 characters stays
  // whole, attribution and all. "Detectives believe all four murders happened between 4:00 and
  // 4:25 a.m." is not "All four murders happened ...": a belief is not printed as a fact.
  if (t.length <= 90 && /[.?!]["”']?$/.test(t)) return balanced(t);
  // Its closing whole sentences, as many as fit: "She was arrested on August 10, 2022. Her sentencing
  // was August 10, 2026." rather than a clause cut at the comma in a date (Miami, 2026-12-11).
  const sents = t.split(/(?<=[.?!]["”'’]?)\s+(?=["“A-Z0-9])/);
  for (let i = 1; i < sents.length; i++) { const tail = sents.slice(i).join(" "); if (len(tail) <= 90 && tail.split(" ").length >= 3 && !ATTRIBUTED.test(sents.slice(0, i).join(" ").split(/(?<=[.?!])\s+/).pop())) return balanced(tail); }
  // Its last clause, unless what comes before it says whose claim the clause is.
  const parts = t.split(/(?<=[,;:—])\s+/);
  for (let i = parts.length - 1; i > 0; i--) {
    if (ATTRIBUTED.test(parts.slice(0, i).join(" "))) break;
    const tail = parts.slice(i).join(" "); if (len(tail) <= 56 && tail.split(" ").length >= 3 && clauseStart(tail.replace(/^["“]/, ""))) return balanced(tail.charAt(0).toUpperCase() + tail.slice(1));
  }
  const out = [];
  for (const w of t.split(" ")) { if ((out.join(" ") + " " + w).length > 52) break; out.push(w); }
  return balanced(out.join(" ").replace(/[,;:]$/, "") + "...");
}

// frames: { footage?: {file, at}, document?: {file, at}, aerial?: {file, at} } taken from the
// reel's own picture track. Writes cover.jpg (1080x1920) and cover-grid.jpg (1080x1350).
export async function makeCover({ reelDir, work, frames, hook, sources, prev, lines = [], say = console.log }) {
  let available = ["footage", "document", "aerial"].filter((k) => frames[k]);
  if (!available.length) throw new Error("no frame to make a cover from");
  // The kind least like the neighbours whose picture can take a line without a quotation it does not carry.
  let pick = null, line = null;
  while (available.length) {
    pick = chooseCover(available, prev);
    line = coverLine({ hook, frame: frames[pick.kind], printed: await printedOn(frames[pick.kind]), lines });
    if (line) break;
    available = available.filter((k) => k !== pick.kind);
  }
  if (!line) throw new Error("every line for the cover quotes words its picture does not carry");
  if (line.from !== hook) say(`  cover: the hook's quotation is not on the ${pick.kind} picture; using "${line.text}"`);
  const fr = frames[pick.kind];
  const still = join(work, `cover-src-${pick.kind}.png`);
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-ss", fr.at.toFixed(2), "-i", fr.file, "-frames:v", "1", still], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`cover frame: ${r.stderr}`);
  const data = { image: pathToFileURL(still).href, text: line.text, style: pick.style, source: sources[pick.kind] || "", accentWords: 2 };
  const { chromium } = await import(pathToFileURL(PW).href);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    await page.addInitScript((d) => { window.COVER = d; }, data);
    await page.goto(pathToFileURL(join(here, "cover.html")).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => window.READY);
    await page.screenshot({ path: join(reelDir, "cover.jpg"), type: "jpeg", quality: 92 });
    await page.screenshot({ path: join(reelDir, "cover-grid.jpg"), type: "jpeg", quality: 92, clip: { x: 0, y: 285, width: 1080, height: 1350 } });
  } finally { await browser.close(); }
  say(`  cover: ${pick.kind}, ${pick.style} (previous: ${prev.map((p) => `${p.kind}/${p.style}`).join(", ") || "none"})`);
  // frames and sources are kept so refreshCover can remake it when its neighbours change.
  return { kind: pick.kind, style: pick.style, colour: STYLE_COLOUR[pick.style], text: data.text, frames, sources };
}

// The credit under the cover says what the picture is, so a quotation over a page is not read as
// the page's words ("We cannot say that there is no threat..." over the Kohberger affidavit was
// the police chief's, not the affidavit's; 2026-12-10).
// The document in the cover picture leads the credit. A document frame records the words.json of
// its page, in work/docs/<first 12 of the file's sha256>/. Watts's cover showed the Weld DA's release
// over a credit for the district court complaint, the first document in the list (2026-12-11).
export function coverDocs(documents = [], frame = null) {
  const p = String(frame?.words || frame?.file || "").replace(/\\/g, "/");
  const hit = documents.find((d) => d.sha256 && p.includes(`/docs/${d.sha256.slice(0, 12)}/`));
  return hit ? [hit, ...documents.filter((d) => d !== hit)] : documents;
}

export function coverSources({ documents = [], footage = [], place = null } = {}) {
  const doc0 = documents[0], foot0 = footage.find((f) => f.kind === "video");
  const office = (x) => x.officeName || x.office || "";
  return {
    footage: foot0 ? `Video: ${office(foot0)}` : "",
    document: doc0 ? `Document: ${doc0.title}, ${office(doc0)}` : "",
    aerial: place ? `Aerial: ${place.label}${place.sub && !place.town ? `, ${place.sub}` : ""}` : "",
  };
}

// Remakes a built reel's cover against the covers now beside it on the grid, from the frames it
// was made from, without touching the reel (the audit gate is on the reel and its upload copy, not
// the cover). Reels built before the frames were kept fall back to work/cover-src-<kind>.png.
export async function refreshCover({ draftDir, ep, automationDir, say = console.log }) {
  const { existsSync, copyFileSync } = await import("node:fs");
  const R = ep.reelReal, reelDir = join(draftDir, "reel-real"), work = join(reelDir, "work");
  const old = R.coverInfo || {};
  const frames = {};
  for (const k of ["footage", "document", "aerial"]) {
    const f = old.frames?.[k];
    if (f?.file && existsSync(f.file)) { frames[k] = f; continue; }
    const src = join(work, `cover-src-${k}.png`), keep = join(work, `cover-keep-${k}.png`);
    if (!existsSync(keep) && existsSync(src)) copyFileSync(src, keep);
    if (existsSync(keep)) frames[k] = { file: keep, at: 0 };
  }
  // Frames kept before they carried their page and sentence: find the shot the build took the cover
  // from (the first highlighted document shot, else the first shot of that kind) in the timeline and
  // its spec, the same choice build.mjs makes.
  let tl = null;
  try { tl = JSON.parse(await readFile(join(work, "timeline.json"), "utf8")); } catch { /* hand-made reel */ }
  const lineFor = (item) => tl?.items?.find((it) => it.id === item)?.text || null;
  if (tl?.shots) {
    for (const k of Object.keys(frames)) {
      const fr = frames[k];
      if (fr.line !== undefined && (k !== "document" || fr.words)) continue;
      const of = tl.shots.map((s, i) => ({ ...s, i })).filter((s) => s.kind === k);
      let shot = null, spec = null;
      if (k === "document") {
        for (const s of of) {
          try { const sp = JSON.parse(await readFile(join(work, `spec-${s.i}.json`), "utf8")); if (s.type === "doc" && sp.hl?.length) { shot = s; spec = sp; break; } if (!spec) spec = sp, shot = s; } catch { /* no spec */ }
        }
      } else shot = of[0] || null;
      if (shot) frames[k] = { ...fr, line: lineFor(shot.item), ...(spec ? { words: spec.words, page: spec.page } : {}) };
    }
  }
  const lines = (tl?.items || []).filter((it) => it.kind === "voice" && it.text).map((it) => it.text);
  // The credit is worked out again from sources.json and the frame, not copied from the last cover.
  let sources = null;
  try {
    const s = JSON.parse(await readFile(join(reelDir, "sources.json"), "utf8"));
    sources = coverSources({ documents: coverDocs(s.documents || [], frames.document), footage: s.footage || [], place: (s.places || [])[0] || null });
  } catch { sources = old.sources || coverSources({}); }
  sources = { ...sources, ...(old.sourceOverride || {}) };
  const prev = await previousCovers(automationDir, ep.slug);
  const hook = R.hook || old.text; // a hand-made reel has no recorded hook, only its cover line
  if (!hook) throw new Error("no hook or cover text to put on the cover");
  const cover = await makeCover({ reelDir, work, frames, hook, sources, prev, lines, say });
  if (old.sourceOverride) cover.sourceOverride = old.sourceOverride;
  return cover;
}

