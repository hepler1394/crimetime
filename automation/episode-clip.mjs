#!/usr/bin/env node
// One short video from an episode, in any of the formats (reel-real/formats). The format decides
// what goes in it; this driver prepares the episode, builds, audits and records the clip, and
// holds it with the reason when it cannot meet its format's rules.
//
//   node automation/episode-clip.mjs <format> <id> [--key k] [--plan] [--force] [--no-wait] [--json]
//   node automation/episode-clip.mjs --eligible <id> [--json]
//   node automation/episode-clip.mjs --updates [--json]   build every approved case update not built yet and queue it ahead of the rest (never posts)
//
// Writes studio/drafts/<id>/clips/<key>/ (clip.mp4, clip-upload.mp4 under 10 MB for the web
// uploaders, cover.jpg, cover-grid.jpg, caption.txt, sources.json, work/timeline.json, audit.md) and upserts the clip
// into episode.json under `clips`, by key. The episode reel is not built here:
// episode-reel-real.mjs builds it.
import { readFile, writeFile, mkdir, cp } from "node:fs/promises";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "./reel-real/build.mjs";
import { auditReel } from "./reel-real/audit.mjs";
import { clipReady, siblingKey } from "./reel-real/gate.mjs";
import { previousCovers } from "./reel-real/cover.mjs";
import { renderPlaces } from "./reel-real/places.mjs";
import { busyWith as idleBusyWith, takeLock } from "./reel-real/idle.mjs";
import { prepareEpisode, checkAudited, DRAFTS } from "./reel-real/prepare.mjs";
import { endStatusFor } from "./reel-real/status.mjs";
import { showsOf, clipRef, refLine } from "./reel-real/shows.mjs";
import { FORMATS } from "./reel-real/formats/index.mjs";
import { buildUpdates, approvedUpdates } from "./reel-real/formats/update.mjs";
import { readQueue, writeQueue, insertUpdate, QUEUE_FILE, chicagoToday } from "./clips-plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const readJson = async (p) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };
const KEY = /^[a-z0-9][a-z0-9-]*$/;

// Seconds, with the end card; a beat has no start and end, only a length.
const estimate = (items) => items.reduce((a, it) => a + (it.kind === "beat" ? it.dur : it.end - it.start) - 0.1, 0) + 3.9;

// Sentences an earlier audit of this clip caught stay out of its next plan: clips/<key>/exclude.json.
function applyExclusions(prep, sentences) {
  for (const x of sentences) { const c = prep.byN.get(x.n); if (c && !c.cut) { c.cut = `the clip audit caught it before: ${x.why}`; prep.aside.push(c.n); } }
  const out = new Set(sentences.map((x) => x.n));
  for (const c of prep.cands) if ((c.joinPrev != null && out.has(c.joinPrev)) || (c.joinNext != null && out.has(c.joinNext))) c.cut = "its neighbour is excluded";
  prep.cands = prep.cands.filter((c) => !c.cut);
}

// One part of a set held: every other part of it is recorded held too, with the part named, so nothing
// of a series stays built and postable without the rest. What a sibling's record already holds is kept.
export async function holdSiblings(epPath, base, of, reason) {
  const fresh = JSON.parse(await readFile(epPath, "utf8"));
  const clips = fresh.clips || [];
  const note = `${base.part} is held (${reason}); a series goes out whole or not at all`;
  for (let i = 1; i <= of; i++) {
    const key = siblingKey(base.key, i);
    if (key === base.key) continue;
    const at = new Date().toISOString();
    const prev = clips.find((c) => c.key === key);
    const rec = prev ? { ...prev, status: "held", held: note, at } : { ...base, key, dir: `clips/${key}`, part: `Part ${i} of ${of}`, status: "held", held: note, at };
    fresh.clips = (fresh.clips || []).filter((c) => c.key !== key).concat(rec);
  }
  fresh.clips.sort((a, b) => a.key.localeCompare(b.key));
  await writeFile(epPath, JSON.stringify(fresh, null, 2));
}

// Upsert one clip's record, re-reading episode.json so nothing else in it is lost.
async function record(epPath, rec) {
  const fresh = JSON.parse(await readFile(epPath, "utf8"));
  fresh.clips = (fresh.clips || []).filter((c) => c.key !== rec.key).concat(rec).sort((a, b) => a.key.localeCompare(b.key));
  await writeFile(epPath, JSON.stringify(fresh, null, 2));
  return fresh;
}

