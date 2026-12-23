#!/usr/bin/env node
// The queue and rotation for the short-video clips: one slot a day at 18:00 Central, filled from the
// clips that have passed the gate (clipReady / reelReady), under the rotation rules in
// docs/superpowers/specs/2026-12-13-short-video-formats-design.md ("Rotation and the queue",
// "When a case moves on").
//
//   node automation/clips-plan.mjs [--today YYYY-MM-DD] [--json]   print the next 14 days (writes nothing)
//
// The queue is clips-queue.json: { slots: [{ date, at, status, draft, key, path, format, case, ... }] }
// with status queued | scheduled | posted | held | skipped. planSlots, holdStale and insertUpdate are
// pure (they return a new queue); writeQueue is the only thing that touches the file.

import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { canonicalSlug } from "./case-canon.mjs";
import { clipReady, reelReady, reelRulesWhy, setOf } from "./reel-real/gate.mjs";
import { openingWhyIn } from "./reel-real/opening.mjs";
import { CONVICTED, NOT_A_VERDICT } from "./reel-real/formats/twostories.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const QUEUE_FILE = join(here, "clips-queue.json");
export const VIEWS_FILE = join(here, "clips-views.json");
export const DRAFTS_DIR = join(here, "studio", "drafts");
export const DAYS = 14;
// The days a clip goes out: Tuesday and Friday (0 is Sunday), since 2026-12-22. Of the accounts checked that
// day the ones posting about ten times a month had the highest typical views, and the ones posting daily or
// more the lowest; two a week is also what can be made to the standard. Fewer good ones, never a filler.
export const POST_DAYS = [2, 5];
const SERIES_DAYS = [0, 2, 4]; // Monday, Wednesday, Friday as offsets from the Monday
const HISTORY_DAYS = 7; // skipped and held days kept so the rules see the week behind today

const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// The date in Chicago, where the show is posted from: every clips "today" (the plan, the Monday build, --updates,
// the posting helper) is this date, never the UTC one, which is a day ahead from 6 p.m. (7 p.m. in summer).
const CHI_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });
export const chicagoToday = (now = new Date()) => CHI_DATE.format(now);
const dayOf = (v) => String(v || "").slice(0, 10);
const clone = (o) => JSON.parse(JSON.stringify(o));
const emptyQueue = () => ({ slots: [] });

// The UTC instant of 18:00 America/Chicago on a date (CST is UTC-6, CDT UTC-5; the zone says which).
const CHI = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" });
export function chicagoAt(date) {
  const [y, m, d] = date.split("-").map(Number);
  for (const off of [5, 6]) {
    const t = new Date(Date.UTC(y, m - 1, d, 18 + off));
    const p = Object.fromEntries(CHI.formatToParts(t).map((x) => [x.type, x.value]));
    if (p.hour === "18" && p.day === String(d).padStart(2, "0")) return t.toISOString().replace(".000Z", "Z");
  }
  throw new Error(`no 18:00 Chicago on ${date}`);
}

export function slotsFrom(dateIso, days) {
  return Array.from({ length: days }, (_, i) => { const date = addDays(dateIso, i); return { date, at: chicagoAt(date) }; });
}

// ---- slots -----------------------------------------------------------------------------------------

const caseOf = (item) => canonicalSlug(item.caseSlug || item.case);
function slotFor(item, w, extra = {}) {
  return {
    date: w.date, at: w.at, status: "queued", draft: item.draft, key: item.key, path: item.path, format: item.format,
    case: caseOf(item), caseSlug: item.caseSlug, ...(item.part ? { part: item.part } : {}), hook: item.hook || undefined,
    coverKind: item.coverKind || null, coverStyle: item.coverStyle || null, centre: item.centre || null, ...extra,
  };
}
const taken = (s) => s && s.status !== "skipped" && s.status != null; // a day that holds a clip
const idOf = (s) => `${s.draft}/${s.key}`;

// ---- stale cases ------------------------------------------------------------------------------------

