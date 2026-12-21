// Everything that has to be true, and known, about an episode before any short video is cut from
// it: the audited audio, the episode's own real material, the places it names, and every sentence
// that can be cut clean out of the voice track. Shared by the weekly reel and the short-video
// formats. It takes no lock and writes nothing into episode.json: the caller decides what a hold
// or a build does to the draft.
import { readFile, stat, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { discover } from "./material.mjs";
import { officeName } from "./allowlist.mjs";
import { candidates } from "./select.mjs";
import { findPlaces } from "./places.mjs";
import { locate } from "./locate.mjs";
import { asr } from "./items.mjs";
import { canonicalSlug } from "../case-canon.mjs";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");

// Where the case's footage library lives. The hunt files it under the canonical slug, so an episode whose
// caseSlug is an alias still finds it; a library made by hand under the alias keeps working.
export function libraryPathFor(ep, root = join(here, "studio", "footage"), exists = existsSync) {
  const own = ep.caseSlug || ep.slug;
  if (!own) return null;
  const canon = canonicalSlug(own);
  const first = join(root, canon, "sources.json");
  if (exists(first)) return first;
  if (ep.caseSlug && ep.caseSlug !== canon) {
    const alias = join(root, ep.caseSlug, "sources.json");
    if (exists(alias)) return alias;
  }
  return null;
}
export const DRAFTS = join(here, "studio", "drafts");
const readJson = async (p) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };

// The material rule, on its own so it can be tested: the reel needs at least one official
// document line or one piece of official footage that the script itself speaks to. A map alone
// is a place, not the record.
export function holdReason(cands, material) {
  const docLines = cands.filter((c) => c.docs.length).length;
  const footLines = cands.filter((c) => c.footage.length).length;
  if (docLines || footLines) return null;
  const found = `${material.documents.length} official document(s) and ${material.footage.length} official recording(s)`;
  if (!material.documents.length && !material.footage.length) return `no official footage, audio or document in the episode's research (${material.refused.length} source(s) refused as not official, ${material.notUsed.length} not usable). Add a court or agency release to reel-real/material-add.json, or to research.md, and run it again.`;
  return `found ${found}, but no line of the script says what any of them shows, so nothing on screen would match the narration.`;
}

// Narration comes only from audio that was audited clean, as published.
export async function checkAudited(dir, ep, id) {
  for (const f of ["voice.wav", "episode.mp3", "audit-words.json"]) if (!existsSync(join(dir, f))) throw new Error(`${id} has no ${f}; the reel is cut from the audited voice track`);
  const A = ep.audioAudit, mp3 = (await stat(join(dir, "episode.mp3"))).mtimeMs;
  if (!A?.clean || A.partial || !(Date.parse(A.at) >= mp3 - 5000)) throw new Error(`${id}'s audio has not been audited clean since it was rendered; the reel is cut only from audited audio`);
  if ((await stat(join(dir, "audit-words.json"))).mtimeMs < (await stat(join(dir, "voice.wav"))).mtimeMs - 5000) throw new Error(`${id}'s audit-words.json is older than voice.wav; run the episode audit first`);
}

