#!/usr/bin/env node
// The weekly reel, made of the real thing. Cory, 2026-12-09, of the first one (Delphi: the
// Indiana State Police's released video and audio, the bridge from public aerial imagery, the
// unsealed probable cause affidavit with the narrated lines highlighted): "i LOVE IT ... thats
// exactly wehat im talking about", and asked to make it the reel for every episode: "Yes, every
// episode". His rule for all of them: no videos of photos, no AI video or imagery, no new
// accounts or paid tools.
//
//   node automation/episode-reel-real.mjs <draft-id> [--json] [--no-wait] [--force]
//   node automation/episode-reel-real.mjs --episode <draft-id> --force --out <folder>
//        a dry rebuild: builds and audits into <folder> only. Nothing is written to episode.json,
//        exclude.json, fact-check.md or the draft's reel-real/, and a finding is not retried.
//   node automation/episode-reel-real.mjs --episode <draft-id>     same, for an episode already out
//   node automation/episode-reel-real.mjs --backfill [--list]      every published episode without one, oldest first
//   node automation/episode-reel-real.mjs --covers                 remake every built reel's cover against its grid neighbours
//
// What it does, for one episode:
//   1. Finds the episode's own real material from research.md (reel-real/material.mjs): footage,
//      audio and documents released by police, prosecutors, the FBI, courts or another
//      government office (reel-real/allowlist.mjs), checked for a republication restriction,
//      downloaded with a SHA-256; and the places it names, as aerial shots (USGS NAIP + OSM).
//   2. Picks whole sentences of the script that say what that material shows, hook first: the
//      strangest open question the episode asks (reel-real/select.mjs). The episode's own words
//      and its presumption of innocence hold, because the words are its own.
//   3. Cuts each sentence from the audited voice track in its pauses (reel-real/locate.mjs) and
//      builds the reel: a cut every two to three seconds, captions from the script, a credit for
//      whatever is on screen, the end card, and a cover from its own material.
//   4. Audits it (reel-audit.mjs). Nothing posts it until it has passed since it was built.
// Without enough real material (no official document line and no official footage the script
// speaks to) the reel is HELD, with the reason in fact-check.md and the run's report. It never
// falls back to a slideshow of photos or to anything generated.
import { readFile, writeFile, readdir, mkdir, cp } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSelection, heuristicSelection, modelSelection } from "./reel-real/select.mjs";
import { renderPlaces } from "./reel-real/places.mjs";
import { build } from "./reel-real/build.mjs";
import { auditReel } from "./reel-real/audit.mjs";
import { reelReady } from "./reel-real/gate.mjs";
import { previousCovers, refreshCover } from "./reel-real/cover.mjs";
import { busyWith, takeLock } from "./reel-real/idle.mjs";
import { holdReason, prepareEpisode, checkAudited } from "./reel-real/prepare.mjs";
import { withNeighbours, makeItems, lengthOf } from "./reel-real/items.mjs";

// The material rule lives with the preparation it belongs to; it stays importable from here.
export { holdReason };

const here = dirname(fileURLToPath(import.meta.url));
const DRAFTS = join(here, "studio", "drafts");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const say = (m) => { if (!asJson) console.log(m); else process.stderr.write(m + "\n"); };
const out = (o) => console.log(asJson ? JSON.stringify(o) : o.message);
const readJson = async (p) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };

// --plan is a dry run: a hold is reported, never written into episode.json or fact-check.md.
let DRY = false;
async function holdIt(dir, ep, reason) {
  if (DRY) return { ok: true, id: ep.id, held: true, plan: true, reason, message: `Plan for "${ep.title}": the reel would be HELD: ${reason}` };
  const epPath = join(dir, "episode.json");
  const fresh = JSON.parse(await readFile(epPath, "utf8"));
  fresh.reelReal = { status: "held", held: reason, at: new Date().toISOString() };
  await writeFile(epPath, JSON.stringify(fresh, null, 2));
  // Where the weekly job reports holds: a section of the draft's fact-check.md, replaced each run.
  const fc = join(dir, "fact-check.md");
  const old = existsSync(fc) ? await readFile(fc, "utf8") : "";
  const block = `<!-- reel-real -->\n## Weekly reel held\n\n${new Date().toISOString().slice(0, 10)}: the real-material reel was not made. ${reason}\nNo reel goes out in its place: the rule is real material or nothing, never photos or generated imagery.\n<!-- /reel-real -->`;
  const next = /<!-- reel-real -->[\s\S]*?<!-- \/reel-real -->/.test(old) ? old.replace(/<!-- reel-real -->[\s\S]*?<!-- \/reel-real -->/, block) : `${old.trimEnd()}\n\n${block}\n`;
  await writeFile(fc, next);
  return { ok: true, id: ep.id, held: true, reason, message: `Reel HELD for "${ep.title}": ${reason}` };
}

