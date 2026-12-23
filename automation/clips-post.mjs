#!/usr/bin/env node
// The helpers the daily posting task calls (automation/cron/clips-post-task.md). They post nothing:
// the task does that in Chrome. They say what is due, and write down what happened.
//
//   node automation/clips-post.mjs today [--json]        today's slot, and any Instagram post that failed
//                                                        in the last 7 days, first. Exit 2 when nothing is ready.
//   node automation/clips-post.mjs mark <date> [--tiktok <url|failed:reason>] [--instagram <url|failed:reason>] [--force] [--notified]
//                                                        refuses to write failed: over a link unless --force;
//                                                        --notified records that Cory was told the slot cannot be posted
//   (today exits 1 when the queue cannot be read: the task stops and tells Cory)
//   node automation/clips-post.mjs views --json <file>   rewrite clips-views.json's views from what TikTok Studio listed
//                                                        and add its posted ids: { views: { caseSlug: n }, posted: [episodeId] }
//
// The queue is the posting record for clips (posted slots are never trimmed). Nothing here writes a
// draft. An episode reel posted to TikTok also goes into clips-views.json `posted`, which is what keeps
// it out of the pool. Overrides for tests and dry runs: --queue, --drafts, --views-file, --today.

import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { QUEUE_FILE, VIEWS_FILE, DRAFTS_DIR, readQueue, writeQueue, readJsonFile, chicagoToday } from "./clips-plan.mjs";
import { clipReady, reelReady, reelRulesWhy } from "./reel-real/gate.mjs";
import { openingWhyIn } from "./reel-real/opening.mjs";
import { clipRef, refLine } from "./reel-real/shows.mjs";

const RETRY_DAYS = 7;
const PLATFORMS = ["tiktok", "instagram"];

export { chicagoToday };
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isUrl = (v) => /^https?:\/\//i.test(String(v || ""));
const isFailed = (v) => /^failed:/i.test(String(v || ""));

// Which platforms still owe a post on this slot. A slot with no record is due in full on its own day only;
// a slot with a record owes the platforms that recorded a failure.
function platformsDue(slot, today) {
  if (slot.status === "skipped" || slot.status == null) return [];
  const recorded = PLATFORMS.some((p) => slot[p]);
  if (!recorded) return slot.date === today && slot.status !== "posted" ? [...PLATFORMS] : [];
  if (slot.date > today || slot.date < addDays(today, -RETRY_DAYS)) return [];
  return PLATFORMS.filter((p) => isFailed(slot[p]));
}

function readJsonOrNull(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

// The clip a slot points at, through the gate that built it: -> { ready, reason, upload, cover, caption, aiLabel, ref }.
// ref is the clip's own reference; the caption handed over always ends with it (a clip or a weekly reel whose
// caption.txt was written before references were recorded gets it added here), so the task can find the post.
function resolveClip(slot, draftsDir) {
  const dir = join(draftsDir, slot.draft || "");
  const ep = readJsonOrNull(join(dir, "episode.json"));
  const ref = clipRef(slot.draft, slot.key);
  const none = (reason) => ({ ready: false, reason, upload: null, cover: null, caption: null, aiLabel: null, ref });
  if (!ep) return none(`there is no draft ${slot.draft}`);
  if (slot.status === "held") return none(`the slot is held: ${slot.held || "no reason recorded"}`);
  const reel = slot.key === "reel";
  const clip = reel ? null : (ep.clips || []).find((c) => c.key === slot.key);
  if (!reel && !clip) return none(`the draft has no clip ${slot.key}`);
  // A reel built before blur-by-default and the caption rule is never posted from the rotation (gate.mjs REEL_RULES).
  const rules = reel ? reelRulesWhy(ep) : null;
  if (rules) return none(rules);
  const r = reel ? reelReady(dir, ep) : clipReady(dir, ep, clip);
  if (!r.ok) return none(r.reason);
  // Its opening: a line on the first frame, and a picture rather than a page or a map (opening.mjs).
  const opens = openingWhyIn(join(dir, reel ? "reel-real" : clip.dir));
  if (opens) return none(opens);
  let caption = null;
  try { caption = readFileSync(join(dir, reel ? "reel-real" : clip.dir, "caption.txt"), "utf8"); } catch { return none("the clip has no caption.txt"); }
  if (!caption.includes(refLine(ref))) caption = `${caption.trimEnd()}\n\n${refLine(ref)}\n`;
  // TikTok's AI-generated label is on for cloned narration; only the on-camera clip says clone: false.
  return { ready: true, reason: null, upload: r.upload, cover: r.cover, caption, aiLabel: reel ? true : clip.clone !== false, ref };
}

// The posting list for a run: an earlier slot's failed platforms first, then today's. Each item:
// { date, key, episodeId, format, case, platforms, upload, cover, caption, aiLabel, ref, ready, reason, notified }.
export function todaysItems(queue, { today = chicagoToday(), draftsDir = DRAFTS_DIR } = {}) {
  return (queue.slots || []).slice().sort((a, b) => a.date.localeCompare(b.date)).flatMap((slot) => {
    const platforms = platformsDue(slot, today);
    if (!platforms.length) return [];
    // notified: Cory was already told this slot cannot be posted (mark --notified); he is told once, not daily.
    return [{ date: slot.date, key: slot.key ?? null, episodeId: slot.draft ?? null, format: slot.format ?? null, case: slot.case ?? null, platforms, ...resolveClip(slot, draftsDir), notified: !!slot.notified }];
  });
}

// Write what the task saw. Only the platforms given are touched, so a retry of Instagram keeps TikTok's url.
// A failure is never written over a posted link (a mistaken mark would offer the clip again and post it
// twice) unless force is given; the whole mark is refused and nothing is written. marks.notified records
// that Cory was told the slot cannot be posted, so the next run does not tell him again.
export function markSlot(date, marks, { queueFile = QUEUE_FILE, viewsFile = VIEWS_FILE, force = false } = {}) {
  const given = PLATFORMS.filter((p) => marks[p] != null);
  if (!given.length && !marks.notified) throw new Error("nothing to record: give --tiktok and/or --instagram, or --notified");
  for (const p of given) if (!isUrl(marks[p]) && !isFailed(marks[p])) throw new Error(`--${p} must be a url or failed:reason, not "${marks[p]}"`);
  let slot;
  writeQueue(queueFile, (q) => {
    slot = (q.slots || []).find((s) => s.date === date);
    if (!slot) throw new Error(`no slot for ${date}`);
    for (const p of given) if (!force && isFailed(marks[p]) && isUrl(slot[p])) throw new Error(`${date} ${p} already has ${slot[p]}; not writing "${marks[p]}" over it. Nothing was recorded. Pass --force to overwrite a posted link.`);
    for (const p of given) slot[p] = marks[p];
    if (PLATFORMS.some((p) => isUrl(slot[p]))) slot.status = "posted";
    if (marks.notified) slot.notified = new Date().toISOString();
    slot.markedAt = new Date().toISOString();
    return q;
  });
  if (slot.key === "reel" && isUrl(slot.tiktok) && given.includes("tiktok")) {
    writeViews(viewsFile, (v) => { const posted = v.posted || []; if (!posted.includes(slot.draft)) v.posted = [...posted, slot.draft]; return v; });
  }
  return slot;
}

// Read, change and write clips-views.json the way the queue is written: a temp file renamed over it. A file
// that does not exist reads as empty; any other read failure throws and nothing is written.
function writeViews(file, mutate) {
  const next = mutate(readJsonFile(file, {}));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, file);
  return next;
}