// A completed change in where the accused stands: convicted, sentenced, pleaded, acquitted, charged,
// arrested, released, a conviction vacated, charges dismissed, a mistrial or a new trial ordered. The
// verdict and plea patterns are twostories' (CONVICTED); a sentence that is hedged or still ahead
// (NOT_A_VERDICT: "faces sentencing", "will", "if") is not one. A procedural headline is not a change.
const OTHER_EVENTS = [
  /\bsentenced\b|\bsentences\s+\w+/i,
  /\bconvict(?:ed|s)\b/i,
  /\b(pleaded|pled|pleads|enters?|entered)\s+(a\s+)?(plea of\s+)?(not guilty|guilty|no contest)\b/i,
  /\b(found|declared)\s+not guilty\b|\bacquit(?:ted|s)\b|\bexonerat(?:ed|es)\b|\bpardon(?:ed|s)\b/i,
  /\b(was|were|has been|have been|is)\s+(\w+\s+)?(arrested|charged|indicted|released from|freed)\b|\b(arrests|charges|indicts)\s+\w+/i,
  /\b(conviction|verdict|sentence)s?\b[^.]{0,40}\b(vacated|overturned|reversed|thrown out)\b|\b(vacat(?:es|ed)|overturn(?:s|ed)|reverses|reversed)\b[^.]{0,30}\b(conviction|verdict|sentence)/i,
  /\b(charges?|indictments?|cases?)\b[^.]{0,40}\b(dismissed|dropped|thrown out)\b|\b(dismiss(?:es|ed)|drops?|dropped)\s+(all\s+|the\s+)*(charges|case|indictment)/i,
  /\bmistrial\b|\b(new trial|retrial)\s+(was\s+|is\s+)?(ordered|granted)|\b(orders?|ordered|grants?|granted)\s+(a\s+)?(new trial|retrial)\b/i,
];
export function completedChange(text) {
  for (const sentence of String(text || "").split(/(?<=[.!?])\s+/)) {
    const plain = sentence.replace(/\bnot guilty\b|\bno contest\b/gi, "X");
    if (NOT_A_VERDICT.test(plain)) continue;
    if (CONVICTED.test(sentence) || OTHER_EVENTS.some((r) => r.test(sentence))) return sentence.trim();
  }
  return null;
}

// -> Map<canonical case slug, reason>. updates: approved case updates ({ case_slug, happened_on | approved_at,
// title, summary }); corrections: corrections.json's entries; episodes: { id, slug, title, caseSlug,
// publishDate, audioAudit? }. A case is stale when such an update or correction is dated after its
// episode was published and after the episode's audio was last audited (a re-voiced episode has
// caught up with it).
export function staleReasons(updates, corrections, episodes) {
  const out = new Map();
  for (const ep of episodes || []) {
    if (!ep.caseSlug) continue;
    const base = [dayOf(ep.publishDate || ep.publishedAt), dayOf(ep.audioAudit?.at)].filter(Boolean).sort().pop() || "";
    const group = canonicalSlug(ep.caseSlug);
    const events = [];
    for (const u of updates || []) {
      if (canonicalSlug(u.case_slug) !== group) continue;
      const hit = completedChange(`${u.title || ""}. ${u.summary || ""}`);
      if (hit) events.push({ day: dayOf(u.approved_at || u.happened_on), why: `update "${u.title}" ("${hit.slice(0, 80)}")` });
    }
    for (const c of corrections || []) {
      if (!(c.url && ep.slug && String(c.url).includes(`/${ep.slug}.html`))) continue; // a correction to this episode, not a page that names it
      const hit = completedChange(`${c.wrong || ""} ${c.fixed || ""}`);
      if (hit) events.push({ day: dayOf(c.date), why: `correction ("${hit.slice(0, 80)}")` });
    }
    const late = events.filter((e) => e.day && e.day > base).sort((a, b) => b.day.localeCompare(a.day))[0];
    if (late && !out.has(group)) out.set(group, `${ep.title || ep.slug}: ${late.why} on ${late.day} is a completed change in where the accused stands; held until the episode is corrected and the clip rebuilt`);
  }
  return out;
}
export const staleCases = (updates, corrections, episodes) => new Set(staleReasons(updates, corrections, episodes).keys());

// Queued clips of a stale case go to held with the reason and keep their day; the update format is
// exempt (it carries the new status). A slot held by this rule comes back when the case is no longer stale.
export function holdStale(queue, stale) {
  const q = clone(queue || emptyQueue());
  const why = (c) => (stale instanceof Map ? stale.get(c) : stale?.has(c) ? "its case has a newer development than the episode" : undefined);
  for (const s of q.slots) {
    if (s.status === "queued" && s.format !== "update" && why(s.case)) { s.status = "held"; s.held = why(s.case); s.staleHold = true; }
    else if (s.status === "held" && s.staleHold && !why(s.case)) { s.status = "queued"; delete s.held; delete s.staleHold; }
  }
  return q;
}