async function writeSources(outDir, { fmt, key, ep, material, places, items, res, built }) {
  const used = new Set(items.flatMap((it) => [...(it.cand?.footage || []).map((f) => f.id), it.footageId]).filter(Boolean));
  const usedDocs = new Set(items.flatMap((it) => (it.cand?.docs || []).map((d) => d.doc)).concat(items.map((it) => it.doc?.doc)).filter(Boolean));
  const S = {
    clip: `clips/${key}/clip.mp4`, format: fmt.name, key, episode: ep.title, slug: ep.slug, built,
    rule: "Only material released by police, prosecutors, the FBI, courts or another government office, never a news broadcast, nothing whose page restricts reuse; public aerial imagery; narration cut from the audited episode voice, whole sentences of the script.",
    documents: material.documents.map((d) => ({ id: d.id, title: d.title, office: d.officeName, url: d.url, via: d.via, archived: d.archived || null, file: `reel-real/src/${d.file}`, sha256: d.sha256, pages: d.pages, used: usedDocs.has(d.id) })),
    footage: material.footage.map((f) => ({ id: f.id, kind: f.kind, office: f.officeName, label: f.label, url: f.url, via: f.via, archived: f.archived || null, file: f.external ? f.file : `reel-real/src/${f.file}`, sha256: f.sha256, seconds: f.seconds, used: used.has(f.id) })),
    places: places.map((p) => ({ label: p.label, area: p.sub, center: p.center, osm: p.osm, imagery: "USGS NAIP Imagery service (USDA NAIP, public domain), imagery.nationalmap.gov", lines: "OpenStreetMap contributors (ODbL), via Nominatim", private: p.private })),
    narration: { source: fmt.clone ? (fmt.narrationSource || "voice.wav (the episode's audited voice track)") : "the on-camera recording", audit: ep.audioAudit?.at, cuts: items.map((it) => ({ id: it.id, kind: it.kind, sentences: it.n || null, text: it.text || it.quote || null, from: it.start ?? null, to: it.end ?? null })) },
    credits: res.credits, refused: material.refused, notUsed: material.notUsed,
  };
  await writeFile(join(outDir, "sources.json"), JSON.stringify(S, null, 2));
}