// `views`: the scraped TikTok Studio numbers replace views; the episode ids it lists as posted are added to
// posted, and none is ever removed from it.
export function writeViewsFrom(scraped, { viewsFile = VIEWS_FILE, today = chicagoToday() } = {}) {
  const views = scraped?.views;
  if (!views || typeof views !== "object" || Array.isArray(views) || !Object.values(views).every((n) => Number.isFinite(n))) throw new Error("views must be an object of case slug to number");
  const posted = scraped.posted;
  if (posted !== undefined && !(Array.isArray(posted) && posted.every((x) => typeof x === "string"))) throw new Error("posted must be a list of episode ids");
  // posted only grows: a reel the scrape could not match stays listed, so it is never offered again.
  return writeViews(viewsFile, (v) => ({ ...v, asOf: today, views, ...(posted ? { posted: [...new Set([...(v.posted || []), ...posted])] } : {}) }));
}

// ---- CLI --------------------------------------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : null; };
  const cmd = args[0];
  const queueFile = opt("--queue") || QUEUE_FILE, viewsFile = opt("--views-file") || VIEWS_FILE, today = opt("--today") || chicagoToday();
  try {
    if (cmd === "today") {
      const slots = todaysItems(readQueue(queueFile), { today, draftsDir: opt("--drafts") || DRAFTS_DIR });
      if (args.includes("--json")) console.log(JSON.stringify({ today, slots }, null, 2));
      else if (!slots.length) console.log(`${today}: nothing is queued to post`);
      else for (const s of slots) console.log(`${s.date} ${s.key} (${s.episodeId}) -> ${s.platforms.join(" + ")}: ${s.ready ? `READY upload ${s.upload}${s.aiLabel ? ", AI-generated label on" : ""}` : `NOT READY, ${s.reason}`}`);
      process.exit(slots.some((s) => s.ready) ? 0 : 2);
    } else if (cmd === "mark") {
      const date = args[1];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("usage: clips-post.mjs mark <date> [--tiktok <url|failed:reason>] [--instagram <url|failed:reason>] [--force] [--notified]");
      const s = markSlot(date, { tiktok: opt("--tiktok"), instagram: opt("--instagram"), notified: args.includes("--notified") }, { queueFile, viewsFile, force: args.includes("--force") });
      console.log(`${s.date} ${s.key}: ${s.status}; tiktok ${s.tiktok || "-"}; instagram ${s.instagram || "-"}${s.notified ? `; Cory told ${s.notified}` : ""}`);
    } else if (cmd === "views") {
      const file = opt("--json");
      if (!file) throw new Error("usage: clips-post.mjs views --json <file>");
      const v = writeViewsFrom(JSON.parse(readFileSync(file, "utf8")), { viewsFile, today });
      console.log(`views for ${Object.keys(v.views).length} case(s), ${(v.posted || []).length} posted reel(s), as of ${v.asOf}`);
    } else {
      console.error("usage: clips-post.mjs today [--json] | mark <date> --tiktok <..> --instagram <..> | views --json <file>");
      process.exit(1);
    }
  } catch (e) {
    console.error(`clips-post: ${e.message}`);
    process.exit(1);
  }
}
