// Format 6, The update: a case moved. When case-watch.mjs and update-gate.mjs approve an update for
// a case that has a published episode, a 15 to 27 s clip goes out ahead of the queue (clips-plan.mjs
// insertUpdate): the approved update sentence voiced in Cory's clone, the date of the development
// large, and official material under it. News never appears on screen.
//
// The sentence voiced is the gate-approved summary (the title when the summary is empty), word for
// word; nothing is rewritten, and presumption of innocence is the gate's and the sentence's, not this
// file's. It is voiced fresh (voice-line.mjs), because no episode carries it, and then audited like any
// repair: audio-compare.mjs against its text, a flagged word heard again on its own by audio-confirm.mjs,
// and a finding that comes back as itself re-voices on the next seed, up to three, then holds. The clip
// audit (reel-real/audit.mjs) listens to the finished clip once more.
//
// The picture is a document: the update's own source when it is an official page the episode's
// material already holds (the page that says it highlighted), else the episode's strongest document.
// An update's URL is never fetched or drawn here; a news article is not a source of the picture.
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalSlug } from "../../case-canon.mjs";
import { officialSource } from "../allowlist.mjs";
import { indexPage, matchOnPage } from "../select.mjs";
import { seriesHook, HOOK_LINES } from "../lines.mjs";
import { compareWords } from "../../audio-compare.mjs";
import { confirmFindings } from "../../audio-confirm.mjs";
import { spoken, pronounceOk } from "../../pronounce.mjs";
import { voiceLine } from "../../voice-line.mjs";
import { chicagoToday } from "../../clips-plan.mjs";

export const NAME = "update";
export const SECONDS = [15, 27];
export const WINDOW_DAYS = 7;
export const PER_WEEK = 2;
// Seeds are tried in turn (episode-repair's own: 7 + 101 * round); a third confirmed finding holds the clip.
export const SEEDS = [108, 209, 310];
// A sentence read at about 2.5 words a second must fit under the format's length with the end card.
export const MAX_WORDS = 60;
// Silence either side of the voiced line, so the cut edges sit at the pause floor (audit CLIPPED).
const LEAD = 0.25;
// A short sentence is held over its document for up to this long rather than lengthened.
const BEAT_MAX = 5;
const TARGET = SECONDS[0] + 0.5;
const HERE = dirname(fileURLToPath(import.meta.url));
const AUTO = join(HERE, "..", "..");