// ---- planning ---------------------------------------------------------------------------------------

// Mondays count from the week after the publish date: the first Monday strictly after it.
function mondayAfter(iso) {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 Sunday
  return addDays(iso, ((8 - d) % 7) || 7);
}

// The newest episode's complete series, or null: parts 1..of all in the pool.
function newestSeries(pool) {
  const by = new Map();
  for (const c of pool) if (c.format === "series") by.set(c.draft, [...(by.get(c.draft) || []), c]);
  const sets = [...by.values()].sort((a, b) => String(b[0].publishDate).localeCompare(String(a[0].publishDate)) || String(b[0].draft).localeCompare(String(a[0].draft)));
  const parts = sets[0];
  if (!parts) return null;
  const of = parts[0].of;
  const byIndex = new Map(parts.map((p) => [p.index, p]));
  const all = Array.from({ length: of }, (_, i) => byIndex.get(i + 1));
  return of > 1 && of <= SERIES_DAYS.length && all.every(Boolean) ? all : { incomplete: parts };
}

// queue + the clips that passed the gate -> the queue with the next 14 days filled. Slots already
// posted, scheduled or held are never touched; a queued slot stays as it is; a skipped day is tried again.
// pool items: { draft, key, format, caseSlug, publishDate, index?, of?, part?, coverKind, coverStyle, centre, path }.
// opts.stale: Map or Set of canonical case slugs whose queued clips are held first.
// opts.postDays: the weekdays a clip may be given (0 is Sunday); null is every day. A series keeps its own days.
export function planSlots(queue, pool, { today, views = {}, stale = null, days = DAYS, postDays = null } = {}) {
  let q = clone(queue || emptyQueue());
  // Posted slots are never trimmed: the file is the permanent record of what posted and its centre.
  q.slots = (q.slots || []).filter((s) => s.status === "posted" || s.date >= addDays(today, -HISTORY_DAYS));
  if (stale) q = holdStale(q, stale);
  const notes = [];
  const by = new Map(q.slots.map((s) => [s.date, s]));
  // A queued or scheduled slot takes the pool's current centre, so a queue made before centres were resolved
  // to the file's bytes heals on its next replan. Only the recorded centre moves; posted and held never change.
  const poolBy = new Map(pool.map((c) => [`${c.draft}/${c.key}`, c]));
  for (const sl of q.slots) {
    const pc = (sl.status === "queued" || sl.status === "scheduled") ? poolBy.get(`${sl.draft}/${sl.key}`) : null;
    if (pc) sl.centre = pc.centre || null;
  }
  const win = slotsFrom(today, days);
  for (const w of win) if (!by.has(w.date) || by.get(w.date).status === "skipped") by.set(w.date, { date: w.date, at: w.at, status: null });
  const isOpen = (d) => by.has(d) && by.get(d).status == null;
  const staleCase = (c) => (stale instanceof Map ? stale.has(c) : stale?.has(c));

  // The newest episode's series: Monday, Wednesday and Friday of the week after it publishes. All or none.
  const series = newestSeries(pool);
  if (series && series.incomplete) notes.push(`series of ${series.incomplete[0].draft} is incomplete in the pool (${series.incomplete.length} of ${series.incomplete[0].of} parts) and was not queued`);
  else if (series && !q.slots.some((s) => s.draft === series[0].draft && s.format === "series")) {
    const monday = mondayAfter(dayOf(series[0].publishDate));
    const dates = series.map((_, i) => addDays(monday, SERIES_DAYS[i]));
    const ok = dates.every((d) => by.has(d) && (by.get(d).status == null || by.get(d).status === "queued"));
    if (staleCase(caseOf(series[0]))) notes.push(`series of ${series[0].draft} is not queued: its case is stale`);
    else if (!ok) { if (dates.some((d) => d >= today)) notes.push(`series of ${series[0].draft} not queued: ${dates.join(", ")} are not all free in the window`); }
    else series.forEach((p, i) => by.set(dates[i], slotFor(p, { date: dates[i], at: chicagoAt(dates[i]) }, { series: true })));
  }

  const slots = () => [...by.values()].filter(taken);
  const used = () => new Set(slots().map(idOf));
  // The same material of the same episode (a raw centre like doc:doc1 only means something inside one draft), or,
  // for a centre resolved to the file's bytes (sha:...) or a footage-library clip (lib:..., global to its case), the same material of the same case from any episode.
  const centreKey = (x) => (x.centre ? (/^(sha|lib):/.test(String(x.centre)) ? `${caseOf(x)}|${x.centre}` : `${x.draft}|${x.centre}`) : null);
  const centres = () => new Set(slots().map(centreKey).filter(Boolean));
  const casePool = pool.filter((c) => c.format !== "series" && c.format !== "update" && !staleCase(caseOf(c)));

  for (const w of win) {
    if (!isOpen(w.date)) continue;
    if (postDays && !postDays.includes(new Date(`${w.date}T00:00:00Z`).getUTCDay())) { by.set(w.date, { date: w.date, at: w.at, status: "skipped", reason: "not a posting day" }); continue; }
    const prev = by.get(addDays(w.date, -1)), next = by.get(addDays(w.date, 1));
    const around = [prev, next].filter(taken);
    const all = slots();
    const usedIds = used(), usedCentres = centres();
    const ok = (c) => {
      if (usedIds.has(`${c.draft}/${c.key}`)) return false;
      if (centreKey(c) && usedCentres.has(centreKey(c))) return false;
      const cs = caseOf(c);
      if (around.some((s) => s.format === c.format || s.case === cs)) return false;
      if (c.coverKind && around.some((s) => s.coverKind === c.coverKind && s.coverStyle === c.coverStyle)) return false;
      for (let k = 0; k < 7; k++) { // every 7-day window that holds this day
        const from = addDays(w.date, k - 6), to = addDays(w.date, k);
        if (all.filter((s) => s.format === c.format && s.date >= from && s.date <= to).length + 1 > 2) return false;
      }
      return true;
    };
    const uses = (cs) => all.filter((s) => s.case === cs).length;
    const had = (c) => all.filter((s) => s.case === caseOf(c) && s.format === c.format).length;
    const pick = casePool.filter(ok).sort((a, b) =>
      (views[caseOf(b)] || 0) - (views[caseOf(a)] || 0) || had(a) - had(b) || uses(caseOf(a)) - uses(caseOf(b))
      || caseOf(a).localeCompare(caseOf(b)) || `${a.draft}/${a.key}`.localeCompare(`${b.draft}/${b.key}`))[0];
    by.set(w.date, pick ? slotFor(pick, w) : { date: w.date, at: w.at, status: "skipped", reason: casePool.length ? "nothing in the pool fits the rotation rules that day" : "no clip has passed the gate" });
  }

  q.slots = [...by.values()].filter((s) => s.status != null).sort((a, b) => a.date.localeCompare(b.date));
  q.planned = new Date().toISOString();
  q.notes = notes;
  return q;
}

