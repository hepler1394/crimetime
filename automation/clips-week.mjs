// The weekly clip build, run by episode-weekly.mjs after the episode (or alone with --clips-only):
// hunt footage for the new episode, build the clips the next 14 days need (this week's episode first,
// then the back catalog by views), one at a time and only while nothing else is rendering, then plan
// the queue and write it. Spec: "Building the week" in
// docs/superpowers/specs/2026-12-13-short-video-formats-design.md.
//
//   buildWeek({ today, say, notify, newEpisode, dry }) -> { built, held, skipped, queue }
//
// newEpisode is this week's episode id and is passed only when it published: its series (Monday,
// Wednesday and Friday of next week) is built only then, and the footage hunt runs only for it. The back
// catalog is built either way and never builds a series. Everything that touches the PC or Telegram is a
// parameter (makeClip, busyWith, hunt, notify, readPool, ...), so a test needs no drafts and no network.
// A failed build is a line in the Monday message; buildWeek throws only when the queue or views file
// cannot be read, before anything is built.
import { existsSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalSlug } from "./case-canon.mjs";
import { busyWith as idleBusyWith } from "./reel-real/idle.mjs";
import { DAYS, DRAFTS_DIR, POST_DAYS, QUEUE_FILE, buildPool, chicagoToday, planSlots, readPosted, readQueue, readViews, slotsFrom, staleReasons, writeQueue } from "./clips-plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const MAX_BUILDS = 20;       // attempts in one run, so a run that holds everything still ends
const NEVER_BUILT_HERE = new Set(["episode", "update"]); // the reel has its own script; an update is built when a case update is approved
const MIN_QUEUED_DAYS = 10;
const MESSAGE_SLOTS = 7;

const readJson = (f, d) => { try { return JSON.parse(readFileSync(join(here, f), "utf8")); } catch { return d; } };
const filled = (q, today) => q.slots.filter((s) => s.date >= today && s.status && s.status !== "skipped").length;

function defaultRead(today) {
  const { pool, episodes, excluded } = buildPool(DRAFTS_DIR, { today, posted: readPosted() });
  return { pool, episodes, excluded };
}
const defaultStale = (episodes) => staleReasons(readJson("cases-live.json", {}).updates, readJson("corrections.json", {}).corrections, episodes);
const defaultRecorded = (id) => {
  try { return new Map((JSON.parse(readFileSync(join(DRAFTS_DIR, id, "episode.json"), "utf8")).clips || []).map((c) => [c.key, c])); } catch { return new Map(); }
};
// Series parts are listed only for the new episode (the only one they are built for): listing them for every
// episode in the catalogue cost a split of each script for nothing (ledger 100).
async function defaultListVariants(id, { series = false } = {}) {
  const { eligible } = await import("./episode-clip.mjs");
  const r = await eligible(id, { skip: series ? [] : ["series"] });
  return r.formats.flatMap((f) => (f.variants || []).map((key) => ({ format: f.format, key })));
}
// A held clip comes back when what it was built from changed after the hold: the voice track, the
// research or the added material (a hold for missing material names material-add.json), or the script
// (episode.json is rewritten by every clip record, so it counts only when newer than the latest one).
// -> what changed, or "".
export function inputsChanged(dir, hold, records = []) {
  const at = Date.parse(hold?.at);
  if (!Number.isFinite(at)) return "";
  const m = (f) => { try { return statSync(join(dir, f)).mtimeMs; } catch { return 0; } };
  for (const f of ["voice.wav", "research.md", "reel-real/material-add.json", "reel-real/material-cache.json"]) if (m(f) > at + 1000) return f;
  const lastRecord = Math.max(...records.map((r) => Date.parse(r.at)).filter(Number.isFinite), at);
  return m("episode.json") > lastRecord + 5000 ? "the script in episode.json" : "";
}

// A build that crashed (makeClip records it held, "build failed: ...") or one a crash left "building" is tried
// again once a week: when the record is six days old or more on the day of the run. Any other hold waits for
// its inputs to change (inputsChanged).
const WEEK_MS = 6 * 86400000;
export function failedLastWeek(rec, today) {
  if (!rec || !(rec.status === "building" || (rec.status === "held" && /^build failed/.test(String(rec.held || ""))))) return false;
  const at = Date.parse(rec.at);
  return !Number.isFinite(at) || at <= Date.parse(`${today}T00:00:00Z`) - WEEK_MS;
}