const dayNumber = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
// The Chicago date (clips-plan.mjs chicagoToday), as every clips "today" is.
export const todayIso = (now = new Date()) => chicagoToday(now);
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
export const dateText = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const longDate = (iso) => `${LONG[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;

/** Approved, dated within the last 7 days (not in the future). row: a cts_case_updates row. */
export function isEligible(row, today) {
  if (!row || !row.approved_at || !/^\d{4}-\d{2}-\d{2}/.test(String(row.happened_on || ""))) return false;
  const age = dayNumber(today) - dayNumber(String(row.happened_on).slice(0, 10));
  return age >= 0 && age <= WINDOW_DAYS;
}

/**
 * One update per event: rows of the same case (its surviving slug) and the same happened_on collapse to
 * the latest approved row (the same event reported by several outlets), newest event first.
 */
export function onePerEvent(rows) {
  const best = new Map();
  for (const r of rows) {
    const k = `${canonicalSlug(r.case_slug)}|${String(r.happened_on).slice(0, 10)}`, b = best.get(k);
    if (!b || String(r.approved_at) > String(b.approved_at) || (r.approved_at === b.approved_at && r.id > b.id)) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => String(b.happened_on).localeCompare(String(a.happened_on)) || a.id - b.id);
}

/** The sentence the clip voices: the approved summary, else the approved title, exactly as stored. */
export const sentenceOf = (row) => String(row?.summary || "").trim() || String(row?.title || "").trim();

/** The approved updates since an instant, read-only, through the community functions' own Supabase client. */
export async function approvedUpdates(sinceIso, { sb } = {}) {
  const since = new Date(sinceIso).toISOString();
  let read = sb;
  if (!read) {
    if (!process.env.SUPABASE_URL) await (await import("../../community/env.mjs")).loadEnv();
    read = (await import("../../community/lib.js")).sb;
  }
  return (await read(`cts_case_updates?select=id,case_slug,happened_on,title,summary,url,approved_at&status=eq.approved&approved_at=gte.${since}`)) || [];
}
const sinceFor = (today) => new Date(`${today}T00:00:00Z`).getTime() - WINDOW_DAYS * 86400000;

// ---- the picture ---------------------------------------------------------------------------------------

const addressOf = (u) => { try { const x = new URL(u); return `${x.hostname.toLowerCase().replace(/^www\./, "")}${decodeURIComponent(x.pathname).replace(/\/+$/, "").toLowerCase()}`; } catch { return null; } };

// The page of a document that says what the sentence says, with the words to highlight; null when none does.
function pageFor(doc, text) {
  let best = null;
  for (const [p, pg] of Object.entries(doc.wordsByPage || {})) {
    const m = matchOnPage(text, indexPage(pg.words || []));
    if (m && (!best || m.score > best.score)) best = { page: +p, from: m.from, to: m.to, score: m.score };
  }
  return best;
}

/**
 * The document the clip shows: { doc, own, why, at? } or null when the episode holds none.
 * own: it is the update's own source, an official page the episode's material has; `at` is the page and
 * words that carry the sentence. Otherwise the episode's strongest document, the one its script leans on
 * most (then the longest). A URL that is not official, or that the episode never downloaded, is not drawn.
 */
export function pictureDoc(prep, row) {
  const docs = prep.material?.documents || [];
  if (!docs.length) return null;
  const src = officialSource(row.url || "");
  if (src.ok) {
    const mine = addressOf(row.url);
    const d = docs.find((x) => mine && (addressOf(x.url) === mine || (x.via && addressOf(x.via) === mine)));
    if (d) return { doc: d, own: true, why: `the update's own source, ${src.office}`, at: pageFor(d, sentenceOf(row)) };
  }
  const use = new Map();
  for (const c of prep.cands || []) for (const m of c.docs || []) use.set(m.doc, (use.get(m.doc) || 0) + (m.score || 1));
  const doc = [...docs].sort((a, b) => (use.get(b.id) || 0) - (use.get(a.id) || 0) || (b.pages || 0) - (a.pages || 0) || String(a.id).localeCompare(String(b.id)))[0];
  const why = src.ok ? "the update's official source is not among the episode's documents" : `the update's link is not shown (${src.reason})`;
  return { doc, own: false, why: `${why}; the episode's strongest document stands in` };
}

function pictureFor(pick) {
  const { doc, own, at } = pick;
  return (items, { endAt }) => {
    const cam = items.find((i) => i.kind === "camera") || items[0];
    const title = { type: "title", doc: doc.id };
    // The update's own page, with its words highlighted, comes up a third of the way in.
    if (own && at) {
      const turn = Math.min(Math.max(3.8, endAt * 0.35), endAt - 3);
      return [
        { ...title, a: 0, dur: +turn.toFixed(3), item: cam.id },
        { type: "doc", doc: doc.id, page: at.page, hl: [[at.from, at.to]], range: [at.from, at.to], turn: true, a: +turn.toFixed(3), dur: +(endAt - turn).toFixed(3), item: cam.id },
      ];
    }
    return [{ ...title, a: 0, dur: +endAt.toFixed(3), item: cam.id }];
  };
}

// ---- voicing, audited -----------------------------------------------------------------------------------