// An approved update's clip takes the first day in the next six (tomorrow through today + 6, the week the update count sees) that is not pinned (a
// series day, or one already posted or scheduled) and whose insertion keeps the rotation. Every movable slot
// from there moves back one movable day, and a skipped day absorbs the push. Each candidate day is tried on a
// copy by the same code that then does the real insertion (place), and is acceptable only when (1) the slot
// before the update and the slot after it are neither an update nor the clip's case, and (2) no pair of
// consecutive days that the shift made neighbours (and were not before) shares a format or a case. When no
// day of the six does, the update takes the first unpinned day anyway (timeliness wins) and q.notes says so.
// -> a new queue.
export function insertUpdate(queue, clip, today) {
  const q = clone(queue || emptyQueue());
  const by = new Map(q.slots.map((s) => [s.date, s]));
  const pinned = (s) => s && (s.series || s.status === "posted" || s.status === "scheduled");
  const counts = (s) => s && s.status !== "skipped" && s.status !== "held";
  const slot = slotFor({ ...clip, format: "update" }, { date: "", at: "" });
  const mine = caseOf(slot);
  const breaks = (s) => counts(s) && (s.format === "update" || caseOf(s) === mine);
  const free = (d) => !pinned(by.get(d));
  // Put the update on d and carry the slots forward over pinned days until an empty or skipped day absorbs
  // the push. -> { map, origin } where origin maps each new slot object to the object it came from.
  const place = (d0) => {
    const map = new Map(by), origin = new Map();
    let carry = slot, from = null;
    for (let d = d0; ; d = addDays(d, 1)) {
      const here = map.get(d);
      if (pinned(here)) continue;
      const put = { ...carry, date: d, at: chicagoAt(d) };
      origin.set(put, from);
      map.set(d, put);
      if (!here || here.status === "skipped") break;
      carry = here; from = here;
    }
    return { map, origin };
  };
  const adjacent = new Set(); // "i|j": the original slots that sat on consecutive days
  const index = new Map(q.slots.map((s, i) => [s, i]));
  for (const s of q.slots) { const n = by.get(addDays(s.date, 1)); if (n) adjacent.add(`${index.get(s)}|${index.get(n)}`); }
  const seams = (d, p) => {
    const here = p.map.get(d);
    return [p.map.get(addDays(d, -1)), p.map.get(addDays(d, 1))].filter((s) => s && s !== here && breaks(s));
  };
  const keeps = (d, p) => {
    if (seams(d, p).length) return false;
    for (const [date, s] of p.map) {
      const n = p.map.get(addDays(date, 1));
      if (!n || p.origin.has(s) && p.origin.get(s) === null || p.origin.has(n) && p.origin.get(n) === null) continue; // the update's own seams are checked above
      if (!counts(s) || !counts(n)) continue;
      const os = p.origin.has(s) ? p.origin.get(s) : s, on = p.origin.has(n) ? p.origin.get(n) : n;
      if (adjacent.has(`${index.get(os)}|${index.get(on)}`)) continue; // they were neighbours before
      if (s.format === n.format || caseOf(s) === caseOf(n)) return false;
    }
    return true;
  };
  let first = null, chosen = null, d = addDays(today, 1);
  for (let i = 0; i < 6; i++, d = addDays(d, 1)) {
    if (!free(d)) continue;
    if (first == null) first = d;
    if (keeps(d, place(d))) { chosen = d; break; }
  }
  if (chosen == null) {
    chosen = first;
    if (chosen == null) { chosen = addDays(today, 1); while (!free(chosen)) chosen = addDays(chosen, 1); }
    const nb = seams(chosen, place(chosen))[0];
    q.notes = q.notes || [];
    q.notes.push(`update ${slot.draft}/${slot.key} on ${chosen} sits beside ${nb ? `${nb.format} ${caseOf(nb)}` : "no clip"}; no day in the next six kept the rotation`);
  }
  q.slots = [...place(chosen).map.values()].sort((a, b) => a.date.localeCompare(b.date));
  return q;
}