export async function makeReel(id, { force = false, wait = true, plan = false, retried = false, outDir = null } = {}) {
  // An outDir is a dry rebuild into that folder, and a hold is only reported, as in --plan.
  DRY = plan || !!outDir;
  const dir = join(DRAFTS, id);
  const epPath = join(dir, "episode.json");
  const ep = await readJson(epPath);
  if (!ep) throw new Error(`no draft ${id}`);
  ep.id = ep.id || id;
  const REEL = join(dir, "reel-real"), WORK = join(REEL, "work");
  // A reel made by hand before this step existed (Delphi, 2026-12-09, the one Cory approved) has
  // no reelReal record. It is never overwritten by a run; --replace-handmade says to.
  if (!outDir && (!ep.reelReal || ep.reelReal.handmade) && existsSync(join(REEL, "reel.mp4")) && !args.includes("--replace-handmade")) return { ok: true, id, skipped: true, handmade: true, message: `"${ep.title}" has a hand-made reel in reel-real/ ; left as it is. --replace-handmade rebuilds it.` };
  if (!outDir && !force && ep.reelReal?.status === "built" && reelReady(dir, ep).ok) return { ok: true, id, skipped: true, message: `"${ep.title}" already has an audited real-material reel (reel-real/reel.mp4). --force rebuilds it.` };

  // Checked before the busy test as well as inside the preparation, so an unaudited episode is an
  // error and never a "busy".
  await checkAudited(dir, ep, id);

  if (wait) { const b = busyWith(); if (b) return { ok: false, busy: b, message: `Not started: ${b}. One render or audit at a time.` }; }
  const release = takeLock(`episode-reel-real ${id}`);
  try {
    const prep = await prepareEpisode(id, { say });
    const { material, places, cands, byN } = prep;
    if (prep.hold) { if (!outDir) await writeSources(dir, ep, material, places, null); return await holdIt(dir, ep, prep.hold); }

    const { chat, loadConfig } = await import("./llm.mjs");
    let sel = args.includes("--no-model") ? null : await modelSelection(ep, cands, { chat, loadConfig, say });
    let selWhy = [];
    if (!sel) {
      sel = heuristicSelection(cands);
      const bad = sel ? checkSelection(sel, cands) : ["no sentence can open the reel on its own"];
      if (bad.length) { say(`  heuristic selection refused: ${bad.join("; ")}`); sel = null; selWhy = bad; }
    }
    // "Too little" only when it is: with enough lines under material, say which rule no pick could meet.
    const usable = cands.filter((c) => c.material).length;
    if (!sel) { if (!outDir) await writeSources(dir, ep, material, places, null); return await holdIt(dir, ep, usable >= 8 && selWhy.length ? `no cut of the ${usable} sentence(s) with something real under them met the reel's rules: ${selWhy.join("; ")}.` : `the material matches too little of the script for a 30-second reel (${usable} sentence(s) with something real under them).`); }
    const by = new Map(cands.map((c) => [c.n, c]));
    for (const c of cands) for (const k of ["joinPrev", "joinNext"]) if (c[k] != null && !by.has(c[k])) by.set(c[k], byN.get(c[k]));
    sel.lines = withNeighbours(sel.lines, by);
    say(`  lines (${sel.by}): ${sel.lines.join(", ")}; hook "${sel.hookText}"`);

    let lines = [...sel.lines];
    let items = await makeItems({ dir, lines, by, material });
    // Short of 36 s: add the strongest sentences the material carries that are not in yet, in the
    // episode's order, ahead of the status line.
    const spare = cands.filter((c) => c.material && !c.question && c.words <= 40 && !lines.includes(c.n) && (c.docs.length || c.footage.length))
      .sort((a, b) => (b.docs[0]?.score || 0) + b.footage.length - ((a.docs[0]?.score || 0) + a.footage.length));
    while (lengthOf(items) < 36 && spare.length) {
      const add = spare.shift();
      if (lines.includes(add.n)) continue;
      // The hook (with any neighbour it carries) stays first and the status (with its neighbour)
      // last; added sentences go between them in the episode's order.
      let hookLen = 1;
      while (hookLen < lines.length && by.get(lines[hookLen - 1]).joinNext === lines[hookLen]) hookLen++;
      let tailAt = lines.findIndex((n, i) => i >= hookLen && by.get(n).status);
      if (tailAt > hookLen && by.get(lines[tailAt]).joinPrev === lines[tailAt - 1]) tailAt--;
      const added = withNeighbours([add.n], by).filter((n) => !lines.includes(n));
      const body = lines.slice(hookLen, tailAt > 0 ? tailAt : undefined).concat(added).sort((a, b) => a - b);
      const before = lines;
      lines = [...lines.slice(0, hookLen), ...body, ...(tailAt > 0 ? lines.slice(tailAt) : [])];
      try { items = await makeItems({ dir, lines, by, material }); } catch (e) { lines = before; say(`  skipped sentence ${add.n}: ${e.message}`); }
    }
    if (lines.length > sel.lines.length) say(`  added ${lines.length - sel.lines.length} sentence(s) to reach 30 s: ${lines.join(", ")}`);
    // Over a minute: drop the weakest middle line until it fits.
    while (lengthOf(items) > 58 && items.length > 4) {
      const mid = items.map((it, i) => ({ it, i })).filter(({ it, i }) => i > 0 && it.kind === "voice" && !it.cand.status && !(items[i + 1]?.kind === "audio"));
      if (!mid.length) break;
      mid.sort((a, b) => (a.it.cand.docs[0]?.score || 0) + a.it.cand.footage.length - ((b.it.cand.docs[0]?.score || 0) + b.it.cand.footage.length));
      items.splice(mid[0].i, 1);
    }
    const total = () => lengthOf(items);
    if (total() < 30) { if (!outDir) await writeSources(dir, ep, material, places, null); return await holdIt(dir, ep, `the sentences the material supports run only ${total().toFixed(0)} s with the end card; a reel is at least 30.`); }

    if (plan) return { ok: true, id, plan: true, items: items.map((it) => ({ id: it.id, kind: it.kind, dur: +(it.end - it.start).toFixed(2), text: it.text || it.quote, docs: it.cand?.docs?.map((d) => `${d.doc} p${d.page} ${d.score}`), footage: it.cand?.footage?.map((f) => f.id), places: it.cand?.places })), hook: sel.hookText, by: sel.by, seconds: +total().toFixed(1), message: `Plan for "${ep.title}": ${items.length} pieces, about ${total().toFixed(0)} s, lines by ${sel.by}. Nothing rendered.` };
    if (!outDir) { const e0 = JSON.parse(await readFile(epPath, "utf8")); e0.reelReal = { status: "building", at: new Date().toISOString() }; await writeFile(epPath, JSON.stringify(e0, null, 2)); }
    const usedPlaces = places.filter((p, i) => i === 0 || items.some((it) => it.cand?.places?.includes(p.id)));
    // A dry rebuild renders into its own folder; the aerials the draft already has are copied in
    // rather than fetched and rendered again (the same imagery, read from the draft, never written to it).
    if (outDir && existsSync(join(WORK, "map"))) await cp(join(WORK, "map"), join(outDir, "work", "map"), { recursive: true });
    await renderPlaces(usedPlaces, outDir ? join(outDir, "work") : WORK, { say });
    const prev = await previousCovers(here, ep.slug);
    const res = await build({ draftDir: dir, ep, items, material, places: usedPlaces, hookText: sel.hookText, prevCovers: prev, say, ...(outDir ? { outDir } : {}) });
    const builtAt = new Date().toISOString();
    if (outDir) {
      say(`  built (dry): ${res.seconds.toFixed(1)} s, ${res.mb} MB into ${outDir}. Auditing.`);
      const audit = await auditReel(dir, ep, { say, dir: outDir });
      const aerials = res.timeline.shots.filter((s) => s.kind === "aerial").length;
      return { ok: true, id, built: true, dry: true, clean: audit.clean, audit, seconds: res.seconds, aerials, outDir, message: `Dry rebuild for "${ep.title}" into ${outDir}: ${res.seconds.toFixed(1)} s, ${aerials} aerial shot(s), ${audit.clean ? "audited clean" : `audit found ${audit.findings} thing(s): ${audit.list.join("; ")}`}.` };
    }
    await writeSources(dir, ep, material, usedPlaces, { items, res, sel });
    await writeCaption(dir, ep, items, res);
    let fresh = JSON.parse(await readFile(epPath, "utf8"));
    fresh.reelReal = { status: "built", builtAt, reel: "reel-real/reel.mp4", upload: "reel-real/reel-upload.mp4", cover: "reel-real/cover.jpg", coverGrid: "reel-real/cover-grid.jpg",
      coverInfo: res.cover, seconds: res.seconds, lines: items.filter((i) => i.kind === "voice").length, recordings: items.filter((i) => i.kind === "audio").length,
      hook: sel.hookText, selectedBy: sel.by, stills: res.stills.map((s) => `reel-real/${s}`), material: { documents: material.documents.length, footage: material.footage.length, places: usedPlaces.map((p) => p.label) } };
    await writeFile(epPath, JSON.stringify(fresh, null, 2));
    say(`  built: ${res.seconds.toFixed(1)} s, ${res.mb} MB (upload copy ${res.uploadMb} MB). Auditing.`);
    const audit = await auditReel(dir, fresh, { say });
    fresh = JSON.parse(await readFile(epPath, "utf8"));
    fresh.reelReal.audit = audit;
    await writeFile(epPath, JSON.stringify(fresh, null, 2));
    // A finding inside one narration line: that line's sentences go into exclude.json and the reel
    // is made once more without them. Level and length findings are the whole reel's, not a line's.
    if (!audit.clean && !retried) {
      const voiceItems = items.filter((it) => it.kind === "voice");
      const hit = new Map();
      for (const f of audit.where || []) {
        if (f.kind === "LEVEL" || f.kind === "LENGTH" || f.at == null) continue;
        const it = voiceItems.find((v) => f.at >= v.at - 0.05 && f.at <= v.at + v.dur + 0.05);
        if (it) for (const n of it.n || []) if (!hit.has(n)) hit.set(n, `${f.kind}: ${f.text}`.slice(0, 200));
      }
      if (hit.size) {
        const prevEx = (await readJson(join(REEL, "exclude.json")))?.sentences || [];
        const sentences = [...prevEx, ...[...hit].map(([n, why]) => ({ n, why, at: new Date().toISOString() }))];
        await writeFile(join(REEL, "exclude.json"), JSON.stringify({ note: "Sentences the reel audit caught; the reel is made without them.", sentences }, null, 2));
        say(`  audit caught ${audit.findings} thing(s) in sentence(s) ${[...hit.keys()].join(", ")}; making the reel again without them`);
        release();
        return await makeReel(id, { force: true, wait, plan, retried: true });
      }
    }
    const g = reelReady(dir, fresh);
    return { ok: true, id, built: true, clean: audit.clean, ready: g.ok, reel: join(REEL, "reel.mp4"), cover: join(REEL, "cover.jpg"), stills: res.stills.map((s) => join(REEL, s)), seconds: res.seconds,
      message: `Reel for "${ep.title}": ${res.seconds.toFixed(1)} s, ${audit.clean ? "audited clean" : `audit found ${audit.findings} thing(s): ${audit.list.join("; ")}`}. ${join(REEL, "reel.mp4")}` };
  } finally { release(); }
}