const probeSeconds = (file) => parseFloat(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8", windowsHide: true }).stdout);
// The same line with LEAD seconds of silence either side.
async function padWav(file) {
  const out = file.replace(/\.wav$/, "-padded.wav");
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", file, "-af", `adelay=${Math.round(LEAD * 1000)}:all=1,apad=pad_dur=${LEAD}`, "-ar", "48000", "-ac", "1", out], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`padding the voiced line: ${(r.stderr || "").slice(-300)}`);
  return { file: out, dur: probeSeconds(out), lead: LEAD };
}

/**
 * Voice text and listen to it: -> { file, dur, lead, heard, seed, tries } or { hold, tries }.
 * Each try is audited like a repair (compareWords, then the second listen); a finding the second listen
 * does not reproduce is the transcriber's and is recorded as unstable, not held. A finding that comes back
 * as itself re-voices on the next seed. deps are for tests.
 */
export async function voiceUpdate(ep, text, workDir, deps = {}) {
  const { voice = voiceLine, probe = probeSeconds, finish = padWav, compare = compareWords, confirm = confirmFindings, say = () => {} } = deps;
  const audioOk = [...(ep.audioOk || []), ...pronounceOk()];
  const paras = [spoken(text)];
  const tries = [];
  await mkdir(workDir, { recursive: true });
  for (const seed of SEEDS) {
    const wav = join(workDir, `seed-${seed}.wav`);
    const { file, heard } = await voice(ep, text, wav, { seed });
    const dur = probe(file);
    let kept = compare(paras, heard, audioOk).findings.map((f) => ({ ...f, pi: 0 })), unstable = [];
    if (kept.length) {
      const res = await confirm(file, kept, paras, [[0, dur]], { work: join(workDir, `confirm-${seed}`), asr: join(AUTO, "studio", "asr_words.py"), audioOk, say });
      if (res.ran) { kept = res.kept; unstable = res.dropped; }
    }
    tries.push({ seed, findings: kept.map((f) => `${f.kind}: ${f.text}`), unstable: unstable.map((f) => `${f.kind}: ${f.text}`) });
    if (kept.length) { say(`  update voicing on seed ${seed}: ${kept[0].kind} ${kept[0].text}; trying another seed`); continue; }
    const fin = await finish(file);
    return { ...fin, heard: heard.map((w) => ({ ...w, s: +(w.s + fin.lead).toFixed(2), e: +((w.e ?? w.s) + fin.lead).toFixed(2) })), seed, tries };
  }
  return { hold: `the update sentence was voiced on ${SEEDS.length} seeds and the audit confirmed a finding each time (${tries.map((t) => `${t.seed}: ${t.findings[0]}`).join("; ")}); a person can re-voice it`, tries };
}

// ---- the format -----------------------------------------------------------------------------------------

export default {
  name: NAME, seconds: SECONDS, aerialMax: 1, clone: true,
  // The sentence voiced is the new status: the episode's own status line is neither needed nor shown.
  ownStatus: true,
  // What the clip says about itself where the shared writers would say it came from the episode's voice track.
  narrationSource: "a new voicing, in the clone of the episode's voice, of the case update's approved sentence, audited against its text",
  wordsNote: " The words are the case update as approved for the site, read aloud.",

  variants: async (prep, ctx = {}) => {
    const ep = prep?.ep;
    if (ep?.status !== "published") return { none: "the episode is not published, so a case update has no episode to point at" };
    const today = ctx.today || todayIso();
    let rows;
    try { rows = ctx.updates ?? await approvedUpdates(sinceFor(today)); } catch (e) { return { none: `case updates could not be read: ${e.message}` }; }
    const mine = onePerEvent(rows.filter((r) => isEligible(r, today) && canonicalSlug(r.case_slug) === canonicalSlug(ep.caseSlug)));
    if (!mine.length) return { none: `no approved update dated in the last ${WINDOW_DAYS} days for this case` };
    return mine.map((row) => ({ key: `update-${row.id}`, row }));
  },

  plan: async (prep, variant, ctx = {}) => {
    const { row } = variant;
    const today = ctx.today || todayIso();
    const say = ctx.say || (() => {});
    if (!isEligible(row, today)) return { hold: `update ${row?.id} is not eligible: it has to be approved and dated within ${WINDOW_DAYS} days (older than 7 days is not eligible)` };
    const text = sentenceOf(row);
    if (!text) return { hold: `update ${row.id} has no sentence to voice` };
    const n = text.split(/\s+/).length;
    if (n > MAX_WORDS) return { hold: `the update sentence is ${n} words, too long to be read inside ${SECONDS[1]} s` };
    const pick = pictureDoc(prep, row);
    if (!pick) return { hold: "the episode's material holds no document to show under the update" };

    let cam;
    if (ctx.dry) {
      const secs = n / 2.5 + 0.3;
      cam = { id: "update1", kind: "camera", src: null, start: 0, end: +secs.toFixed(2), text, words: [] };
    } else {
      const workDir = join(prep.dir, "clips", variant.key, "work", "voice");
      const v = await voiceUpdate(prep.ep, text, workDir, ctx);
      await writeFile(join(workDir, "voicing.json"), JSON.stringify({ text, tries: v.tries }, null, 2));
      if (v.hold) return { hold: v.hold };
      cam = { id: "update1", kind: "camera", src: v.file, start: 0, end: +v.dur.toFixed(3), text, words: v.heard };
    }
    cam.cand = { docs: [], footage: [], places: [], status: true };
    const items = [cam];
    // A short sentence is held over its document, to the format's length, rather than lengthened.
    const est = cam.end - cam.start - 0.1 + 3.9;
    if (est < TARGET) items.push({ id: "beat1", kind: "beat", dur: +Math.min(BEAT_MAX, TARGET - est + 0.1).toFixed(1), cand: { docs: [], footage: [], places: [], status: false } });
    say(`  update ${row.id}: "${text.slice(0, 70)}"; picture: ${pick.doc.title} (${pick.why})`);
    return {
      items, hookText: seriesHook(text), hookLines: HOOK_LINES, coverKinds: ["document"], centre: `doc:${pick.doc.id}`,
      // The update is the clip's status; the episode's own last line (older than the update) is not printed under it.
      carriesStatus: true, captionExtra: `Case update dated ${longDate(String(row.happened_on).slice(0, 10))}.`,
      picture: pictureFor(pick),
      overlay: (_items, { endAt }) => ({ clockBig: true, clock: [{ a: 0, b: +endAt.toFixed(3), text: dateText(row.happened_on) }] }),
    };
  },
};

// ---- --updates: build what is eligible, queue it ahead of the rest -----------------------------------------

const idOf = (s) => `${s.draft}/${s.key}`;
/** Update slots within a week of today that still hold a clip. */
export const updatesThisWeek = (queue, today) => (queue?.slots || []).filter((s) => s.format === "update" && s.status !== "skipped" && s.status !== "held" && Math.abs(dayNumber(s.date) - dayNumber(today)) < WINDOW_DAYS);

/**
 * Every eligible update gets one clip, built once, and is put at the front of the queue; at most two
 * a week. Nothing is posted here: the daily posting task posts what clips-post.mjs marks ready.
 * -> { built, queued, held, deferred, skipped, busy? } each a list of { id, key, ... }.
 * deps: fetchRows, listDrafts, queue, clipInfo, make, insert, isReady, say.
 */
export async function buildUpdates({ today = todayIso(), fetchRows, listDrafts, queue, clipInfo, make, insert, isReady = () => false, say = () => {} } = {}) {
  const out = { built: [], queued: [], held: [], deferred: [], skipped: [] };
  const rows = onePerEvent((await fetchRows(sinceFor(today))).filter((r) => isEligible(r, today)));
  const drafts = listDrafts().filter((d) => d.status === "published");
  const queued = () => new Set((queue()?.slots || []).map(idOf));
  const inWeek = updatesThisWeek(queue(), today);
  let used = inWeek.length;
  // One update per case per 7 days: a case with an update already queued this week, or taken in this run, waits.
  const casesUsed = new Set(inWeek.map((s) => canonicalSlug(s.caseSlug || s.case)));
  for (const row of rows) {
    const key = `update-${row.id}`;
    // One row that throws is a hold with the reason; the rows after it are still built (review I5).
    try {
      const draft = drafts.filter((d) => canonicalSlug(d.caseSlug) === canonicalSlug(row.case_slug)).sort((a, b) => String(b.publishDate).localeCompare(String(a.publishDate)))[0];
      if (!draft) { out.skipped.push({ id: row.id, key, why: "its case has no published episode" }); continue; }
      const rec = (draft.clips || []).find((c) => c.key === key);
      if (queued().has(`${draft.id}/${key}`)) { out.skipped.push({ id: row.id, key, draft: draft.id, why: "already in the queue" }); continue; }
      // A crash is retried while the row is inside its 7-day window (the rows here are all eligible, so it is); a content hold never is (R84).
      if (rec?.status === "held" && !/^build failed:/.test(rec.held || "")) { out.held.push({ id: row.id, key, draft: draft.id, why: rec.held }); continue; }
      if (casesUsed.has(canonicalSlug(row.case_slug))) { out.deferred.push({ id: row.id, key, draft: draft.id, why: "one update per case per 7 days, and this case has one" }); continue; }
      if (used >= PER_WEEK) { out.deferred.push({ id: row.id, key, draft: draft.id, why: `two updates a week take a slot, and this week has them` }); continue; }
      if (!(rec?.status === "built" && isReady(draft.id, rec))) {
        say(`building update ${row.id} (${row.case_slug}, ${row.happened_on}) on ${draft.id}`);
        const r = await make("update", draft.id, { key, say, extra: { updates: rows, today } });
        if (r.busy) { out.busy = r.busy; break; }
        if (!r.ready) { out.held.push({ id: row.id, key, draft: draft.id, why: r.reason || r.message }); continue; }
        out.built.push({ id: row.id, key, draft: draft.id });
      }
      insert(clipInfo(draft.id, key), today);
      used++; casesUsed.add(canonicalSlug(row.case_slug));
      out.queued.push({ id: row.id, key, draft: draft.id });
    } catch (e) { out.held.push({ id: row.id, key, why: `build failed: ${e.message}` }); }
  }
  return out;
}