// ---- the file ---------------------------------------------------------------------------------------

// A file that does not exist reads as the default; any other failure (a locked file, a corrupt one)
// throws, so nothing is ever written over a queue or a posted list that could not be read.
export function readJsonFile(file, fallback) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return fallback; throw e; }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${file} is not valid JSON (${e.message}); left untouched`); }
}
export function readQueue(file = QUEUE_FILE) {
  return readJsonFile(file, emptyQueue());
}
// Re-read the file, apply the change, write a temp file and rename it over the queue, so a slot another
// writer changed since the caller last looked survives.
export function writeQueue(file, mutate) {
  const next = mutate(readQueue(file)) ?? null;
  if (!next) throw new Error("writeQueue: mutate returned nothing");
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, file);
  return next;
}

export function readViews(file = VIEWS_FILE) {
  return readJsonFile(file, {}).views || {};
}
// Episode ids whose weekly reel is already on TikTok; nothing else records posting yet.
export function readPosted(file = VIEWS_FILE) {
  return readJsonFile(file, {}).posted || [];
}

// ---- the pool ---------------------------------------------------------------------------------------

// A clip's centre in terms of the file itself, so two episodes that use the same PDF share it. doc:<id> becomes
// sha:<16 hex>, doc:<id>:p<n> sha:<16 hex>:p<n>, footage:lib-<id> lib:<id>, other footage:<id> sha:<16 hex>; what cannot be resolved is unchanged.
export function materialCentre(centre, sources) {
  if (centre == null) return null;
  const m = /^(doc|footage):([^:]+)(:p\d+)?$/.exec(String(centre));
  if (!m) return centre;
  if (m[1] === "footage" && m[2].startsWith("lib-")) return `lib:${m[2].slice(4)}`;
  const e = (sources?.[m[1] === "doc" ? "documents" : "footage"] || []).find((x) => x?.id === m[2]);
  const sha = typeof e?.sha256 === "string" ? e.sha256.slice(0, 16) : "";
  return sha.length === 16 ? `sha:${sha}${m[1] === "doc" ? m[3] || "" : ""}` : centre;
}

// Every clip that has passed the gate, from the drafts' episode.json records: the format clips and the
// episode reels not yet posted to TikTok. A reel is taken only when it was built under the current rules
// (gate.mjs REEL_RULES) and passes reelReady; a built reel left out for either is listed in `excluded`
// ({ id, title, reason }) so the Monday message can say so. Read-only.
export function buildPool(draftsDir = DRAFTS_DIR, { today, posted = [] } = {}) {
  const pool = [], episodes = [], excluded = [];
  if (!existsSync(draftsDir)) return { pool, episodes, excluded };
  for (const id of readdirSync(draftsDir)) {
    let ep;
    try { ep = JSON.parse(readFileSync(join(draftsDir, id, "episode.json"), "utf8")); } catch { continue; }
    if (!ep.publishDate || (today && ep.publishDate > today)) continue;
    const dir = join(draftsDir, id);
    episodes.push({ id, slug: ep.slug, title: ep.title, caseSlug: ep.caseSlug, publishDate: ep.publishDate, audioAudit: ep.audioAudit });
    const base = { draft: id, caseSlug: ep.caseSlug, publishDate: ep.publishDate };
    for (const c of ep.clips || []) {
      if (c.postedTikTok || c.posted?.tiktok || !clipReady(dir, ep, c).ok || openingWhyIn(join(dir, c.dir))) continue;
      const set = setOf(c);
      let sources = null;
      if (c.centre) { try { sources = JSON.parse(readFileSync(join(dir, c.dir, "sources.json"), "utf8")); } catch { sources = null; } }
      pool.push({ ...base, key: c.key, format: c.format, path: `${id}/${c.dir}`, ...(set ? { index: set.index, of: set.of, part: c.part } : {}), hook: c.hook,
        coverKind: c.coverInfo?.kind || null, coverStyle: c.coverInfo?.style || null, centre: materialCentre(c.centre, sources) || null, builtAt: c.builtAt });
    }
    const R = ep.reelReal;
    if (R && !R.postedTikTok && !R.posted?.tiktok && !posted.includes(id)) {
      const why = reelRulesWhy(ep) || (() => { const g = reelReady(dir, ep); return g.ok ? openingWhyIn(join(dir, "reel-real")) : g.reason; })();
      if (!why) pool.push({ ...base, key: "reel", format: "episode", path: `${id}/reel-real`, hook: R.hook, coverKind: R.coverInfo?.kind || null, coverStyle: R.coverInfo?.style || null, centre: R.centre || null, builtAt: R.builtAt });
      else if (R.status === "built") excluded.push({ id, title: ep.title || id, reason: why });
    }
  }
  return { pool, episodes, excluded };
}

// ---- CLI --------------------------------------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : null; };
  const today = opt("--today") || chicagoToday();
  const readJson = (f, d) => { try { return JSON.parse(readFileSync(join(here, f), "utf8")); } catch { return d; } };
  const { pool, episodes, excluded } = buildPool(DRAFTS_DIR, { today, posted: readPosted() });
  const stale = staleReasons(readJson("cases-live.json", {}).updates, readJson("corrections.json", {}).corrections, episodes);
  const q = planSlots(readQueue(), pool, { today, views: readViews(), stale, postDays: POST_DAYS });
  const win = q.slots.filter((s) => s.date >= today);
  if (args.includes("--json")) console.log(JSON.stringify({ today, pool: pool.length, stale: Object.fromEntries(stale), notes: q.notes, excluded, slots: win }, null, 2));
  else {
    console.log(`${pool.length} clips in the pool; ${stale.size} stale case(s)`);
    for (const s of win) console.log(`${s.date} ${s.status.padEnd(8)} ${s.status === "skipped" ? s.reason : `${s.format.padEnd(10)} ${s.case}  ${s.path}${s.status === "held" ? `  HELD: ${s.held}` : ""}`}`);
    for (const n of q.notes) console.log(`note: ${n}`);
    for (const x of excluded) console.log(`reel left out: ${x.title} (${x.id}): ${x.reason}`);
  }
}