async function writeSources(dir, ep, material, places, made) {
  const REEL = join(dir, "reel-real");
  const words = (d, pg, a, b) => d.wordsByPage[String(pg)].words.slice(a, b + 1).map((w) => w[4]).join(" ");
  const highlights = new Map();
  for (const it of made?.items || []) for (const m of it.cand?.docs || []) {
    const d = material.documents.find((x) => x.id === m.doc);
    if (!highlights.has(d.id)) highlights.set(d.id, []);
    highlights.get(d.id).push({ page: m.page, words: [m.from, m.to], onPage: words(d, m.page, m.from, m.to), narrated: it.text });
  }
  const used = new Set((made?.items || []).flatMap((it) => [...(it.cand?.footage || []).map((f) => f.id), it.footageId]).filter(Boolean));
  for (const v of material.footage.filter((f) => f.kind === "video")) if (made) used.add(v.id);
  const S = {
    reel: made ? "reel-real/reel.mp4" : null, episode: ep.title, slug: ep.slug, built: made ? new Date().toISOString() : null,
    rule: "Only material released by police, prosecutors, the FBI, courts or another government office, never a news broadcast, nothing whose page restricts reuse; public aerial imagery; narration cut from the audited episode voice, whole sentences of the script.",
    documents: material.documents.map((d) => ({ id: d.id, title: d.title, office: d.officeName, url: d.url, via: d.via, archived: d.archived || null, inArchive: d.inArchive || null, file: `reel-real/src/${d.file}`, sha256: d.sha256, pages: d.pages, used: highlights.has(d.id) || (made && d === material.documents[0]), highlights: highlights.get(d.id) || [] })),
    footage: material.footage.map((f) => ({ id: f.id, kind: f.kind, office: f.officeName, label: f.label, url: f.url, via: f.via, archived: f.archived || null, file: f.external ? f.file : `reel-real/src/${f.file}`, sha256: f.sha256, seconds: f.seconds, used: used.has(f.id) })),
    places: places.map((p) => ({ label: p.label, area: p.sub, center: p.center, osm: p.osm, imagery: "USGS NAIP Imagery service (USDA NAIP, public domain), imagery.nationalmap.gov", lines: "OpenStreetMap contributors (ODbL), via Nominatim", private: p.private })),
    narration: made ? { source: "voice.wav (the episode's audited voice track)", audit: ep.audioAudit?.at, cuts: made.items.map((it) => ({ id: it.id, kind: it.kind, sentences: it.n || null, text: it.text || it.quote, from: it.start, to: it.end })) } : null,
    pagesRead: material.pages.map((p) => ({ url: p.url, title: p.title, archived: p.archived })),
    refused: material.refused, notUsed: material.notUsed,
  };
  await mkdir(REEL, { recursive: true });
  await writeFile(join(REEL, "sources.json"), JSON.stringify(S, null, 2));
}