export async function prepareEpisode(id, { say }) {
  const dir = join(DRAFTS, id);
  const epPath = join(dir, "episode.json");
  const ep = await readJson(epPath);
  if (!ep) throw new Error(`no draft ${id}`);
  ep.id = ep.id || id;
  // The line over a clip's hook names the victims. It lives in a committed file because the
  // drafts are not (automation/clip-kickers.json, by draft id or slug).
  if (!ep.clipKicker) {
    const kickers = (await readJson(join(here, "clip-kickers.json"))) || {};
    const k = kickers[id] || kickers[ep.slug];
    if (k) ep.clipKicker = k;
  }
  const REEL = join(dir, "reel-real"), WORK = join(REEL, "work");
  await checkAudited(dir, ep, id);

  await mkdir(WORK, { recursive: true });
  say(`\n== ${ep.title} (${id})`);
  const research = existsSync(join(dir, "research.md")) ? await readFile(join(dir, "research.md"), "utf8") : "";
  const extra = (await readJson(join(REEL, "material-add.json")))?.add || [];
  // Official material picked for the case before its draft existed (automation/case-material.json,
  // committed because the drafts are not), by the case slug cases.json gives it.
  const byCase = ((await readJson(join(here, "case-material.json"))) || {})[ep.caseSlug || ep.slug]?.add || [];
  for (const a of byCase) if (!extra.some((x) => x.url === a.url)) extra.push(a);
  const libPath = libraryPathFor(ep);
  const library = libPath ? await readJson(libPath) : null;
  if (library) for (const s of library.sources || []) for (const c of s.clips || []) { c.abs = join(dirname(libPath), c.file); if (c.audio) c.audioAbs = join(dirname(libPath), c.audio); }
  const material = await discover({ draftDir: dir, research, extra, library, say });
  for (const d of material.documents) {
    d.wordsByPage = JSON.parse(await readFile(join(d.dir, "words.json"), "utf8")).words;
    d.officeName = officeName(d.via || d.url, d.office);
  }
  for (const f of material.footage) {
    f.officeName = f.library ? f.office : officeName(f.via || f.url, f.office);
    f.label = (f.linkText || "").replace(/\s+/g, " ").slice(0, 60);
    if (f.kind === "audio" && f.seconds <= 180) {
      const o = join(WORK, `heard-${f.id}.json`);
      if (!existsSync(o)) asr(f.external ? f.file : join(REEL, "src", f.file), o);
      f.heard = JSON.parse(await readFile(o, "utf8")).words;
    }
  }
  say(`  material: ${material.documents.length} document(s), ${material.footage.length} recording(s); ${material.refused.length} source(s) refused, ${material.notUsed.length} not usable`);
  const places = await findPlaces(ep.script, { cacheFile: join(WORK, "places.json"), say });
  let cands = candidates(ep.script, material, places);
  // Every sentence the reel could use is found in the voice track before anything is chosen. One
  // the clone ran straight into its neighbour, with no pause to cut in, is set aside: the reel
  // audit would hold a cut through sound (Kohberger, 2026-12-09: three lines cut on sound).
  const hadStatus = cands.some((c) => c.status);
  // A sentence tight only where it meets its neighbour in the same paragraph can still go in, as
  // one cut with that neighbour (Kohberger's "sentenced to life" runs straight into "But in July
  // 2026"): it is marked to bring the neighbour along, and the neighbour's far side must be clean.
  const aside = [];
  const byN = new Map(cands.map((c) => [c.n, c]));
  const cuts = new Map();
  const cutOf = async (c) => { if (!cuts.has(c.n)) { try { cuts.set(c.n, (await locate(dir, [{ id: `s${c.n}`, text: c.text }]))[0]); } catch (e) { cuts.set(c.n, { error: e.message }); } } return cuts.get(c.n); };
  // Adjacent in the script is adjacent in voice.wav, across a paragraph break too.
  const sameParagraph = (a, b) => !!(a && b && b.n === a.n + 1);
  for (const c of cands.filter((x) => x.material || x.status || x.question)) {
    const L = await cutOf(c);
    if (L.error) { c.cut = L.error; aside.push(c.n); continue; }
    if (!L.tight) continue;
    const prev = byN.get(c.n - 1), next = byN.get(c.n + 1);
    let ok = true;
    if (L.tightStart) { const P = sameParagraph(prev, c) ? await cutOf(prev) : null; if (P && !P.error && !P.tightStart) { c.joinPrev = prev.n; c.joinPrevText = prev.text; c.joinPrevInQuote = !!prev.inQuote; } else ok = false; }
    if (L.tightEnd) { const N = sameParagraph(c, next) ? await cutOf(next) : null; if (N && !N.error && !N.tightEnd) c.joinNext = next.n; else ok = false; }
    if (!ok) { c.cut = L.tight; delete c.joinPrev; delete c.joinPrevText; delete c.joinNext; aside.push(c.n); }
  }
  if (aside.length) say(`  ${aside.length} sentence(s) set aside, no clean pause to cut them on: ${aside.slice(0, 20).join(", ")}${aside.length > 20 ? ", ..." : ""}`);
  // Sentences an earlier audit of this reel caught (a word heard wrong twice, a join on sound)
  // stay out: reel-real/exclude.json, written by the retry in makeReel.
  const excluded = (await readJson(join(REEL, "exclude.json")))?.sentences || [];
  for (const x of excluded) { const c = byN.get(x.n); if (c && !c.cut) { c.cut = `the reel audit caught it before: ${x.why}`; aside.push(c.n); } }
  for (const c of cands) if ((c.joinPrev != null && byN.get(c.joinPrev)?.cut && excluded.some((x) => x.n === c.joinPrev)) || (c.joinNext != null && byN.get(c.joinNext)?.cut && excluded.some((x) => x.n === c.joinNext))) c.cut = "its neighbour is excluded";
  cands = cands.filter((c) => !c.cut);
  let hold = null;
  if (hadStatus && !cands.some((c) => c.status)) hold = "every sentence that says where the accused stands runs into the next one in the voice track with no pause, so it cannot be cut clean, and a reel does not go out without it. Re-voice that paragraph with episode-repair.mjs, then run this again.";
  else hold = holdReason(cands, material);
  return { id, dir, epPath, ep, REEL, research, material, places, cands, byN, aside, hadStatus, hold };
}