// The caption a clip goes out with: its first line, what is on screen, the status, the episode's page, the
// credits, and last its reference (shows.mjs clipRef), which the posting task looks for before any retry.
export function captionText({ fmt, ep, items, res, plan, material = null, ref = null }) {
  const voice = items.filter((i) => i.kind === "voice" || i.kind === "camera");
  const status = voice.filter((i) => i.cand?.status).map((i) => i.text).pop();
  const shows = showsOf(items, res.credits, material?.footage || []);
  const first = voice[0]?.text || plan.hookText || ep.title;
  const extra = [].concat(plan.captionExtra || []).filter(Boolean);
  const credits = [...new Set(res.credits)].join(". ");
  const lines = [first, ""];
  if (shows.length) lines.push(`Everything you see here is the record: ${shows.join(", ").replace(/, ([^,]*)$/, " and $1")}.${fmt.clone ? (fmt.wordsNote ?? " Every word is from the episode.") : ""}`, "");
  for (const e of extra) lines.push(e, "");
  if (status && status !== first) lines.push(status, "");
  lines.push(`Full episode: ${(ep.pageUrl || `https://www.crimetimesnacks.com/episodes/${ep.slug}.html`).replace(/^https:\/\//, "")}`, "");
  if (credits) lines.push(credits);
  if (fmt.clone) lines.push("", "AI-generated narration");
  if (ref) lines.push("", refLine(ref));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
async function writeCaption(outDir, args) {
  await writeFile(join(outDir, "caption.txt"), captionText(args));
}

// The places whose aerial is rendered, written into sources.json and offered to the cover. None for a format
// that allows no aerial, and none for one that plans its own picture (clock, update, tape, file, footage, two
// stories): none of those pictures draws a map, so a map rendered or credited for them would be a credit for
// something the clip never shows (ledger 134). The default picture may show the first place and the places
// its lines name.
export function placesFor(fmt, plan, prep, items) {
  if (!(fmt.aerialMax > 0) || plan?.picture) return [];
  return (prep.places || []).filter((p, i) => i === 0 || items.some((it) => it.cand?.places?.includes(p.id)));
}

// formats, drafts, prepare, audited, lock, builder and auditor are injectable so a test needs no real draft, lock or render.
// A throw once the clip's key is known records it held, "build failed: ...", and an audit that is not clean records it
// held with the findings: nothing is left "building" or "built" that the Monday build would never look at again.
export async function makeClip(format, id, { key = null, force = false, plan: dry = false, wait = true, say = console.log, busyWith = idleBusyWith, retried = false,
  formats = FORMATS, drafts = DRAFTS, prepare = prepareEpisode, audited = checkAudited, lock = takeLock, extra = {}, builder = build, auditor = auditReel } = {}) {
  const fmt = typeof format === "string" ? formats[format] : format;
  if (!fmt) throw new Error(`no format "${format}"; the formats are ${Object.keys(FORMATS).join(", ")}`);
  if (fmt.name === "episode") return { ok: false, id, message: "the episode reel is built by episode-reel-real.mjs, not episode-clip.mjs" };
  // Before anything is read: nothing starts while a render or an audit runs.
  if (wait) { const b = busyWith(); if (b) return { ok: false, id, busy: b, message: `Not started: ${b}. One render or audit at a time.` }; }
  const dir = join(drafts, id), epPath = join(dir, "episode.json");
  const ep0 = await readJson(epPath);
  if (!ep0) throw new Error(`no draft ${id}`);
  await audited(dir, ep0, id);

  const release = dry ? () => {} : lock(`episode-clip ${fmt.name} ${id}`);
  let k = key, holdIt = null;
  try {
    const prep = await prepare(id, { say });
    const { ep, material } = prep;
    const { chat, loadConfig } = await import("./llm.mjs");
    const vs = await fmt.variants(prep, { chat, loadConfig, say, ...extra });
    if (!Array.isArray(vs)) return { ok: false, id, message: `No ${fmt.name} clip for "${ep.title}": ${vs.none}` };
    const variant = key ? vs.find((v) => v.key === key) : vs[0];
    if (!variant) return { ok: false, id, message: `No ${fmt.name} variant "${key}" for "${ep.title}"; the variants are ${vs.map((v) => v.key).join(", ")}` };
    k = variant.key;
    if (!KEY.test(k)) { k = null; throw new Error(`clip key "${variant.key}" is not a folder name`); }
    const rel = `clips/${k}`, outDir = join(dir, rel);
    const prior = (ep0.clips || []).find((c) => c.key === k);
    if (!dry && !force && prior?.status === "built" && clipReady(dir, ep0, prior).ok) return { ok: true, id, key: k, skipped: true, message: `"${ep.title}" already has an audited ${fmt.name} clip ${rel}. --force rebuilds it.` };

    const base = { key: k, format: fmt.name, ...(variant.part ? { part: variant.part } : {}), ...(variant.of > 1 ? { of: variant.of } : {}), dir: rel, clone: fmt.clone };
    holdIt = async (reason) => {
      if (!dry) {
        await record(epPath, { ...base, status: "held", held: reason, at: new Date().toISOString() });
        if (base.of > 1) await holdSiblings(epPath, base, base.of, reason);
      }
      return { ok: true, id, key: k, held: true, plan: dry || undefined, reason, message: `${dry ? "Plan for" : "Clip HELD for"} "${ep.title}" (${k}): ${dry ? "would be held: " : ""}${reason}` };
    };
    if (!fmt.ownStatus && prep.hadStatus && !prep.cands.some((c) => c.status)) return await holdIt("every sentence that says where the accused stands runs into the next one in the voice track with no pause, so it cannot be cut clean, and a clip does not go out without it. Re-voice that paragraph with episode-repair.mjs, then run this again.");
    applyExclusions(prep, (await readJson(join(outDir, "exclude.json")))?.sentences || []);

    const plan = await fmt.plan(prep, variant, { chat, loadConfig, say, dry, ...extra });
    if (plan.hold) return await holdIt(plan.hold);
    // seriesHook gives null when every cut of the first line would drop its attribution and the whole line is too long for the overlay (R84).
    if (plan.hookText === null) return await holdIt("the first line heard attributes its claim (\"prosecutors say\", \"according to ...\") and is too long for the on-screen hook without it, so no hook can be cut that keeps the attribution");
    const items = plan.items || [];
    const total = items.length ? estimate(items) : 0;
    // A clip without enough real material is held, never padded, whatever the format planned.
    if (!items.length) return await holdIt(`the ${fmt.name} format planned no items, so there is nothing real to cut a clip from`);
    if (total < fmt.seconds[0] - 2 || total > fmt.seconds[1] + 2) return await holdIt(`the planned clip runs about ${total.toFixed(1)} s; a ${fmt.name} clip is ${fmt.seconds[0]} to ${fmt.seconds[1]} s`);
    // A status line that cannot stand alone on the end card holds the clip, before anything renders.
    // (A clip whose own sentence is the new status, an update, carries no older line under it.)
    const endStatus = plan.carriesStatus ? null : endStatusFor(items, prep.cands, prep.byN);
    if (endStatus?.hold) return await holdIt(endStatus.hold);

    if (dry) return { ok: true, id, key: k, plan: true, items: items.map((it) => ({ id: it.id, kind: it.kind, dur: +(it.kind === "beat" ? it.dur : it.end - it.start).toFixed(2), text: it.text || it.quote, docs: it.cand?.docs?.map((d) => `${d.doc} p${d.page} ${d.score}`), footage: it.cand?.footage?.map((f) => f.id), places: it.cand?.places })), hook: plan.hookText, seconds: +total.toFixed(1), message: `Plan for "${ep.title}" (${k}): ${items.length} pieces, about ${total.toFixed(0)} s. Nothing rendered.` };

    await mkdir(outDir, { recursive: true });
    await record(epPath, { ...base, status: "building", at: new Date().toISOString() });
    const usedPlaces = placesFor(fmt, plan, prep, items);
    if (usedPlaces.length) {
      if (existsSync(join(prep.REEL, "work", "map"))) await cp(join(prep.REEL, "work", "map"), join(outDir, "work", "map"), { recursive: true });
      await renderPlaces(usedPlaces, join(outDir, "work"), { say });
    }
    const prev = await previousCovers(here, ep.slug);
    const overlay = typeof plan.overlay === "function" ? (its, c) => ({ ...plan.overlay(its, c), ...(plan.part ? { part: plan.part } : {}) }) : { ...(plan.overlay || {}), ...(plan.part ? { part: plan.part } : {}) };
    const res = await builder({ draftDir: dir, ep, items, material, places: usedPlaces, hookText: plan.hookText, prevCovers: prev, say, outDir,
      ...(plan.picture ? { picture: plan.picture } : {}), overlay, endStatus, aerialMax: fmt.aerialMax, coverKinds: plan.coverKinds || null,
      ...(plan.coverHook ? { coverHook: plan.coverHook } : {}), ...(plan.coverFrame ? { coverFrame: plan.coverFrame } : {}), ...(plan.hookLines ? { hookLines: plan.hookLines } : {}) });
    const builtAt = new Date().toISOString();
    await writeSources(outDir, { fmt, key: k, ep, material, places: usedPlaces, items, res, built: builtAt });
    await writeCaption(outDir, { fmt, ep, items, res, plan, material, ref: clipRef(id, k) });
    const rec = { ...base, ...(plan.part ? { part: plan.part } : {}), status: "built", builtAt, seconds: res.seconds, hook: plan.hookText, centre: plan.centre ?? null, cover: `${rel}/cover.jpg`, coverGrid: `${rel}/cover-grid.jpg`, coverInfo: res.cover,
      material: { documents: material.documents.length, footage: material.footage.length, places: usedPlaces.map((p) => p.label) } };
    await record(epPath, rec);
    say(`  built: ${res.seconds.toFixed(1)} s, ${res.mb} MB (upload copy ${res.uploadMb} MB). Auditing.`);
    const audit = await auditor(dir, ep, { say, dir: outDir, seconds: fmt.seconds });
    const fresh = await record(epPath, { ...rec, audit });

    // A finding inside one narration line: that line's sentences go into exclude.json and the clip
    // is made once more without them. Level and length findings belong to the whole clip.
    if (!audit.clean && !retried) {
      const voiceItems = items.filter((it) => it.kind === "voice");
      const hit = new Map();
      for (const f of audit.where || []) {
        if (f.kind === "LEVEL" || f.kind === "LENGTH" || f.at == null) continue;
        const it = voiceItems.find((v) => f.at >= v.at - 0.05 && f.at <= v.at + v.dur + 0.05);
        if (it) for (const n of it.n || []) if (!hit.has(n)) hit.set(n, `${f.kind}: ${f.text}`.slice(0, 200));
      }
      if (hit.size) {
        const prevEx = (await readJson(join(outDir, "exclude.json")))?.sentences || [];
        const sentences = [...prevEx, ...[...hit].map(([n, why]) => ({ n, why, at: new Date().toISOString() }))];
        await writeFile(join(outDir, "exclude.json"), JSON.stringify({ note: "Sentences the clip audit caught; the clip is made without them.", sentences }, null, 2));
        say(`  audit caught ${audit.findings} thing(s) in sentence(s) ${[...hit.keys()].join(", ")}; making the clip again without them`);
        release();
        return await makeClip(fmt, id, { key: k, force: true, wait, say, busyWith, retried: true, formats, drafts, prepare, audited, lock, extra, builder, auditor });
      }
    }
    // An audit that is not clean holds the clip, with what it found, so the Monday build and --updates see a hold
    // (retried when its inputs change) rather than a built clip that is never ready. It holds the whole set.
    if (!audit.clean) {
      const reason = `its audit found ${audit.findings ?? "something"} thing(s) to fix: ${(audit.list || []).join("; ") || "see audit.md"}`.slice(0, 500);
      await record(epPath, { ...rec, audit, status: "held", held: reason, at: new Date().toISOString() });
      if (base.of > 1) await holdSiblings(epPath, base, base.of, `its audit found ${audit.findings ?? "something"} thing(s) to fix`);
      return { ok: true, id, key: k, built: true, held: true, clean: false, ready: false, reason, clip: join(outDir, "clip.mp4"), seconds: res.seconds,
        message: `${fmt.name} clip for "${ep.title}" (${k}) HELD: ${res.seconds.toFixed(1)} s, ${reason}. ${join(outDir, "clip.mp4")}` };
    }
    const clip = fresh.clips.find((c) => c.key === k);
    const g = clipReady(dir, fresh, clip);
    return { ok: true, id, key: k, built: true, clean: true, ready: g.ok, clip: join(outDir, "clip.mp4"), seconds: res.seconds,
      message: `${fmt.name} clip for "${ep.title}" (${k}): ${res.seconds.toFixed(1)} s, audited clean. ${join(outDir, "clip.mp4")}` };
  } catch (e) {
    // A crash is a hold the Monday build tries again a week later (clips-week.mjs), never a clip left "building".
    if (dry || !k) throw e;
    const reason = `build failed: ${e.message}`.replace(/\s+/g, " ").slice(0, 500);
    say(`  ${reason}`);
    if (holdIt) return { ...(await holdIt(reason)), failed: true };
    await record(epPath, { key: k, format: fmt.name, dir: `clips/${k}`, clone: fmt.clone, status: "held", held: reason, at: new Date().toISOString() });
    return { ok: true, id, key: k, held: true, failed: true, reason, message: `Clip HELD for ${id} (${k}): ${reason}` };
  } finally { release(); }
}

// Every format, and for each the variants this episode can support or why it has none. skip names formats not
// listed this time (the Monday build lists series only for the new episode); a format whose listing throws is
// a row saying why, not a lost episode. formats and prepare are for tests.
export async function eligible(id, { say = () => {}, skip = [], formats = FORMATS, prepare = prepareEpisode } = {}) {
  const prep = await prepare(id, { say });
  const rows = [];
  for (const fmt of Object.values(formats)) {
    if (fmt.name === "episode") { rows.push({ format: "episode", none: `built by episode-reel-real.mjs (reel: ${prep.ep.reelReal?.status || "none"})` }); continue; }
    if (skip.includes(fmt.name)) { rows.push({ format: fmt.name, none: fmt.name === "series" ? "not listed: the Monday build lists series only for the new episode" : "not listed this run" }); continue; }
    let v;
    try { v = await fmt.variants(prep); } catch (e) { rows.push({ format: fmt.name, none: `could not list: ${e.message}` }); continue; }
    rows.push(Array.isArray(v) ? { format: fmt.name, variants: v.map((x) => x.key) } : { format: fmt.name, none: v.none });
  }
  return { ok: true, id, title: prep.ep.title, kicker: prep.ep.clipKicker || null, formats: rows,
    message: [`${prep.ep.title} (${id})`, ...rows.map((r) => `  ${r.format.padEnd(10)} ${r.variants ? r.variants.join(", ") : r.none}`)].join("\n") };
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const say = (m) => { if (!asJson) console.log(m); else process.stderr.write(m + "\n"); };
  const out = (o) => console.log(asJson ? JSON.stringify(o) : o.message);
  const flagValue = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : null);
  try {
    if (args.includes("--eligible")) {
      const id = flagValue("--eligible");
      if (!id) { out({ ok: false, message: "usage: episode-clip.mjs --eligible <id> [--json]" }); process.exit(1); }
      const b = idleBusyWith();
      if (b) { out({ ok: false, busy: b, message: `Not started: ${b}. One render or audit at a time.` }); process.exit(4); }
      out(await eligible(id, { say }));
    } else if (args.includes("--updates")) {
      const b = idleBusyWith();
      if (b) { out({ ok: false, busy: b, message: `Not started: ${b}. One render or audit at a time.` }); process.exit(4); }
      const today = chicagoToday();
      const listDrafts = () => readdirSync(DRAFTS).flatMap((d) => { try { return [{ ...JSON.parse(readFileSync(join(DRAFTS, d, "episode.json"), "utf8")), id: d }]; } catch { return []; } });
      const r = await buildUpdates({
        today, fetchRows: approvedUpdates, listDrafts, queue: () => readQueue(), make: makeClip, say,
        isReady: (id, rec) => clipReady(join(DRAFTS, id), listDrafts().find((d) => d.id === id), rec).ok,
        clipInfo: (id, key) => {
          const ep = listDrafts().find((d) => d.id === id), c = ep.clips.find((x) => x.key === key);
          return { draft: id, key, format: "update", path: `${id}/${c.dir}`, caseSlug: ep.caseSlug, hook: c.hook, coverKind: c.coverInfo?.kind || null, coverStyle: c.coverInfo?.style || null, centre: c.centre || null };
        },
        insert: (clip, day) => writeQueue(QUEUE_FILE, (q) => insertUpdate(q, clip, day)),
      });
      const n = (l) => `${l.length}`;
      out({ ok: true, ...r, message: `Case updates: ${n(r.built)} built, ${n(r.queued)} queued ahead of the rest, ${n(r.held)} held, ${n(r.deferred)} deferred (two a week), ${n(r.skipped)} skipped.${r.busy ? ` Stopped: ${r.busy}.` : ""}${[...r.held, ...r.deferred].map((x) => `\n  ${x.key}: ${x.why}`).join("")}` });
      if (r.busy) process.exit(4);
    } else {
      const pos = args.filter((a, i) => !a.startsWith("--") && !["--key"].includes(args[i - 1]));
      const [format, id] = pos;
      if (!format || !id) { out({ ok: false, message: "usage: episode-clip.mjs <format> <id> [--key k] [--plan] [--force] [--no-wait] [--json] | --eligible <id>" }); process.exit(1); }
      if (format === "episode") { out({ ok: false, message: "the episode reel is built by episode-reel-real.mjs" }); process.exit(1); }
      const r = await makeClip(format, id, { key: flagValue("--key"), force: args.includes("--force"), plan: args.includes("--plan"), wait: !args.includes("--no-wait"), say });
      out(r);
      if (r.plan && !asJson && r.items) console.log(JSON.stringify(r.items, null, 1), "hook:", r.hook);
      if (!r.ok) process.exit(r.busy ? 4 : 1);
    }
  } catch (e) {
    out({ ok: false, message: `episode-clip: ${e.message}` });
    if (!asJson) console.error(e.stack);
    process.exit(1);
  }
}