async function writeCaption(dir, ep, items, res) {
  const voice = items.filter((i) => i.kind === "voice");
  const status = voice.filter((i) => i.cand.status).map((i) => i.text).pop();
  const shows = [];
  if (items.some((i) => i.kind === "audio") || res.credits.some((c) => /^Video:/.test(c))) shows.push("footage and audio released by the investigators");
  if (res.credits.some((c) => !/^(Video|Audio|Imagery):/.test(c))) shows.push("the court record itself");
  if (res.credits.some((c) => /^Imagery:/.test(c))) shows.push("the place from public aerial imagery");
  const credits = [...new Set(res.credits.map((c) => c.replace(/^Imagery: /, "Imagery: ")))].join(". ");
  const text = [voice[0].text, "", `Everything you see in this reel is the record: ${shows.join(", ").replace(/, ([^,]*)$/, " and $1")}. Every word is from the episode.`, ...(status && status !== voice[0].text ? ["", status] : []), "",
    `Full episode: ${(ep.pageUrl || `https://www.crimetimesnacks.com/episodes/${ep.slug}.html`).replace(/^https:\/\//, "")}`, "", credits].join("\n");
  await writeFile(join(dir, "reel-real", "caption.txt"), text.replace(/\n{3,}/g, "\n\n") + "\n");
}

// Published episodes whose reel is still the old kind, oldest first, so each cover can look at
// the ones before it.
async function backfillList() {
  const live = ((await readJson(join(here, "studio-episodes.json")))?.episodes || []).filter((e) => e.date).sort((a, b) => a.date.localeCompare(b.date));
  const drafts = [];
  for (const d of await readdir(DRAFTS)) { const ep = await readJson(join(DRAFTS, d, "episode.json")); if (ep?.slug && ["published", "committed", "pushed"].includes(ep.status)) drafts.push({ id: d, ep }); }
  const out = [];
  for (const e of live) {
    const m = drafts.filter((x) => x.ep.slug === e.slug).sort((a, b) => b.id.localeCompare(a.id))[0];
    if (m && existsSync(join(DRAFTS, m.id, "voice.wav"))) out.push({ id: m.id, title: m.ep.title, date: e.date, has: m.ep.reelReal?.status || null });
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  try {
    if (args.includes("--covers")) {
      // Covers only, oldest first, so each is chosen against the ones already refreshed before it.
      const results = [];
      for (const x of (await backfillList()).filter((b) => b.has === "built")) {
        const dir = join(DRAFTS, x.id), epPath = join(dir, "episode.json");
        try {
          const ep = await readJson(epPath);
          // A cover already posted stays as it went out (coverInfo.locked says when and where).
          if (ep.reelReal?.coverInfo?.locked) { results.push({ ok: true, id: x.id, message: `${x.id}: cover kept, ${ep.reelReal.coverInfo.locked}` }); say(results[results.length - 1].message); continue; }
          const cover = await refreshCover({ draftDir: dir, ep, automationDir: here, say });
          const fresh = await readJson(epPath);
          fresh.reelReal.coverInfo = cover; fresh.reelReal.coverRefreshedAt = new Date().toISOString();
          await writeFile(epPath, JSON.stringify(fresh, null, 2));
          results.push({ ok: true, id: x.id, message: `${x.id}: cover ${cover.kind}/${cover.style}, "${cover.text}"` });
        } catch (e) { results.push({ ok: false, id: x.id, message: `${x.id}: cover not remade: ${e.message}` }); }
        say(results[results.length - 1].message);
      }
      out({ ok: results.every((r) => r.ok), results, message: results.map((r) => r.message).join("\n") });
    } else if (args.includes("--backfill")) {
      const list = await backfillList();
      if (args.includes("--list")) { out({ ok: true, list, message: list.map((x) => `${x.date}  ${x.id}  ${x.has || "old reel"}`).join("\n") }); process.exit(0); }
      const results = [];
      for (const x of list) {
        if (x.has === "built" && !args.includes("--force")) continue;
        try { results.push(await makeReel(x.id, { force: args.includes("--force"), wait: !args.includes("--no-wait") })); }
        catch (e) { results.push({ ok: false, id: x.id, message: `${x.id}: ${e.message}` }); }
        say(results[results.length - 1].message);
        if (results[results.length - 1].busy) break;
      }
      out({ ok: results.every((r) => r.ok), results, message: results.map((r) => r.message).join("\n") });
    } else {
      const id = args.includes("--episode") ? args[args.indexOf("--episode") + 1] : args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
      if (!id) { out({ ok: false, message: "usage: episode-reel-real.mjs <draft-id> | --episode <draft-id> | --backfill [--list] | --covers" }); process.exit(1); }
      const outDir = args.includes("--out") ? resolve(args[args.indexOf("--out") + 1]) : null;
      const r = await makeReel(id, { force: args.includes("--force") || args.includes("--plan"), wait: !args.includes("--no-wait"), plan: args.includes("--plan"), outDir });
      out(r);
      if (r.plan && !asJson) console.log(JSON.stringify(r.items, null, 1), "hook:", r.hook);
      if (!r.ok) process.exit(r.busy ? 4 : 1);
    }
  } catch (e) {
    out({ ok: false, message: `episode-reel-real: ${e.message}` });
    if (!asJson) console.error(e.stack);
    process.exit(1);
  }
}