// The step episode-weekly.mjs runs after the episode's own message, on a published, held or
// held-before-voicing Monday alike. It never throws: a failure is a log line and one short message.
export async function runClipsStep({ newEpisode = null, dry = false, notify = null, say = console.log, today = chicagoToday(), ...deps } = {}) {
  try {
    await buildWeek({ today, say, notify: dry ? null : notify, newEpisode, dry, ...deps });
    return true;
  } catch (e) {
    say(`clips: the weekly clip build failed. ${e.message}`);
    if (!dry && notify) { try { await notify(`CrimeTimeSnacks: the weekly clip build failed. ${e.message}`.slice(0, 400)); } catch { /* never fatal */ } }
    return false;
  }
}

// The footage hunt is its own script; without it the hunt is skipped. It is killed after 45 minutes so a
// stuck download never holds the Monday job (and the clips after it) all day; its own yt-dlp calls time out
// sooner (footage-hunt.mjs, footage.mjs). spawn is for tests.
export const HUNT_TIMEOUT_MS = 45 * 60 * 1000;
export function defaultHunt(script, say, spawn = spawnSync) {
  return async (id) => {
    if (!existsSync(script)) { say("footage hunt skipped: footage-hunt.mjs does not exist yet"); return; }
    const r = spawn(process.execPath, [script, id], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: HUNT_TIMEOUT_MS, killSignal: "SIGKILL" });
    const timedOut = r.error?.code === "ETIMEDOUT";
    say(`footage hunt for ${id}: ${r.status === 0 ? "done" : timedOut ? `timed out after ${HUNT_TIMEOUT_MS / 60000} minutes and was stopped` : `exit ${r.status}`}`);
  };
}

// The weekly reels left out of the rotation (buildPool's `excluded`), one line per reason.
function excludedLines(excluded = []) {
  const by = new Map();
  for (const x of excluded) by.set(x.reason, [...(by.get(x.reason) || []), x.title || x.id]);
  return [...by].map(([reason, titles]) => `Episode reels left out (${reason}): ${titles.join("; ")}.`);
}

export function mondayMessage({ today, queue, built = [], held = [], skipped = [], excluded = [] }) {
  const day = new Map(queue.slots.map((s) => [s.date, s]));
  const lines = [`CrimeTimeSnacks clips, week of ${today}:`];
  for (const w of slotsFrom(today, MESSAGE_SLOTS)) {
    const s = day.get(w.date);
    lines.push(s && s.status && s.status !== "skipped" ? `- ${w.date} ${s.format} ${s.case}${s.status === "held" ? ` (HELD: ${s.held})` : ""}` : `- ${w.date} nothing queued${s?.reason ? ` (${s.reason})` : ""}`);
  }
  lines.push(`Built this run: ${built.length}.`);
  if (held.length) lines.push("Held or failed:", ...held.map((h) => `- ${h.format} ${h.id}: ${h.reason}`));
  if (skipped.length) lines.push(`Not built (${skipped.length}): ${skipped[0].reason}. The next run picks them up.`);
  lines.push(...excludedLines(excluded));
  const queued = filled(queue, today);
  if (queued < MIN_QUEUED_DAYS) lines.push(`Only ${queued} of the next ${DAYS} days have a clip queued; fewer than ${MIN_QUEUED_DAYS} are covered.`);
  return lines.join("\n");
}

export async function buildWeek({ today, say = console.log, notify = null, newEpisode = null, dry = false,
  queueFile = QUEUE_FILE, makeClip = null, busyWith = idleBusyWith, hunt = null, huntScript = join(here, "footage-hunt.mjs"),
  readPool = null, readStale = null, views = null, listVariants = null, recorded = defaultRecorded, draftsDir = DRAFTS_DIR } = {}) {
  if (!today) throw new Error("buildWeek needs today (YYYY-MM-DD)");
  const read = readPool || (() => defaultRead(today));
  const stale = (episodes) => (readStale || defaultStale)(episodes);
  const viewsOf = views || readViews();
  const plan = (queue, { pool, episodes }) => planSlots(queue, pool, { today, views: viewsOf, stale: stale(episodes), postDays: POST_DAYS });
  const built = [], held = [], skipped = [];
  const existing = readQueue(queueFile); // a queue that cannot be read stops the run before anything is built

  if (dry) {
    const world = read();
    const queue = plan(existing, world);
    say(`Dry run for ${today}: nothing hunted, built, written or sent.`);
    for (const s of queue.slots.filter((x) => x.date >= today)) say(`${s.date} ${String(s.status).padEnd(8)} ${s.status === "skipped" ? s.reason : `${String(s.format).padEnd(10)} ${s.case}  ${s.path}`}`);
    for (const n of queue.notes || []) say(`note: ${n}`);
    for (const l of excludedLines(world.excluded)) say(l);
    return { built, held, skipped, queue };
  }

  if (newEpisode) { try { await (hunt || defaultHunt(huntScript, say))(newEpisode); } catch (e) { say(`footage hunt failed for ${newEpisode}: ${e.message}`); } }

  const world = read();
  const caseViews = (e) => viewsOf[canonicalSlug(e.caseSlug)] || 0;
  const order = [...(newEpisode ? [world.episodes.find((e) => e.id === newEpisode) || { id: newEpisode }] : []),
    ...world.episodes.filter((e) => e.id !== newEpisode).sort((a, b) => caseViews(b) - caseViews(a) || String(b.publishDate).localeCompare(String(a.publishDate)) || a.id.localeCompare(b.id))];
  const make = makeClip || (await import("./episode-clip.mjs")).makeClip;
  const list = listVariants || defaultListVariants;
  let attempts = 0, stopped = null;

  outer: for (const ep of order) {
    if (filled(plan(existing, read()), today) >= DAYS) break;
    let variants;
    try { variants = await list(ep.id, { series: ep.id === newEpisode }); } catch (e) { held.push({ id: ep.id, format: "-", key: null, reason: `could not list its variants: ${e.message}` }); continue; }
    const have = recorded(ep.id);
    const retry = (rec) => failedLastWeek(rec, today) || (rec.status === "held" && inputsChanged(join(draftsDir, ep.id), rec, [...have.values()]));
    const todo = variants.filter((v) => !NEVER_BUILT_HERE.has(v.format) && (v.format !== "series" || ep.id === newEpisode) && (!have.has(v.key) || retry(have.get(v.key))));
    for (let i = 0; i < todo.length; i++) {
      const v = todo[i];
      if (attempts >= MAX_BUILDS || filled(plan(existing, read()), today) >= DAYS) break outer;
      const b = busyWith();
      if (b) { stopped = b; skipped.push(...todo.slice(i).map((x) => ({ id: ep.id, format: x.format, key: x.key, reason: `a render or audit started (${b})` }))); break outer; }
      attempts++;
      try {
        const r = await make(v.format, ep.id, { key: v.key, say, busyWith });
        if (r?.busy) { stopped = r.busy; skipped.push(...todo.slice(i).map((x) => ({ id: ep.id, format: x.format, key: x.key, reason: `a render or audit started (${r.busy})` }))); break outer; }
        if (r?.skipped) continue;
        if (r?.held) held.push({ id: ep.id, format: v.format, key: v.key, reason: r.reason });
        else if (r?.built && r.ready) built.push({ id: ep.id, format: v.format, key: v.key });
        else held.push({ id: ep.id, format: v.format, key: v.key, reason: r?.message || "the build returned nothing" });
      } catch (e) { held.push({ id: ep.id, format: v.format, key: v.key, reason: `the build failed: ${e.message}` }); }
    }
  }
  if (stopped) say(`building stopped: ${stopped}; ${skipped.length} clip(s) left for the next run`);

  const after = read();
  const queue = writeQueue(queueFile, (q) => plan(q, after));
  const text = mondayMessage({ today, queue, built, held, skipped, excluded: after.excluded || [] });
  say(text);
  if (notify) await notify(text);
  return { built, held, skipped, queue };
}
