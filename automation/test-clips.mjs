// Tests for the shared clip core (the pieces the weekly reel and the short-video formats share).
//   node --test automation/test-clips.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { withNeighbours } from "./reel-real/items.mjs";

test("withNeighbours brings a joined neighbour along", () => {
  const by = new Map([
    [5, { n: 5, joinNext: 6 }],
    [6, { n: 6 }],
    [8, { n: 8 }],
    [9, { n: 9, joinPrev: 8 }],
  ]);
  assert.deepEqual(withNeighbours([5, 9], by), [5, 6, 8, 9]);
});

import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { uploadBitrateK, defaultPicture } from "./reel-real/build.mjs";
import { clipReady } from "./reel-real/gate.mjs";
import { openingWhy, openingWhyIn, footageFirst } from "./reel-real/opening.mjs";

// The opening a clip must have to go out (reel-real/opening.mjs), written beside a fixture's video.
const GOOD_OPENING = { hook: { text: "One plain line", from: 0, to: 2.4 }, shots: [{ kind: "footage", from: 0, to: 2.4 }, { kind: "photo", from: 2.4, to: 6 }, { kind: "doc", from: 6, to: 9 }] };
function writeOpening(dir, tl = GOOD_OPENING) {
  mkdirSync(join(dir, "work"), { recursive: true });
  writeFileSync(join(dir, "work", "timeline.json"), JSON.stringify(tl));
}

test("uploadBitrateK keeps a 60 s clip under 10 MB", () => {
  assert.ok((uploadBitrateK(60) + 128) * 60 / 8 / 1024 < 9.5);
  assert.ok((uploadBitrateK(30) + 128) * 30 / 8 / 1024 < 9.5);
});

test("defaultPicture keeps at most one aerial", () => {
  const items = [0, 1, 2].map((k) => ({ id: `line${k + 1}`, kind: "voice", at: 0.08 + k * 6, dur: 6.2, cand: { docs: [], footage: [], places: ["p1"], status: false } }));
  const ctx = { material: { footage: [], documents: [] }, places: [{ id: "p1" }], endAt: 18.4, aerialMax: 1 };
  const shots = defaultPicture(items, ctx);
  assert.equal(shots.filter((s) => s.type === "map").length, 1);
  assert.ok(shots.length >= 6, "the other shots still fill the time");
  // The pictures cover the clip with no gap.
  assert.equal(shots[0].a, 0);
  const last = shots[shots.length - 1];
  assert.ok(Math.abs(last.a + last.dur - 18.4) < 0.01);
});

test("defaultPicture with a larger aerialMax keeps more", () => {
  const items = [0, 1].map((k) => ({ id: `line${k + 1}`, kind: "voice", at: 0.08 + k * 6, dur: 6.2, cand: { docs: [], footage: [], places: ["p1"] } }));
  const ctx = { material: { footage: [], documents: [] }, places: [{ id: "p1" }], endAt: 12.4, aerialMax: 3 };
  assert.equal(defaultPicture(items, ctx).filter((s) => s.type === "map").length, 3);
});

function clipDraft(builtAt, auditAfterMs = 1000) {
  const dir = mkdtempSync(join(tmpdir(), "clip-"));
  mkdirSync(join(dir, "clips", "series-1"), { recursive: true });
  writeFileSync(join(dir, "clips", "series-1", "clip.mp4"), "x");
  const clip = { status: "built", dir: "clips/series-1", builtAt, audit: { at: new Date(Date.now() + auditAfterMs).toISOString(), clean: true } };
  return { dir, clip };
}

test("clipReady refuses a clip built before the episode's last audio audit", () => {
  const { dir, clip } = clipDraft("2026-12-01T00:00:00Z");
  const r = clipReady(dir, { audioAudit: { at: "2026-12-05T00:00:00Z" } }, clip);
  assert.equal(r.ok, false);
  assert.match(r.reason, /audio/);
  rmSync(dir, { recursive: true, force: true });
});

test("clipReady passes an audited clip built after the audio audit", () => {
  const { dir, clip } = clipDraft("2026-12-10T00:00:00Z");
  const r = clipReady(dir, { audioAudit: { at: "2026-12-05T00:00:00Z" } }, clip);
  assert.equal(r.ok, true, r.reason);
  assert.match(r.file, /clip\.mp4$/);
  rmSync(dir, { recursive: true, force: true });
});

test("clipReady refuses a clip rebuilt after its audit, or one that was never audited", () => {
  const a = clipDraft("2026-12-10T00:00:00Z", -60000);
  assert.match(clipReady(a.dir, { audioAudit: { at: "2026-12-05T00:00:00Z" } }, a.clip).reason, /rebuilt after its audit/);
  const b = clipDraft("2026-12-10T00:00:00Z");
  delete b.clip.audit;
  assert.match(clipReady(b.dir, {}, b.clip).reason, /not been audited/);
  rmSync(a.dir, { recursive: true, force: true }); rmSync(b.dir, { recursive: true, force: true });
});

import { seamFindings } from "./reel-real/audit.mjs";
import { build, coverFrames, countAerials } from "./reel-real/build.mjs";

test("a voice-to-camera join that steps 6 dB is not a seam; a voice-to-voice step is", () => {
  const voice = (id, at) => ({ id, kind: "voice", at });
  const camera = { id: "cam1", kind: "camera", at: 10 };
  assert.deepEqual(seamFindings(voice("line1", 0), camera, { air: -50, before: -20, after: -14, step: 6 }), []);
  assert.deepEqual(seamFindings(camera, { ...camera, id: "cam2" }, { air: -20, before: -20, after: -14, step: 6 }), []);
  const f = seamFindings(voice("line1", 0), voice("line2", 10), { air: -50, before: -20, after: -14, step: 6 });
  assert.equal(f.length, 1);
  assert.match(f[0].text, /steps up 6/);
  // A voice join not in a pause is still held.
  assert.equal(seamFindings(voice("a", 0), voice("b", 5), { air: -15, before: -20, after: -20, step: 0 }).length, 1);
});

test("coverFrames gives a clip of only page shots something to make a cover from", () => {
  const vis = [0, 1].map((k) => ({ type: "page", kind: "page", still: { file: `p${k}.mp4`, at: 1 } }));
  const frames = coverFrames(vis, ["page"], { file: "clip.mp4", at: 1.2 });
  assert.deepEqual(Object.keys(frames), ["document"]);
  // The weekly kinds find nothing in such a clip, so the finished clip's own frame stands in.
  const weekly = coverFrames(vis, ["footage", "document", "aerial"], { file: "clip.mp4", at: 1.2 });
  assert.ok(Object.keys(weekly).length > 0);
  // Never empty, even with no shot of the kind at all.
  assert.deepEqual(coverFrames([], ["page"], { file: "clip.mp4", at: 1.2 }), { footage: { file: "clip.mp4", at: 1.2 } });
  assert.deepEqual(Object.keys(coverFrames([{ kind: "split", still: { file: "s.mp4", at: 1 } }, { kind: "camera", still: { file: "c.mp4", at: 1 } }], ["split", "camera"], null)), ["footage"]);
});

test("build refuses a picture with more aerials than aerialMax, split halves included", async () => {
  assert.equal(countAerials([{ type: "map" }, { type: "split", top: { type: "map" }, bottom: { type: "dark" } }, { type: "camera", bottom: { type: "map" } }]), 3);
  const dir = mkdtempSync(join(tmpdir(), "clip-build-"));
  const base = { draftDir: dir, ep: { title: "T" }, items: [{ id: "b1", kind: "beat", dur: 5 }], material: { footage: [], documents: [] }, places: [], hookText: null, say: () => {}, outDir: join(dir, "out"), aerialMax: 1 };
  const maps = () => [{ type: "map", place: "p", a: 0, dur: 2.5, item: "b1" }, { type: "map", place: "p", a: 2.5, dur: 2.5, item: "b1" }];
  await assert.rejects(build({ ...base, picture: maps }), /2 aerial/);
  await assert.rejects(build({ ...base, picture: () => [{ type: "split", top: { type: "map" }, bottom: { type: "map" }, a: 0, dur: 5, item: "b1" }] }), /2 aerial/);
  rmSync(dir, { recursive: true, force: true });
});

import { endStatusFor, statusLine } from "./reel-real/status.mjs";
import { kickerOf } from "./reel-real/build.mjs";
import { makeClip } from "./episode-clip.mjs";
import { FORMATS } from "./reel-real/formats/index.mjs";
import { BUSY_PATTERN, LOCK } from "./reel-real/idle.mjs";

const statusCands = [{ n: 3, text: "Something else.", status: false }, { n: 40, text: "Kohberger has pleaded not guilty.", status: true }];

test("endStatusFor returns the status sentence when no item carries it", () => {
  assert.equal(endStatusFor([{ kind: "voice", n: [3] }], statusCands), "Kohberger has pleaded not guilty.");
  assert.equal(statusLine(statusCands).n, 40);
});

test("endStatusFor returns null when an item carries it, or the script has none", () => {
  assert.equal(endStatusFor([{ kind: "voice", n: [3, 40] }], statusCands), null);
  assert.equal(endStatusFor([{ kind: "beat", dur: 2 }, { kind: "voice", n: [3] }], [{ n: 3, text: "x", status: false }]), null);
});

test("kickerOf prefers clipKicker, and falls back to the title", () => {
  assert.equal(kickerOf({ clipKicker: "The Idaho Four", caseTitle: "x", title: "y" }), "The Idaho Four");
  assert.equal(kickerOf({ caseTitle: "Bryan Kohberger", title: "The Idaho Murders" }), "The Idaho Murders");
});

test("makeClip does not start while something renders", async () => {
  const r = await makeClip("series", "no-such-draft", { wait: true, busyWith: () => "render.lock held by pid 1" });
  assert.equal(r.ok, false);
  assert.match(r.busy, /render.lock/);
});

test("the format registry names every format, and each stub says it is not built (only the episode reel is built elsewhere; every other format is built)", async () => {
  assert.deepEqual(Object.keys(FORMATS).sort(), ["camera", "clock", "episode", "file", "footage", "series", "tape", "twostories", "update"]);
  for (const [name, f] of Object.entries(FORMATS)) {
    assert.equal(f.name, name);
    assert.ok(Array.isArray(f.seconds) && f.seconds[0] < f.seconds[1], name);
    assert.equal(typeof f.aerialMax, "number");
    assert.equal(typeof f.clone, "boolean");
    if (!["episode", "tape", "footage", "series", "clock", "twostories", "file", "update", "camera"].includes(name)) assert.deepEqual(await f.variants({}), { none: "not built yet" });
  }
});

test("a build from this checkout can share the main checkout's render lock", () => {
  assert.match(BUSY_PATTERN, /episode-clip/);
  assert.match(BUSY_PATTERN, /footage-hunt/);
  assert.match(BUSY_PATTERN, /voice-line/);
  assert.ok(LOCK.endsWith("render.lock") || process.env.CTS_RENDER_LOCK);
});

test("every published episode has a kicker that fits the line", async () => {
  const { readFileSync } = await import("node:fs");
  const kick = JSON.parse(readFileSync(new URL("./clip-kickers.json", import.meta.url), "utf8"));
  const live = JSON.parse(readFileSync(new URL("./studio-episodes.json", import.meta.url), "utf8")).episodes;
  for (const e of live) {
    // With no entry the clip carries the episode's title (kickerOf), so a new episode never fails here for want of one.
    const k = kick[e.slug] || e.title;
    assert.ok(k, `no kicker for ${e.slug}`);
    assert.ok(k.length <= 60, `${e.slug}: "${k}" is ${k.length} characters`);
  }
});

test("makeClip holds a plan with no items or the wrong length, before any render", async () => {
  const { readFileSync, mkdtempSync: mk, mkdirSync: md, writeFileSync: wf, rmSync: rm } = await import("node:fs");
  const drafts = mk(join(tmpdir(), "clip-drafts-"));
  md(join(drafts, "d1"));
  wf(join(drafts, "d1", "episode.json"), JSON.stringify({ title: "T", slug: "t" }));
  const prep = { ep: { title: "T", slug: "t" }, material: { documents: [], footage: [] }, cands: [], byN: new Map(), aside: [], places: [], hadStatus: false, dir: join(drafts, "d1"), REEL: join(drafts, "d1", "reel-real") };
  const fake = (plan) => ({ name: "fake", seconds: [30, 60], aerialMax: 0, clone: true, variants: async () => [{ key: "fake-1" }], plan: async () => plan });
  const opts = (f) => ({ formats: { fake: f }, drafts, prepare: async () => prep, audited: async () => {}, lock: () => () => {}, say: () => {}, busyWith: () => "" });
  const empty = await makeClip("fake", "d1", opts(fake({ items: [], hookText: "x" })));
  assert.equal(empty.held, true);
  assert.match(empty.reason, /no items/);
  const short = await makeClip("fake", "d1", opts(fake({ items: [{ id: "line1", kind: "voice", start: 0, end: 16.2 }], hookText: "x" })));
  assert.equal(short.held, true);
  assert.match(short.reason, /20\.0 s.*30 to 60/);
  const ep = JSON.parse(readFileSync(join(drafts, "d1", "episode.json"), "utf8"));
  assert.equal(ep.clips[0].status, "held");
  assert.ok(!existsSync(join(drafts, "d1", "clips", "fake-1", "clip.mp4")));
  rm(drafts, { recursive: true, force: true });
});

test("the shared busy pattern covers every script weekly used to wait for, and the new ones", () => {
  for (const s of ["tts_clone.py", "episode-voice.mjs", "episode-audit.mjs", "episode-repair.mjs", "episode-reel-real.mjs", "reel-audit.mjs", "episode-weekly.mjs x --draft y", "episode-clip.mjs", "footage-hunt.mjs", "voice-line.mjs"]) assert.match(s, new RegExp(BUSY_PATTERN), s);
  assert.doesNotMatch("episode-weekly.mjs", new RegExp(BUSY_PATTERN));
});

import { splitParts, partNote } from "./reel-real/formats/series.mjs";
import { checkSelection } from "./reel-real/select.mjs";

const cand = (n, o = {}) => ({ n, words: 10, text: `Police found item ${n} near the river.`, docs: [], footage: [], places: [], material: true, status: false, question: false, ...o });
const script = (count, statusAt = null) => Array.from({ length: count }, (_, n) => cand(n, n === statusAt ? { status: true } : {}));

test("splitParts puts the status in the last part and uses no sentence twice", () => {
  const cands = script(90, 88);
  const runs = splitParts(cands, 3);
  assert.equal(runs.length, 3);
  assert.ok(runs[2].some((c) => c.n === 88));
  assert.ok(!runs[0].some((c) => c.n === 88) && !runs[1].some((c) => c.n === 88));
  const all = runs.flat().map((c) => c.n);
  assert.equal(new Set(all).size, all.length);
  // Story order: every sentence of one run comes before every sentence of the next, status aside.
  assert.ok(Math.max(...runs[0].map((c) => c.n)) < Math.min(...runs[1].map((c) => c.n)));
});

test("splitParts keeps a status line near the middle in the last part, with the sentence joined to it", () => {
  const cands = script(90, 40);
  cands[39].joinNext = 40; cands[40].joinPrev = 39;
  const runs = splitParts(cands, 2);
  assert.ok(runs[1].some((c) => c.n === 40) && runs[1].some((c) => c.n === 39));
  assert.ok(!runs[0].some((c) => c.n === 39 || c.n === 40));
});

// A planning context with no model and no audio: lines are cut into items of `secs(n)` seconds each.
const fakeItems = (secs = () => 4) => async ({ lines, by }) => {
  const groups = [];
  for (const n of lines) { const c = by.get(n), g = groups[groups.length - 1]; if (g && g.last.n + 1 === c.n) { g.cands.push(c); g.last = c; } else groups.push({ cands: [c], last: c }); }
  return groups.map((g, k) => ({ id: `line${k + 1}`, kind: "voice", start: 0, end: g.cands.reduce((a, c) => a + secs(c.n), 0), text: g.cands.map((c) => c.text).join(" "), cand: { docs: [], footage: [], places: [], status: g.cands.some((c) => c.status) }, n: g.cands.map((c) => c.n) }));
};
const planCtx = (secs) => ({ chat: async () => { throw new Error("no model in a unit test"); }, loadConfig: async () => ({}), say: () => {}, makeItems: fakeItems(secs) });
const prepOf = (cands) => ({ cands, byN: new Map(cands.map((c) => [c.n, c])), ep: { title: "Test case" }, dir: "none", material: {} });

test("series falls back to two parts when a third cannot reach 85 words", async () => {
  const series = FORMATS.series;
  assert.equal(series.name, "series");
  const full = script(90);
  const three = await series.variants(prepOf(full), planCtx());
  assert.deepEqual(three.map((v) => v.key), ["series-1", "series-2", "series-3"]);
  assert.equal(three[0].part, "Part 1 of 3");
  const thin = script(90).map((c) => (c.n >= 30 && c.n < 60 && c.n >= 36 ? { ...c, material: false } : c));
  const two = await series.variants(prepOf(thin), planCtx());
  assert.deepEqual(two.map((v) => v.key), ["series-1", "series-2"]);
  assert.equal(two[1].part, "Part 2 of 2");
  const bare = script(90).map((c) => ({ ...c, material: false }));
  assert.ok(Array.isArray(await series.variants({ ...prepOf(bare), byN: new Map() }, planCtx())) === false);
});

test("a series is all or none: variants offers no parts when one is too short, and plan for part 1 holds naming it", async () => {
  const series = FORMATS.series;
  const cands = script(90);
  // Every part has the words; the second half of the script is cut into pieces too short to make 45 s.
  const secs = (n) => (n >= 30 ? 0.4 : 4);
  const none = await series.variants(prepOf(cands), planCtx(secs));
  assert.ok(!Array.isArray(none) && /Part 2 of 2/.test(none.none), JSON.stringify(none));
  const prep = prepOf(script(90));
  const hold = await series.plan(prep, { key: "series-1", index: 1, of: 2, part: "Part 1 of 2" }, planCtx(secs));
  assert.ok(hold.hold && /Part 2 of 2/.test(hold.hold) && !hold.items, JSON.stringify(hold));
  // Without the short part, the same call plans part 1.
  const ok = await series.plan(prepOf(script(90)), { key: "series-1", index: 1, of: 2, part: "Part 1 of 2" }, planCtx());
  assert.ok(ok.items?.length && !ok.hold);
  assert.equal(ok.centre, undefined, "a series has no centre");
});

test("variants and plan plan each part once", async () => {
  let calls = 0;
  const ctx = planCtx(); const inner = ctx.makeItems; ctx.makeItems = async (a) => { calls++; return inner(a); };
  const prep = prepOf(script(90));
  const vs = await FORMATS.series.variants(prep, ctx);
  const afterVariants = calls;
  for (const v of vs) assert.ok((await FORMATS.series.plan(prep, v, ctx)).items);
  assert.equal(calls, afterVariants);
});

test("checkSelection with requireStatus false accepts a part without the status line", () => {
  const cands = script(30, 25);
  const sel = { lines: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], hookText: "Police found item 0 near the river." };
  assert.ok(checkSelection(sel, cands).some((b) => /where the accused stands/.test(b)));
  assert.deepEqual(checkSelection(sel, cands, { requireStatus: false }), []);
  assert.deepEqual(checkSelection({ ...sel, lines: [...sel.lines, 25] }, cands), []);
});

test("a part's first sentence cannot point back", () => {
  const cands = script(30);
  cands[5].text = "That night the second car left the lot with its lights off.";
  const sel = { lines: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14], hookText: "" };
  assert.ok(checkSelection(sel, cands, { requireStatus: false }).some((b) => /points back/.test(b)));
});

test("partNote names the other parts by number", () => {
  assert.equal(partNote(1, 3), "Part 2 and Part 3 follow on this account.");
  assert.equal(partNote(3, 3), "Part 1 and Part 2 are on this account.");
  assert.equal(partNote(2, 3), "Part 3 follows on this account. Part 1 is on this account.");
  assert.equal(partNote(1, 2), "Part 2 follows on this account.");
});

import { opensCold, orderLines } from "./reel-real/formats/series.mjs";

test("opensCold refuses a part that opens on a line needing the one before it", () => {
  for (const t of ["He then drove north.", "That night the car left.", "The second shot hit the wall.", "Three days later, that message changed.", "The next morning police arrived.", "Meanwhile the lab ran the swab.", "So what did the DNA show?", "She told investigators she did not know him."]) assert.equal(opensCold(t), false, t);
  for (const t of ["Detectives believe all four murders happened between 4:00 and 4:25 a.m.", "Moscow police chief James Fry said this: \"We cannot say that there is no threat.\"", "Bryan Kohberger pleaded guilty to all five counts on July 2, 2025."]) assert.equal(opensCold(t), true, t);
});

test("orderLines puts the hook's joined line first and the status line last", () => {
  const by = new Map([[5, { n: 5 }], [9, { n: 9, joinPrev: 8 }], [8, { n: 8, joinNext: 9 }], [20, { n: 20 }], [30, { n: 30 }]]);
  assert.deepEqual(orderLines([20, 5, 9, 8, 30], 9, 30, by), [8, 9, 5, 20, 30]);
});

// Fix round 1: lines that stand alone, an end-card status that stands alone, a hook that is the first line heard.
import { standsAlone } from "./reel-real/select.mjs";
import { usable, seriesHook, HOOK_CHARS } from "./reel-real/formats/series.mjs";
import { standaloneStatus, hasVerb } from "./reel-real/status.mjs";

test("standsAlone rejects lines that talk to the listener or lean on a line before, and accepts ordinary facts", () => {
  for (const t of ["Now let's go to Dylan Mortensen.", "Line that up with what you already know.", "It never got that far.", "Remember, the two of them got home at 1:56.", "Stay with me here.", "Here's the thing about the phone.", "As we said, the car was white.", "Three days later, the lab called.", "But then the phone went dark."]) assert.equal(standsAlone(t), false, t);
  for (const t of ["She was a member of the Pi Beta Phi sorority.", "On the night of the murders, the two of them slept in Mogen's room.", "The FBI found a match sharing 250 centimorgans of DNA.", "The arrest was the end of the search, but it was the start of a long road through the courts.", "She told investigators she did not know him.", "Moscow police chief James Fry said this: \"We cannot say that there is no threat.\""]) assert.equal(standsAlone(t), true, t);
  // Joined to the sentence before it, a line may open on a connective but still may not talk to the listener.
  assert.equal(standsAlone("But in July 2026, he filed a petition.", { joined: true }), true);
  assert.equal(standsAlone("Now let's go to Dylan Mortensen.", { joined: true }), false);
});

test("a series part is cut only from lines that stand alone, joined lines included", () => {
  const texts = { 3: "Now let's go to Dylan Mortensen.", 5: "It never got that far.", 9: "Line that up with what you already know." };
  const cands = script(30).map((c) => (texts[c.n] ? { ...c, text: texts[c.n] } : c));
  cands[11].joinNext = 12; cands[12].joinPrev = 11; cands[12].text = "But the door was open.";   // joined: fine
  cands[15].joinNext = 16; cands[16].joinPrev = 15; cands[16].text = "Remember, it was dark.";     // joined to a line that fails: both go
  const by = new Map(cands.map((c) => [c.n, c]));
  const kept = usable(cands, by);
  for (const c of kept) assert.equal(standsAlone(c.text, { joined: c.joinPrev != null }), true, c.text);
  assert.ok(![3, 5, 9, 15, 16].some((n) => kept.some((c) => c.n === n)));
  assert.ok(kept.some((c) => c.n === 11) && kept.some((c) => c.n === 12));
});

test("the end card's status is the whole chain when it stands alone, else a standalone sentence, else a hold", () => {
  const plea = { n: 10, text: "Kohberger pleaded guilty on July 2, 2025 and was sentenced to life without parole.", status: true, words: 14 };
  const petition = { n: 11, text: "But in July 2026, Kohberger filed a petition.", status: true, joinPrev: 10, words: 8 };
  const got = endStatusFor([{ kind: "voice", n: [3] }], [plea, petition]);
  assert.equal(got, "Kohberger pleaded guilty on July 2, 2025 and was sentenced to life without parole. But in July 2026, Kohberger filed a petition.");
  assert.equal(endStatusFor([{ kind: "voice", n: [11] }], [plea, petition]), null);
  // A bare continuation with nothing to join it to cannot stand on the end card.
  const bare = { n: 11, text: "But in July 2026, Kohberger filed a petition.", status: true, words: 8 };
  const held = endStatusFor([{ kind: "voice", n: [3] }], [bare]);
  assert.ok(held?.hold && /cannot stand alone on the end card/.test(held.hold));
  // A chain too long for the card falls back to the last status sentence that stands alone.
  const long = { n: 10, text: "Kohberger pleaded guilty on July 2, 2025 " + "and was sentenced ".repeat(16) + "to life.", status: true, words: 60 };
  const alone = { n: 9, text: "Kohberger has been sentenced to life without parole.", status: true, words: 8 };
  assert.deepEqual(standaloneStatus([alone, long, petition]).ns, [9]);
});

test("a series hook is the first line heard, or a clause of it, and fits two lines", () => {
  const line = "Detectives believe all four murders happened between 4:00 and 4:25 a.m.";
  assert.equal(seriesHook(line), line);
  // A first line joined to the next is heard from its first sentence.
  assert.equal(seriesHook("Fewer than eight miles west of Moscow sits Pullman, Washington. It's home to Washington State University."), "Fewer than eight miles west of Moscow sits Pullman, Washington.");
  const long = "When officers arrived at the house on King Road that morning, they found a scene that the department later described as the worst in its history, and a county coroner who had never seen one.";
  const h = seriesHook(long);
  assert.ok(long.includes(h) && h.length <= HOOK_CHARS, h);
  assert.doesNotMatch(h, /^Part \d/);
});

import { dropOrphans } from "./reel-real/formats/series.mjs";
import { pronounSubject } from "./reel-real/select.mjs";

test("a pronoun-subject line stays only right after its predecessor or its join chain", () => {
  const she = cand(7, { text: "She told investigators she did not recognize him." });
  const other = cand(3, { text: "Detectives believe all four murders happened between 4:00 and 4:25 a.m." });
  const before = cand(6, { text: "Dylan Mortensen was a roommate." });
  const by = new Map([she, other, before, cand(9, { text: "Police found a knife.", joinNext: 10 }), cand(10, { text: "She did not touch it.", joinPrev: 9 })].map((c) => [c.n, c]));
  assert.deepEqual(dropOrphans([3, 7], by), [3]);
  assert.deepEqual(dropOrphans([6, 7], by), [6, 7]);
  assert.deepEqual(dropOrphans([3, 9, 10], by), [3, 9, 10]);
  // A line the opening keeps stays; one cut together with a dropped line goes with it.
  assert.deepEqual(dropOrphans([3, 7], by, new Set([7])), [3, 7]);
  const chained = new Map([cand(4, { text: "He then drove away.", joinNext: 5 }), cand(5, { text: "The car was white.", joinPrev: 4 }), cand(1, { text: "Police found a knife." })].map((c) => [c.n, c]));
  assert.deepEqual(dropOrphans([1, 4, 5], chained), [1]);
  for (const t of ["She told investigators x.", "Her first thought was it.", "At 4 a.m., she called 911.", "They left."]) assert.equal(pronounSubject(t), true, t);
  for (const t of ["When Goncalves got home, she ran.", "Police found it.", "The house was empty."]) assert.equal(pronounSubject(t), false, t);
});

test("quoted speech is not the narrator addressing the listener, and a named period is not a back-reference", () => {
  assert.equal(standsAlone("A surviving roommate heard an unfamiliar male voice say, \u201cIt\u2019s okay; I\u2019m going to help you.\u201d"), true);
  assert.equal(standsAlone("A surviving roommate heard an unfamiliar male voice say, \"It's okay; I'm going to help you.\""), true);
  assert.equal(standsAlone("That fall semester, five female University of Idaho students were renting a house together off campus."), true);
  assert.equal(standsAlone("There is one more ordinary thread tying him to that third floor, though."), false);
  for (const t of ["That night, five students were home.", "That happened in a rented house.", "That fall, it never got that far.", "Now let's go to Dylan Mortensen.", "You'll see why in a moment."]) assert.equal(standsAlone(t), false, t);
  // The narrator speaking as "I" is about the episode, not the case (found on the Paul and Paris draft's status chain).
  assert.equal(standsAlone("When I started on this one, I expected the usual shape."), false);
  assert.equal(standsAlone("The crash closed Interstate I-90 for six hours."), true);
  // The same words outside the quotes are still the narrator.
  assert.equal(standsAlone("I'm going to help you, he said."), false);
});

test("a status the last part narrates as the fallback sentence is not repeated on the end card", () => {
  const alone = { n: 9, text: "Kohberger has been sentenced to life without parole.", status: true, words: 8 };
  const long = { n: 10, text: "Kohberger pleaded guilty on July 2, 2025 " + "and was sentenced ".repeat(16) + "to life.", status: true, words: 60 };
  const petition = { n: 11, text: "But in July 2026, Kohberger filed a petition.", status: true, joinPrev: 10, words: 8 };
  assert.deepEqual(standaloneStatus([alone, long, petition]).ns, [9]);
  assert.equal(endStatusFor([{ kind: "voice", n: [3] }, { kind: "voice", n: [9] }], [alone, long, petition]), null);
  assert.equal(typeof endStatusFor([{ kind: "voice", n: [3] }], [alone, long, petition]), "string");
});

test("a long first sentence with no comma is cut to the first words heard, within two lines", () => {
  const line = "Officers from the Moab City Police Department identified the van driving erratically near the entrance to Arches National Park and conducted a traffic stop.";
  const h = seriesHook(line);
  assert.ok(h.length <= HOOK_CHARS && h.endsWith("...") && line.startsWith(h.slice(0, -3)), h);
  const dated = seriesHook("Around 11:30 at night, Paul's girlfriend sees Paris at her father's house on Gould Avenue.");
  assert.ok(dated.length <= HOOK_CHARS && dated.length > 40, dated);
});

test("a cut hook never ends on a word that opens the next phrase", () => {
  const h = seriesHook("The Moab City Police Department later investigated whether or not its officers handled the case in accordance with the department's policies.");
  assert.ok(h.endsWith("...") && !/\b(its|or|not|whether)\.\.\.$/.test(h), h);
});

// Fix round 3: all or none holds at the gate (E), the status obeys the pronoun rule (F), a status is a
// statement with a verb (G), and a dated time phrase is not a back-reference (H).
function seriesDraft(parts) {
  const dir = mkdtempSync(join(tmpdir(), "series-"));
  const clips = parts.map((p, i) => {
    const key = `series-${i + 1}`;
    mkdirSync(join(dir, "clips", key), { recursive: true });
    writeFileSync(join(dir, "clips", key, "clip.mp4"), "x");
    const base = { key, format: "series", part: `Part ${i + 1} of ${parts.length}`, dir: `clips/${key}` };
    if (p === "held") return { ...base, status: "held", held: "the audit found a seam" };
    return { ...base, status: "built", builtAt: "2026-12-01T00:00:00Z", audit: { at: new Date(Date.now() + 1000).toISOString(), clean: p === "clean" } };
  });
  return { dir, clips };
}

test("a series part is ready only when every part of its set is ready", () => {
  const ok = seriesDraft(["clean", "clean", "clean"]);
  for (const c of ok.clips) assert.equal(clipReady(ok.dir, { clips: ok.clips }, c).ok, true, c.key);
  const bad = seriesDraft(["clean", "clean", "held"]);
  for (const c of bad.clips.slice(0, 2)) { const r = clipReady(bad.dir, { clips: bad.clips }, c); assert.equal(r.ok, false); assert.match(r.reason, /Part 3 of 3/); }
  const missing = seriesDraft(["clean", "clean", "clean"]);
  assert.equal(clipReady(missing.dir, { clips: missing.clips.slice(0, 2) }, missing.clips[0]).ok, false);
  // A part that is not part of a set is judged alone.
  const solo = seriesDraft(["clean"]);
  assert.equal(clipReady(solo.dir, { clips: [] }, { ...solo.clips[0], part: undefined }).ok, true);
});

test("makeClip holding one part of a set records every sibling held, naming the part", async () => {
  const { readFileSync, mkdtempSync: mk, mkdirSync: md, writeFileSync: wf, rmSync: rm } = await import("node:fs");
  const drafts = mk(join(tmpdir(), "clip-set-"));
  md(join(drafts, "d1"));
  const built = (i) => ({ key: `series-${i}`, format: "series", part: `Part ${i} of 3`, dir: `clips/series-${i}`, status: "built", audit: { clean: true } });
  wf(join(drafts, "d1", "episode.json"), JSON.stringify({ title: "T", slug: "t", clips: [built(1), built(2)] }));
  const prep = { ep: { title: "T", slug: "t" }, material: { documents: [], footage: [] }, cands: [], byN: new Map(), aside: [], places: [], hadStatus: false, dir: join(drafts, "d1"), REEL: join(drafts, "d1", "reel-real") };
  const fmt = { name: "series", seconds: [45, 62], aerialMax: 1, clone: true, variants: async () => [1, 2, 3].map((i) => ({ key: `series-${i}`, part: `Part ${i} of 3`, index: i, of: 3 })), plan: async () => ({ items: [] }) };
  const opts = { formats: { series: fmt }, drafts, prepare: async () => prep, audited: async () => {}, lock: () => () => {}, say: () => {}, busyWith: () => "" };
  // A dry run writes nothing.
  await makeClip("series", "d1", { ...opts, key: "series-3", plan: true });
  assert.equal(JSON.parse(readFileSync(join(drafts, "d1", "episode.json"), "utf8")).clips.every((c) => c.status === "built"), true);
  const r = await makeClip("series", "d1", { ...opts, key: "series-3" });
  assert.equal(r.held, true);
  const clips = JSON.parse(readFileSync(join(drafts, "d1", "episode.json"), "utf8")).clips;
  assert.deepEqual(clips.map((c) => c.status), ["held", "held", "held"]);
  assert.match(clips[0].held, /Part 3 of 3/);
  assert.match(clips[1].held, /Part 3 of 3/);
  assert.equal(clips[0].part, "Part 1 of 3");
  rm(drafts, { recursive: true, force: true });
});

test("a status never opens on a bare pronoun, and a verbless list is no status", () => {
  const named = { n: 5, text: "Kohberger has been sentenced to life without parole.", status: true, words: 8 };
  const he = { n: 9, text: "He has been sentenced to life without parole.", status: true, words: 8 };
  assert.deepEqual(standaloneStatus([named, he]).ns, [5]);
  assert.match(standaloneStatus([he]).hold, /cannot stand alone/);
  assert.equal(endStatusFor([{ kind: "voice", n: [3] }], [he])?.hold ? true : false, true);
  const list = { n: 7, text: "A crime, an investigation, arrests, a verdict, an ending.", status: true, words: 9 };
  assert.ok(standaloneStatus([list]).hold);
  assert.ok(standaloneStatus([named, list]).ns);
  for (const t of ["He was sentenced to life without parole and gave up his right to appeal.", "Kohberger filed a petition for post-conviction relief"]) {
    const c = { n: 2, text: t.startsWith("He ") ? t.replace("He ", "Kohberger ") : t, status: true, words: 12 };
    assert.deepEqual(standaloneStatus([c]).ns, [2], t);
  }
  assert.equal(hasVerb("He was sentenced to life without parole and gave up his right to appeal."), true);
  assert.equal(hasVerb("Kohberger filed a petition for post-conviction relief"), true);
  assert.equal(hasVerb("A crime, an investigation, arrests, a verdict, an ending."), false);
});

test("a leading date, year or named period before a full clause is not a back-reference", () => {
  assert.equal(standsAlone("That night in 1999, five students were home."), true);
  assert.equal(standsAlone("That night in October 1999, five students were home."), true);
  assert.equal(standsAlone("That night, five students were home."), false);
  assert.equal(standsAlone("That night in 1999, he left."), false);
});

// Format 3, Minute by minute: the times a document records, and a clock told over its page.
import { findTimes, timeline, timesIn } from "./reel-real/times.mjs";
import { beatDur } from "./reel-real/formats/clock.mjs";

const wordsOf = (str) => str.split(/\s+/).map((t, i) => [i * 10, 0, i * 10 + 9, 5, t]);

test("findTimes reads twelve- and twenty-four-hour times", () => {
  const t = findTimes(wordsOf("at 4:04 a.m. and again at 1604 hours, then 4:17 AM"));
  assert.deepEqual(t.map((x) => x.text), ["4:04 a.m.", "1604 hours", "4:17 AM"]);
  assert.deepEqual(t.map((x) => x.minutes), [244, 964, 257]);
  assert.deepEqual([t[0].from, t[0].to], [1, 2]);
});

test("findTimes ignores scores and verses", () => {
  assert.deepEqual(findTimes(wordsOf("a 3:2 ratio")), []);
  assert.deepEqual(findTimes(wordsOf("as John 3:16 says")), []);
});

test("a time with seconds reads as its hour and minute", () => {
  const t = findTimes(wordsOf("At approximately 16:39:16 the vehicle stopped"));
  assert.deepEqual(t.map((x) => [x.text, x.minutes]), [["16:39:16", 999]]);
  assert.deepEqual(timesIn("It was 16:39:16 when the van stopped."), [999]);
});

const docWith = (id, str) => ({ id, title: id, wordsByPage: { "1": { words: wordsOf(str) } } });

test("timeline needs four distinct times", () => {
  const three = docWith("a", "At 4:00 a.m. one. At 4:04 a.m. two. At 4:10 a.m. three. Again 4:04 a.m. four.");
  assert.equal(timeline([three]), null);
  const four = docWith("b", "At 4:00 a.m. one. At 4:04 a.m. two. At 4:10 a.m. three. Again 4:04 a.m. dup. At 4:17 a.m. four.");
  const tl = timeline([three, four]);
  assert.equal(tl.doc.id, "b");
  assert.deepEqual(tl.beats.map((b) => b.minutes), [240, 244, 250, 257]);
  assert.equal(tl.beats[0].page, 1);
});

test("beat durations shorten by 0.15 s to a floor of 1.2 s", () => {
  assert.equal(beatDur(0), 2.2);
  assert.equal(+beatDur(1).toFixed(2), 2.05);
  assert.equal(beatDur(7), 1.2);
  assert.equal(beatDur(20), 1.2);
});

const clockPrep = (status) => {
  const T = (n, text, o = {}) => cand(n, { text, material: true, ...o });
  const cands = [
    T(0, "Four students were killed in a house on King Road in Moscow, Idaho."),
    T(1, "At 4:00 a.m., a neighbor heard a thud through the wall."),
    T(2, "Detectives later reviewed the video from the street."),
    T(3, "At 4:04 a.m., she heard a dog barking."),
    T(4, "At 4:10 a.m., a white car drove past the house."),
    T(5, "At 4:17 a.m., the car left the street."),
    T(6, status, { status: true }),
  ];
  const doc = docWith("aff", "At 4:00 a.m. a thud. At 4:04 a.m. a dog. At 4:10 a.m. a car. At 4:17 a.m. it left.");
  return { cands, byN: new Map(cands.map((c) => [c.n, c])), ep: { title: "Test case", clipKicker: "The victims" }, dir: "none", material: { documents: [doc], footage: [] }, places: [] };
};

test("clock voices a time sentence only when it stands alone, and a pronoun line with no antecedent is a silent beat", async () => {
  const prep = clockPrep("He was sentenced to life in prison.");
  const vs = await FORMATS.clock.variants(prep, planCtx());
  assert.deepEqual(vs.map((v) => v.key), ["clock-aff"]);
  const plan = await FORMATS.clock.plan(prep, vs[0], planCtx());
  assert.ok(plan.items, JSON.stringify(plan));
  assert.deepEqual(plan.items.map((i) => i.kind), ["voice", "beat", "voice"]);
  assert.deepEqual(plan.items[0].n, [0, 1]);
  assert.equal(plan.items[1].dur, 2.05);
  assert.deepEqual(plan.items[2].n, [4, 5]);
  assert.equal(plan.hookText.startsWith("Four students"), true);
  assert.equal(plan.centre, "doc:aff", "the document is the clock's centre");
  // The sentence that states 4:04 a.m. is never voiced: it opens on "she" and its predecessor is not in the clip.
  assert.ok(!plan.items.some((i) => (i.n || []).includes(3)));
});

test("clock narrates the status as standaloneStatus gives it, and never a pronoun-led one", async () => {
  const lone = clockPrep("He was sentenced to life in prison.");
  const none = await FORMATS.clock.plan(lone, { key: "clock-aff", doc: "aff" }, planCtx());
  assert.ok(!none.items.some((i) => (i.n || []).includes(6)), "a pronoun-led status is not narrated");
  const named = clockPrep("Kohberger was sentenced to life in prison.");
  const ok = await FORMATS.clock.plan(named, { key: "clock-aff", doc: "aff" }, planCtx());
  assert.ok(ok.items[ok.items.length - 1].n.includes(6), "the status statement closes the clip");
  assert.match(ok.items[ok.items.length - 1].text, /sentenced to life/);
});

test("clock's picture shows each beat's page with its time highlighted, and the overlay ticks the time", async () => {
  const prep = clockPrep("Kohberger was sentenced to life in prison.");
  const plan = await FORMATS.clock.plan(prep, { key: "clock-aff", doc: "aff" }, planCtx());
  let at = 0.08;
  for (const it of plan.items) { it.dur = it.kind === "beat" ? it.dur : it.end - it.start; it.at = at; at += it.dur; }
  const endAt = at + 0.25;
  const shots = plan.picture(plan.items, { material: prep.material, places: [], endAt });
  assert.equal(shots[0].a, 0);
  const last = shots[shots.length - 1];
  assert.ok(Math.abs(last.a + last.dur - endAt) < 0.01);
  for (let i = 1; i < shots.length; i++) assert.ok(Math.abs(shots[i].a - (shots[i - 1].a + shots[i - 1].dur)) < 0.01, `gap before shot ${i}`);
  assert.ok(shots.filter((s) => s.type === "doc" && s.hl?.length).length >= 4);
  assert.ok(!shots.some((s) => s.type === "map"));
  const ov = plan.overlay(plan.items, { endAt });
  assert.deepEqual(ov.clock.map((c) => c.text), ["4:00 AM", "4:04 AM", "4:10 AM", "4:17 AM"]);
  assert.equal(ov.clockBig, true);
  assert.equal(ov.clock[1].from, 240);
});

// Format 4: two stories (what was said, what the record shows).
import twostories, { statementSides, pairs, fairEnough, clipPairs } from "./reel-real/formats/twostories.mjs";

const dk = (doc, page) => [{ doc, page, from: 1, to: 6, score: 3, distinctive: 1, title: doc, excerpt: "x" }];
const tsCands = (status, { said = "Watts told investigators his wife had left with the girls.", shows = "But phone records showed her phone never left the house.", extra = [] } = {}) => {
  const cs = [];
  for (let n = 0; n < 24; n++) cs.push(cand(n, { text: `Police found item ${n} near the river.`, material: false, docs: [] }));
  cs[10] = cand(10, { text: said, docs: dk("aff", 2) });
  cs[14] = cand(14, { text: shows, docs: dk("aff", 5) });
  for (const [n, o] of extra) cs[n] = cand(n, o);
  cs[20] = cand(20, { text: status, status: true });
  return cs;
};

test("pairs finds a statement and what the record shows", () => {
  const cs = tsCands("Watts has pleaded not guilty.");
  assert.deepEqual(statementSides(cs).map((c) => c.n), [10]);
  const ps = pairs(cs);
  assert.equal(ps.length, 1);
  assert.deepEqual([ps[0].said.n, ps[0].shows.n], [10, 14]);
  // The record side must be a different page, and within eight sentences.
  assert.equal(pairs(tsCands("x", { extra: [[14, { text: "But phone records showed her phone never left the house.", docs: dk("aff", 2) }]] })).length, 0);
  assert.equal(pairs(tsCands("x", { extra: [[14, { text: "Police saw item 14 near the river.", docs: dk("aff", 5) }], [19, { text: "But phone records showed her phone never left the house.", docs: dk("aff", 5) }]] })).length, 0);
});

test("fairEnough refuses an unattributed record side when nobody is convicted", () => {
  const cs = tsCands("He has pleaded not guilty.", { shows: "His car was at the house in fact.", });
  const p = pairs(cs)[0];
  assert.equal(typeof fairEnough(p, cs), "string");
  const ok = tsCands("He has pleaded not guilty.", { shows: "Investigators said his car was at the house in fact." });
  assert.equal(fairEnough(pairs(ok)[0], ok), null);
});

test("fairEnough accepts the same pair after a guilty plea", () => {
  const cs = tsCands("Watts pleaded guilty and was sentenced to life.", { shows: "His car was at the house in fact." });
  assert.equal(fairEnough(pairs(cs)[0], cs), null);
});

test("fairEnough does not count a conviction that was vacated", () => {
  const cs = tsCands("He was convicted in 2023.", { shows: "His car was at the house in fact." });
  cs[21] = cand(21, { text: "The convictions were vacated in 2025." });
  assert.equal(typeof fairEnough(pairs(cs)[0], cs), "string");
  const plain = tsCands("He was convicted in 2023.", { shows: "His car was at the house in fact." });
  assert.equal(fairEnough(pairs(plain)[0], plain), null);
  const inStatus = tsCands("He was convicted in 2023, but the verdict was overturned.", { shows: "His car was at the house in fact." });
  assert.equal(typeof fairEnough(pairs(inStatus)[0], inStatus), "string");
});

test("the said line names its speaker; the shows line may open on But but not on a bare pronoun", () => {
  const by = (cs) => new Map(cs.map((c) => [c.n, c]));
  const pron = tsCands("Watts has pleaded not guilty.", { said: "He told investigators his wife had left with the girls." });
  assert.equal(pairs(pron).length, 1, "the brief's pairs() does not judge the speaker");
  assert.equal(clipPairs(pron, by(pron)).length, 0);
  const pronShows = tsCands("Watts has pleaded not guilty.", { shows: "He showed in fact that her phone never left the house." });
  assert.equal(clipPairs(pronShows, by(pronShows)).length, 0);
  const kept = tsCands("Watts has pleaded not guilty.");
  assert.deepEqual(clipPairs(kept, by(kept)).map((p) => [p.said.n, p.shows.n]), [[10, 14]]);
  // A pronoun-led shows line that is the said line's script successor has its antecedent.
  const next = tsCands("Watts has pleaded not guilty.", { extra: [[11, { text: "Police said his phone records showed it never left the house.", docs: dk("aff", 5) }]] });
  assert.ok(clipPairs(next, by(next)).some((p) => p.shows.n === 11));
});

test("twostories plans said, shows and the status over a split picture with both labels", async () => {
  const cs = tsCands("Watts has pleaded not guilty.", { shows: "But investigators said phone records showed her phone never left the house.", extra: [[11, { text: "Police said he was home all night.", docs: [] }], [13, { text: "Police said the phone was never moved.", docs: [] }]] });
  const prep = { cands: cs, byN: new Map(cs.map((c) => [c.n, c])), ep: { title: "Test case" }, dir: "none", material: { documents: [{ id: "aff", title: "aff", wordsByPage: {} }], footage: [] }, places: [] };
  const ctx = planCtx(() => 8);
  ctx.chat = async () => ({ text: '{"pick":0}', provider: "test" });
  const vs = await twostories.variants(prep, ctx);
  assert.deepEqual(vs.map((v) => v.key), ["twostories-10-14"]);
  const plan = await twostories.plan(prep, vs[0], ctx);
  assert.ok(plan.items, JSON.stringify(plan));
  assert.deepEqual([twostories.seconds, twostories.aerialMax, twostories.clone], [[30, 52], 0, true]);
  assert.equal(plan.centre, "doc:aff:p2", "the said side is its centre");
  const text = plan.items.map((i) => i.text).join(" ");
  assert.match(text, /Watts told investigators/); assert.match(text, /phone records showed/); assert.match(text, /pleaded not guilty/);
  assert.match(plan.hookText, /^Watts told investigators/);
  let at = 0.08; for (const it of plan.items) { it.dur = it.end - it.start; it.at = at; at += it.dur; }
  const shots = plan.picture(plan.items, { material: prep.material, places: [], endAt: at + 0.25 });
  assert.ok(shots.every((s) => s.type === "split"));
  assert.equal(shots[0].a, 0);
  assert.deepEqual([shots[0].top.page, shots[0].bottom.page], [2, 5]);
  const ov = plan.overlay(plan.items, { endAt: at + 0.25 });
  assert.deepEqual([ov.split.top, ov.split.bottom], ["What was said", "What the record shows"]);
});

test("a statement on footage with no document pairs with a later document line, and the top half is the footage", async () => {
  const cs = tsCands("Watts has pleaded not guilty.", { shows: "But investigators said phone records showed her phone never left the house." });
  cs[10] = cand(10, { text: "Watts told investigators in the body camera video his wife had left with the girls.", docs: [], footage: [{ id: "bwc", kind: "video", score: 0.9 }] });
  assert.deepEqual(statementSides(cs).map((c) => c.n), [10]);
  const ps = pairs(cs);
  assert.equal(ps.length, 1);
  assert.deepEqual([ps[0].said.n, ps[0].shows.n, ps[0].top.kind], [10, 14, "footage"]);
  // The record side stays a document line: no document, no pair. Audio is not footage to show.
  const bare = cs.map((c) => (c.n === 14 ? { ...c, docs: [] } : c));
  assert.equal(pairs(bare).length, 0);
  assert.equal(statementSides(cs.map((c) => (c.n === 10 ? { ...c, footage: [{ id: "a", kind: "audio", score: 1 }] } : c))).length, 0);
  const prep = { cands: cs, byN: new Map(cs.map((c) => [c.n, c])), ep: { title: "Test case" }, dir: "none", material: { documents: [{ id: "aff", title: "aff", wordsByPage: {} }], footage: [{ id: "bwc", kind: "video" }] }, places: [] };
  const ctx = planCtx(() => 8);
  const vs = await twostories.variants(prep, ctx);
  const plan = await twostories.plan(prep, vs[0], ctx);
  assert.ok(plan.items, JSON.stringify(plan));
  let at = 0.08; for (const it of plan.items) { it.dur = it.end - it.start; it.at = at; at += it.dur; }
  const shot = plan.picture(plan.items, { endAt: at + 0.25 })[0];
  assert.deepEqual([shot.type, shot.top.type, shot.top.id, shot.bottom.type, shot.bottom.page], ["split", "footage", "bwc", "doc", 5]);
});

test("two stories reads only a completed verdict as a conviction", () => {
  const shows = "His car was at the house in fact.";
  for (const st of ["He has not been convicted of any crime.", "He faces life in prison if convicted.", "He could be sentenced to death.", "He is yet to be convicted.", "Prosecutors are seeking a conviction.", "He is expected to accept a guilty plea.", "He rejected a guilty plea offer.", "A guilty plea is under discussion."]) {
    const cs = tsCands(st, { shows });
    assert.equal(typeof fairEnough(pairs(cs)[0], cs), "string", st);
  }
  const done = tsCands("He was convicted of first-degree murder in 2019.", { shows });
  assert.equal(fairEnough(pairs(done)[0], done), null);
  const plea = tsCands("He entered a guilty plea in 2025.", { shows });
  assert.equal(fairEnough(pairs(plea)[0], plea), null);
});

// Format 5: the file, opened (a released FBI Vault or National Archives file, page after page).
import file, { archiveFiles, researchNames, narratedPages } from "./reel-real/formats/file.mjs";
import { joinGroups, turnFilter, TURN } from "./reel-real/build.mjs";
import { spawnSync } from "node:child_process";

const vault = (id, pages, o = {}) => ({ id, pages, title: `FBI Records: The Vault, Some Case ${id}`, url: "https://vault.fbi.gov/Some%20Case/Some%20Case%20Part%2001/at_download/file", via: "https://vault.fbi.gov/Some%20Case/Some%20Case%20Part%2001/view",
  file: `${id}.pdf`, dir: `none/${id}`, wordsByPage: Object.fromEntries(Array.from({ length: Math.min(pages, 60) }, (_, k) => [String(k + 1), { w: 2448, h: 3168, words: Array.from({ length: 12 }, (_, i) => [100 + i * 150, 200 + (i >> 2) * 100, 220 + i * 150, 260 + (i >> 2) * 100, `w${i}`, 0, i >> 2]) }])), ...o });

test("archiveFiles keeps vault and archives files of five pages or more", () => {
  const docs = [vault("v12", 12), vault("a3", 3, { url: "https://www.archives.gov/files/x.pdf", via: null }), vault("c20", 20, { url: "https://www.courts.state.example.us/f.pdf", via: null })];
  assert.deepEqual(archiveFiles({ documents: docs }).map((d) => d.id), ["v12"]);
  const nara = vault("n6", 6, { url: "https://catalog.archives.gov/OpaAPI/media/1/content/x.pdf", via: null });
  assert.deepEqual(archiveFiles({ documents: [nara] }).map((d) => d.id), ["n6"]);
  assert.deepEqual(archiveFiles({}), []);
});

test("file variants say why when there is no archive file", async () => {
  const v = await file.variants({ cands: [], material: { documents: [vault("a3", 3), vault("c20", 20, { url: "https://example.us/x.pdf", via: null })] }, research: "" });
  assert.match(v.none, /no FBI Vault or National Archives file/);
  assert.match((await file.variants({}) ).none, /no FBI Vault or National Archives file/);
});

test("researchNames: the research must cite the file's address or name its title", () => {
  const d = vault("v12", 12);
  assert.equal(researchNames(d, "Sources: https://vault.fbi.gov/Some%20Case and more."), true);
  assert.equal(researchNames(d, "see https://vault.fbi.gov/Some Case/Some Case Part 01/view"), false, "a space ends an address");
  assert.equal(researchNames(d, "https://vault.fbi.gov/Some%20Case/Some%20Case%20Part%2001/view)."), true);
  assert.equal(researchNames(d, "https://vault.fbi.gov/"), false, "the bare host names no file");
  assert.equal(researchNames(d, "https://vault.fbi.gov/Other%20Case"), false);
  assert.equal(researchNames(d, "https://example.org/Some%20Case"), false);
  assert.equal(researchNames(d, "the file FBI Records: The Vault, Some Case v12, released in 2011"), true);
  assert.equal(researchNames(d, "nothing about it"), false);
});

// A 12-page vault file, a script whose sentences match its pages 3, 5, 8 and 10, and a status.
const FILE_RESEARCH = "Sources\nhttps://vault.fbi.gov/Some%20Case\n";
const mkFile = (o = {}, pages = 12) => {
  const doc = vault("v12", pages);
  const T = (n, text, extra = {}) => cand(n, { text, material: false, ...extra });
  const dm = (page, from = 1, to = 6, score = 4) => [{ doc: "v12", page, from, to, score, distinctive: 1, title: "x", excerpt: "x" }];
  const cs = Array.from({ length: 30 }, (_, n) => T(n, `Agents filed memo number ${n} at the field office in the city.`));
  cs[0] = T(0, "A young couple was shot on a lonely road outside the city in 1969.", { material: true });
  cs[6] = T(6, "The first letter reached the newspaper three weeks after the shooting.", { material: true, docs: dm(3) });
  cs[10] = T(10, "Agents compared the handwriting on the envelope with samples from suspects.", { material: true, docs: dm(5) });
  cs[11] = T(11, "The comparison was inconclusive according to the laboratory report.", { material: true, docs: dm(5, 2, 7, 3) });
  cs[15] = T(15, "A second memo listed every cipher the killer had mailed to the paper.", { material: true, docs: dm(8) });
  cs[19] = T(19, "The bureau closed its file after years without an arrest or a suspect.", { material: true, docs: dm(10) });
  cs[25] = T(25, "The case remains unsolved and no one has ever been charged.", { status: true, material: true });
  const prep = { cands: cs, byN: new Map(cs.map((c) => [c.n, c])), ep: { title: "Test case", clipKicker: "The couple" }, dir: "none", REEL: "none", research: FILE_RESEARCH, material: { documents: [doc], footage: [] }, places: [], ...o };
  return { prep, doc, cs };
};
const interestOf = (scores) => async () => scores.map((s, i) => ({ page: i + 1, redaction: s, ink: 0, words: 12, score: s }));
// Page scores of a 16-page file (page 1 is the cover sheet): pages 3, 5, 8 and 10 carry the narrated lines.
const flatScores = [0.2, 0.1, 0.9, 0.35, 0.8, 0.3, 0.7, 0.6, 0.05, 0.5, 0.4, 0.15, 0.45, 0.25, 0.95, 0.02];

test("a 12-page vault file the research does not name gives none, naming the file", async () => {
  const { prep } = mkFile({ research: "Sources\nhttps://vault.fbi.gov/Another%20Case\n" });
  const v = await file.variants(prep, planCtx());
  assert.ok(v.none, JSON.stringify(v));
  assert.match(v.none, /research/);
  assert.match(v.none, /Some Case v12/);
  assert.equal(Array.isArray(await file.variants(mkFile().prep, planCtx())), true);
});

test("file variants: one per named file the script speaks to, keyed by the document", async () => {
  const { prep } = mkFile();
  const vs = await file.variants(prep, planCtx());
  assert.deepEqual(vs.map((v) => v.key), ["file-v12"]);
  const silent = mkFile();
  silent.cs.forEach((c) => { c.docs = []; });
  assert.match((await file.variants(silent.prep, planCtx())).none, /says too little/);
});

test("narratedPages takes the strongest lines whose pages ascend, one line to a page", () => {
  const { prep, doc } = mkFile();
  const lines = narratedPages(prep, doc, new Set(prep.cands.map((c) => c.n)));
  assert.deepEqual(lines.map((l) => l.page), [3, 5, 8, 10]);
  assert.deepEqual(lines.map((l) => l.n), [6, 10, 15, 19]);
  // A later line on an earlier page is not taken: the pages would run backward.
  const back = mkFile();
  back.cs[22] = { ...back.cs[22], text: "A last memo went back over the first letter and its postmark.", material: true, docs: [{ doc: "v12", page: 4, from: 1, to: 4, score: 9 }] };
  assert.ok(narratedPages(back.prep, back.doc, new Set(back.prep.cands.map((c) => c.n))).every((l, i, a) => !i || l.page > a[i - 1].page));
});

test("file plans the hook, the matched lines in script order and the status, over the pages", async () => {
  const { prep, doc } = mkFile({}, 16);
  const ctx = { ...planCtx(() => 6), interest: interestOf(flatScores) };
  const [variant] = await file.variants(prep, ctx);
  const plan = await file.plan(prep, variant, ctx);
  assert.ok(plan.items, JSON.stringify(plan));
  assert.deepEqual([file.seconds, file.aerialMax, file.clone], [[30, 52], 0, true]);
  assert.equal(plan.centre, `doc:${variant.doc}`, "the file is the centre");
  const ns = plan.items.flatMap((i) => i.n);
  assert.equal(ns[0], 0, "the hook first");
  assert.deepEqual(ns.filter((n) => [6, 10, 15, 19].includes(n)), [6, 10, 15, 19]);
  assert.ok(ns.includes(25), "the status closes it");
  assert.equal(ns[ns.length - 1], 25);
  assert.match(plan.hookText, /^A young couple was shot/);
  let at = 0.08; for (const it of plan.items) { it.dur = it.end - it.start; it.at = at; at += it.dur; }
  const endAt = at + 0.25;
  const shots = plan.picture(plan.items, { material: prep.material, places: [], endAt });
  assert.ok(shots.every((s) => s.type === "page" && s.doc === "v12"));
  assert.equal(shots[0].a, 0); assert.equal(shots[0].page, 1, "the cover sheet opens it");
  const last = shots[shots.length - 1];
  assert.ok(Math.abs(last.a + last.dur - endAt) < 0.01);
  for (let i = 1; i < shots.length; i++) { assert.ok(Math.abs(shots[i].a - (shots[i - 1].a + shots[i - 1].dur)) < 0.01, `gap before shot ${i}`); assert.ok(shots[i].page > shots[i - 1].page, "file order"); assert.equal(shots[i].turn, true); }
  assert.equal(shots[0].turn, undefined);
  for (const s of shots) assert.ok(s.dur >= 1.9 && s.dur <= 4.6, `shot of ${s.dur} s`);
  // The page carrying a narrated line is on screen as that line starts, with its highlight.
  const it6 = plan.items.find((i) => i.n.includes(6));
  const at6 = shots.find((s) => Math.abs(s.a - it6.at) < 0.01);
  assert.equal(at6.page, 3);
  assert.ok(Array.isArray(at6.hl) && at6.hl.length >= 1 && at6.hl[0].x1 > at6.hl[0].x0);
  assert.equal(shots.filter((s) => s.hl).length, 4);
  // Six seconds an item is two pages: the narrated page, then the best page between it and the next narrated one.
  assert.deepEqual(shots.map((s) => s.page), [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 13, 15]);
  assert.deepEqual(shots.filter((s) => s.hl).map((s) => s.page), [3, 5, 8, 10]);
  // The status holds no page of its own beyond what is left of the file after the last narrated page.
  assert.ok(shots[shots.length - 1].page > 10);
  assert.equal(plan.coverKinds[0], "page");
  assert.equal(doc.id, "v12");
});

test("a file with few pages to spare holds each page longer rather than showing one twice", async () => {
  const { prep } = mkFile();
  const ctx = { ...planCtx(() => 6), interest: interestOf(flatScores.slice(0, 12)) };
  const plan = await file.plan(prep, { key: "file-v12", doc: "v12" }, ctx);
  assert.ok(plan.items, JSON.stringify(plan));
  let at = 0.08; for (const it of plan.items) { it.dur = it.end - it.start; it.at = at; at += it.dur; }
  const shots = plan.picture(plan.items, { endAt: at + 0.25 });
  const pages = shots.map((s) => s.page);
  assert.equal(new Set(pages).size, pages.length, `a page twice: ${pages}`);
  assert.deepEqual(pages, [...pages].sort((a, b) => a - b));
  for (let i = 1; i < shots.length; i++) assert.ok(Math.abs(shots[i].a - (shots[i - 1].a + shots[i - 1].dur)) < 0.01);
  assert.ok(Math.abs(shots[shots.length - 1].a + shots[shots.length - 1].dur - (at + 0.25)) < 0.01);
});

test("file holds when the script says too little that the file shows", async () => {
  const { prep } = mkFile({}, 16);
  prep.cands.forEach((c) => { if (c.n !== 6) c.docs = []; });
  const plan = await file.plan(prep, { key: "file-v12", doc: "v12" }, { ...planCtx(() => 6), interest: interestOf(flatScores) });
  assert.match(plan.hold, /too little/);
});

test("joinGroups chains the shots a page turn joins, and turnFilter lines each turn up with its page", () => {
  const vis = [{ a: 0, dur: 3 }, { a: 3, dur: 2.5, turn: true }, { a: 5.5, dur: 2.6, turn: true }, { a: 8.1, dur: 4 }, { a: 12.1, dur: 1, turn: true }];
  const g = joinGroups(vis);
  assert.deepEqual(g.map((x) => x.length), [3, 2]);
  assert.equal(TURN, 0.35);
  const f = turnFilter(g[0]);
  assert.match(f, /^\[0:v\]\[1:v\]xfade=transition=slideleft:duration=0\.35:offset=3(\.000)?\[x1\];\[x1\]\[2:v\]xfade=transition=slideleft:duration=0\.35:offset=5\.5(00)?\[x2\]$/);
  assert.equal(joinGroups([{ a: 0, dur: 2 }, { a: 2, dur: 2 }]).length, 2);
});

test("docs.py interest measures bars of different heights at staggered rows column by column", () => {
  const dir = mkdtempSync(join(tmpdir(), "interest-bars-"));
  const py = (...a) => spawnSync("python", ["-I", ...a], { encoding: "utf8", windowsHide: true });
  // Two solid bars side by side, 128x80 pt and 180x20 pt: the tall one starts first and ends last, the short one sits inside its rows.
  const mk = py("-c", `import pymupdf, sys
d = pymupdf.open()
p = d.new_page()
for k in range(12): p.insert_text((72, 100 + k * 20), "the agents reviewed the file again today", fontsize=11)
p.draw_rect(pymupdf.Rect(72, 300, 200, 380), color=None, fill=(0, 0, 0))
p.draw_rect(pymupdf.Rect(220, 320, 400, 340), color=None, fill=(0, 0, 0))
print(p.rect.width * p.rect.height)
d.save(sys.argv[1])`, join(dir, "b.pdf"));
  assert.equal(mk.status, 0, mk.stderr);
  const area = (128 * 80 + 180 * 20) / Number(mk.stdout.trim());
  const docs = join(import.meta.dirname, "reel-real", "docs.py");
  assert.equal(py(docs, "extract", join(dir, "b.pdf"), dir, "1").status, 0);
  const r = py(docs, "interest", join(dir, "b.pdf"), dir, "1");
  assert.equal(r.status, 0, r.stderr);
  const [row] = JSON.parse(r.stdout);
  assert.ok(Math.abs(row.redaction - area) < 0.002, `redaction ${row.redaction}, the bars cover ${area.toFixed(4)}`);
  // A bar is not ink: when a column is given another column's end row the bar's own pixels are left over as ink the OCR did not read.
  assert.ok(row.ink < 0.1, `ink ${row.ink}: the bars were not all taken out of it`);
  rmSync(dir, { recursive: true, force: true });
});

test("docs.py interest scores redaction and ink, and the cover sheet leads", () => {
  const dir = mkdtempSync(join(tmpdir(), "interest-"));
  const py = (...a) => spawnSync("python", ["-I", ...a], { encoding: "utf8", windowsHide: true });
  const mk = py("-c", `import pymupdf, sys
d = pymupdf.open()
for i in range(3):
    p = d.new_page()
    for k in range(12): p.insert_text((72, 100 + k * 20), "the agents reviewed the file again today", fontsize=11)
    if i == 1: p.draw_rect(pymupdf.Rect(72, 400, 400, 440), color=(0, 0, 0), fill=(0, 0, 0))
d.save(sys.argv[1])`, join(dir, "f.pdf"));
  assert.equal(mk.status, 0, mk.stderr);
  const docs = join(import.meta.dirname, "reel-real", "docs.py");
  assert.equal(py(docs, "extract", join(dir, "f.pdf"), dir, "3").status, 0);
  const r = py(docs, "interest", join(dir, "f.pdf"), dir, "1-3");
  assert.equal(r.status, 0, r.stderr);
  const rows = JSON.parse(r.stdout);
  assert.deepEqual(rows.map((x) => x.page), [1, 2, 3]);
  assert.ok(rows[1].redaction > 0.01, JSON.stringify(rows[1]));
  assert.equal(rows[0].redaction, 0);
  assert.ok(rows[0].words >= 12 * 7);
  assert.ok(rows[1].score > rows[2].score, "the redacted page outscores a plain one");
  assert.equal(rows[0].score, 0.2, "page 1 carries the cover bonus and nothing else");
  for (const x of rows) assert.ok(Math.abs(x.score - (3 * x.redaction + 2 * x.ink + (x.page === 1 ? 0.2 : 0))) < 0.002, JSON.stringify(x));
  rmSync(dir, { recursive: true, force: true });
});

// ---- Queue and rotation (clips-plan.mjs) ----
import { slotsFrom, planSlots, staleCases, staleReasons, buildPool, readPosted, readViews, holdStale, insertUpdate, writeQueue, readQueue, materialCentre } from "./clips-plan.mjs";
import { readFileSync } from "node:fs";

const FORMATS6 = ["tape", "footage", "clock", "twostories", "file", "episode"];
const COVERS = [["document", "top"], ["footage", "block"], ["map", "bottom"], ["titlecard", "titlecard"], ["document", "block"]];
// A pool of n clips over ten cases, six formats, five cover looks.
function fixturePool(n = 30) {
  return Array.from({ length: n }, (_, i) => ({
    draft: `d${i % 10}`, key: `${FORMATS6[i % 6]}-${i}`, format: FORMATS6[i % 6], caseSlug: `case-${i % 10}`,
    publishDate: "2026-11-01", coverKind: COVERS[i % 5][0], coverStyle: COVERS[i % 5][1], centre: `m${i}`, path: `d${i % 10}/clips/${i}`,
  }));
}
const emptyQ = () => ({ slots: [] });
const live = (q) => q.slots.filter((s) => s.status !== "skipped");
const daysOf = (q) => q.slots.slice().sort((a, b) => a.date.localeCompare(b.date));

test("slots land at 18:00 Chicago across the DST change", () => {
  const s = slotsFrom("2026-03-07", 3);
  assert.deepEqual(s.map((x) => x.date), ["2026-03-07", "2026-03-08", "2026-03-09"]);
  assert.deepEqual(s.map((x) => x.at), ["2026-03-08T00:00:00Z", "2026-03-08T23:00:00Z", "2026-03-09T23:00:00Z"]);
});

test("no format two days running and no case two days running", () => {
  const q = planSlots(emptyQ(), fixturePool(30), { today: "2026-12-14", views: {} });
  const d = daysOf(q);
  assert.equal(d.length, 14);
  assert.ok(d.every((s) => s.status === "queued"), "a pool of 30 fills all 14 days");
  for (let i = 1; i < d.length; i++) {
    assert.notEqual(d[i].format, d[i - 1].format, `format repeats on ${d[i].date}`);
    assert.notEqual(d[i].case, d[i - 1].case, `case repeats on ${d[i].date}`);
  }
  // No format more than twice in any 7 days.
  for (let i = 0; i + 7 <= d.length; i++) {
    const n = {};
    for (const s of d.slice(i, i + 7)) n[s.format] = (n[s.format] || 0) + 1;
    assert.ok(Math.max(...Object.values(n)) <= 2, JSON.stringify(n));
  }
  assert.equal(new Set(d.map((s) => s.centre)).size, 14, "no material is the centre of two clips");
});

test("series parts go Monday, Wednesday, Friday of the week after it publishes", () => {
  const pool = fixturePool(30).concat([1, 2, 3].map((i) => ({ draft: "dS", key: `series-${i}`, format: "series", caseSlug: "case-s", publishDate: "2026-12-09", index: i, of: 3, part: `Part ${i} of 3`, coverKind: "titlecard", coverStyle: `s${i}`, centre: `sc${i}`, path: `dS/clips/series-${i}` })));
  const q = planSlots(emptyQ(), pool, { today: "2026-12-14", views: {} });
  const ser = daysOf(q).filter((s) => s.format === "series");
  assert.deepEqual(ser.map((s) => s.date), ["2026-12-14", "2026-12-16", "2026-12-18"]);
  assert.deepEqual(ser.map((s) => s.key), ["series-1", "series-2", "series-3"]);
  // A series with a part missing goes out as nothing.
  const q2 = planSlots(emptyQ(), pool.filter((c) => c.key !== "series-2"), { today: "2026-12-14", views: {} });
  assert.equal(q2.slots.filter((s) => s.format === "series").length, 0);
  // And an older episode's series does not take a slot.
  const q3 = planSlots(emptyQ(), pool.map((c) => (c.format === "series" ? { ...c, publishDate: "2026-11-01" } : c)), { today: "2026-12-14", views: {} });
  assert.equal(q3.slots.filter((s) => s.format === "series").length, 0, "its week after is past");
});

test("a queued back-catalog slot gives its day to the series, and the clip goes back to the pool", () => {
  const base = planSlots(emptyQ(), fixturePool(30), { today: "2026-12-14", views: {} });
  const bumped = base.slots.find((s) => s.date === "2026-12-14");
  const series = [1, 2].map((i) => ({ draft: "dS", key: `series-${i}`, format: "series", caseSlug: "case-s", publishDate: "2026-12-09", index: i, of: 2, coverKind: "titlecard", coverStyle: `s${i}`, centre: `sc${i}`, path: `x${i}` }));
  const q = planSlots(base, fixturePool(30).concat(series), { today: "2026-12-14", views: {} });
  // Two parts go on two of the three days only if all three days exist: 2 parts take Monday and Wednesday.
  assert.equal(q.slots.find((s) => s.date === "2026-12-14").key, "series-1");
  assert.ok(bumped.key !== "series-1");
});

test("neighbours never share cover kind and style", () => {
  const pool = fixturePool(30).map((c, i) => (i % 2 ? { ...c, coverKind: "document", coverStyle: "top" } : c));
  const q = planSlots(emptyQ(), pool, { today: "2026-12-14", views: {} });
  const d = daysOf(q).filter((s) => s.status === "queued");
  assert.ok(d.length >= 10);
  for (let i = 1; i < d.length; i++) {
    const a = d[i - 1], b = d[i];
    assert.ok(!(a.coverKind === b.coverKind && a.coverStyle === b.coverStyle), `${a.date} and ${b.date} share ${a.coverKind}/${a.coverStyle}`);
  }
});

test("a day with nothing eligible is skipped, never filled with a repeat", () => {
  // Three clips of one format: never two days running, so a plan cannot use them on adjacent days.
  const pool = [0, 1, 2].map((i) => ({ draft: `d${i}`, key: `tape-${i}`, format: "tape", caseSlug: `c${i}`, publishDate: "2026-11-01", coverKind: "map", coverStyle: `s${i}`, centre: `m${i}`, path: `p${i}` }));
  const q = planSlots(emptyQ(), pool, { today: "2026-12-14", views: {} });
  const d = daysOf(q);
  assert.equal(d.length, 14);
  assert.equal(d.filter((s) => s.status === "queued").length, 3, "all three are used once, never adjacent, and every other day is skipped");
  for (let i = 1; i < d.length; i++) assert.ok(!(d[i].status === "queued" && d[i - 1].status === "queued"));
  assert.ok(d.some((s) => s.status === "skipped" && s.reason));
  // Nothing at all: every day skipped.
  assert.ok(daysOf(planSlots(emptyQ(), [], { today: "2026-12-14" })).every((s) => s.status === "skipped"));
  // A clip never goes in twice.
  const one = planSlots(emptyQ(), pool.slice(0, 1), { today: "2026-12-14" });
  assert.equal(live(one).length, 1);
});

test("back catalog goes by views, then the case's next clip", () => {
  const pool = fixturePool(30);
  const views = { "case-7": 500, "case-3": 300 };
  const q = planSlots(emptyQ(), pool, { today: "2026-12-14", views });
  const d = daysOf(q);
  assert.equal(d[0].case, "case-7");
  assert.equal(d[1].case, "case-3");
});

test("writeQueue keeps a slot another writer changed", () => {
  const dir = mkdtempSync(join(tmpdir(), "queue-"));
  const f = join(dir, "clips-queue.json");
  writeQueue(f, () => ({ slots: [{ date: "2026-12-14", status: "queued", key: "a" }, { date: "2026-12-15", status: "queued", key: "b" }] }));
  const stale = readQueue(f); // a writer that read the file earlier
  writeQueue(f, (q) => { q.slots.find((s) => s.key === "b").status = "held"; return q; });
  writeQueue(f, (q) => { q.slots.find((s) => s.key === "a").status = "posted"; return q; });
  const now = JSON.parse(readFileSync(f, "utf8"));
  assert.deepEqual(now.slots.map((s) => s.status), ["posted", "held"]);
  assert.equal(stale.slots[1].status, "queued", "the earlier snapshot is not what was written");
  assert.ok(!existsSync(`${f}.${process.pid}.tmp`), "the temp file was renamed away");
  rmSync(dir, { recursive: true, force: true });
});

test("a stale case's clips are held, and keep their day", () => {
  const eps = [{ id: "d1", slug: "ep-one", title: "Ep One", caseSlug: "case-1", publishDate: "2026-12-01" }];
  const updates = [{ case_slug: "case-1", happened_on: "2026-12-10", title: "Man sentenced to life", summary: "A judge sentenced him." }];
  assert.deepEqual([...staleCases(updates, [], eps)], ["case-1"]);
  // An update that changes nothing about where the accused stands is not stale.
  assert.equal(staleCases([{ case_slug: "case-1", happened_on: "2026-12-10", title: "Family holds vigil", summary: "Friends gathered." }], [], eps).size, 0);
  // Before the episode, it is already in the script.
  assert.equal(staleCases([{ ...updates[0], happened_on: "2026-11-20" }], [], eps).size, 0);
  // A correction to that episode that changes the verdict.
  const corr = [{ date: "2026-12-12", url: "/episodes/ep-one.html", where: "Episode: Ep One", wrong: "He was convicted.", fixed: "The verdict was vacated." }];
  assert.deepEqual([...staleCases([], corr, eps)], ["case-1"]);
  // An episode re-voiced after the event has caught up.
  assert.equal(staleCases(updates, [], [{ ...eps[0], audioAudit: { at: "2026-12-11T05:00:00Z" } }]).size, 0);

  const pool = fixturePool(30);
  const q = planSlots(emptyQ(), pool, { today: "2026-12-14", views: {} });
  const mine = q.slots.find((s) => s.case === "case-1");
  const held = holdStale(q, staleReasons(updates, [], eps));
  const after = held.slots.find((s) => s.date === mine.date);
  assert.equal(after.status, "held");
  assert.match(after.held, /sentenced/i);
  // Re-planning does not refill the held day, and the held clip is not queued on another.
  const again = planSlots(held, pool, { today: "2026-12-14", views: {}, stale: staleReasons(updates, [], eps) });
  assert.equal(again.slots.find((s) => s.date === mine.date).status, "held");
  assert.ok(!again.slots.some((s) => s.status === "queued" && s.case === "case-1"));
  // When the case is no longer stale its clips come back.
  const back = holdStale(again, new Map());
  assert.equal(back.slots.find((s) => s.date === mine.date).status, "queued");
});

test("stale means a completed change, not a procedural step", () => {
  const eps = [{ id: "d1", slug: "ep-one", title: "Ep One", caseSlug: "case-1", publishDate: "2026-12-01" }];
  const up = (title, summary = "") => staleCases([{ case_slug: "case-1", happened_on: "2026-12-10", title, summary }], [], eps).size;
  assert.equal(up("Judge denies motion to recuse in plea withdrawal bid", "The defence sought a new judge before the plea hearing."), 0);
  assert.equal(up("Parole hearings set for Lyle and Erik Menendez in February 2027"), 0);
  assert.equal(up("Judge denies bid to reconsider dismissal of indictments"), 0);
  assert.equal(up("Defendant faces sentencing next month"), 0);
  assert.equal(up("He will be sentenced in March", "A trial is not expected."), 0);
  assert.equal(up("Man was sentenced to life in prison"), 1);
  assert.equal(up("Defendant pleads guilty", "He entered the plea on Tuesday."), 1);
  assert.equal(up("Jury finds him not guilty", "He was found not guilty of all counts."), 1);
  assert.equal(up("Court vacates murder conviction"), 1);
  assert.equal(up("Prosecutors drop all charges"), 1);
  assert.equal(up("Judge declares mistrial"), 1);
  for (const t of ["Jury convicted him of murder", "Jury convicts Smith", "Judge sentences Smith to life", "Jury finds Smith guilty", "The jury found him guilty on all counts", "Smith found guilty of murder"]) assert.equal(up(t), 1, t);
  for (const t of ["Jury will decide whether to convict Smith", "Smith could be found guilty", "He faces life if convicted"]) assert.equal(up(t), 0, t);
  // A correction counts only when it is to this episode's own page.
  const page = [{ date: "2026-12-12", url: "/cases.html", where: "Case pages: Ep One", wrong: "Open", fixed: "convicted, 2019-2023" }];
  assert.equal(staleCases([], page, eps).size, 0);
});

test("the same material of the same episode is never the centre of two queued clips; no centre never blocks", () => {
  const mk = (i, o) => ({ draft: "dA", key: `file-${i}`, format: ["file", "clock", "tape", "footage"][i], caseSlug: `c${i}`, publishDate: "2026-11-01", coverKind: "map", coverStyle: `s${i}`, path: `p${i}`, ...o });
  const twin = planSlots(emptyQ(), [mk(0, { centre: "doc:x" }), mk(1, { centre: "doc:x" })], { today: "2026-12-14" });
  assert.equal(live(twin).length, 1, "two clips of one document in one episode: only one is queued");
  const other = planSlots(emptyQ(), [mk(0, { centre: "doc:x" }), mk(1, { centre: "doc:x", draft: "dB" })], { today: "2026-12-14" });
  assert.equal(live(other).length, 2, "the same id in another episode is different material");
  const none = planSlots(emptyQ(), [mk(0), mk(1), mk(2), mk(3)], { today: "2026-12-14" });
  assert.equal(live(none).length, 4, "a null centre never blocks");
  // A posted slot's centre counts too.
  const posted = { slots: [{ date: "2026-12-13", status: "posted", draft: "dA", key: "old", format: "tape", case: "z", centre: "doc:x" }] };
  assert.equal(live(planSlots(posted, [mk(0, { centre: "doc:x" })], { today: "2026-12-14" })).length, 1, "only the posted slot");
});

test("a reel whose episode is listed as posted is not in the pool", () => {
  const dir = mkdtempSync(join(tmpdir(), "pool-"));
  for (const id of ["e-new", "e-posted", "e-flag"]) {
    mkdirSync(join(dir, id, "reel-real"), { recursive: true });
    writeFileSync(join(dir, id, "reel-real", "reel.mp4"), "x");
    writeOpening(join(dir, id, "reel-real"));
    const R = { status: "built", rules: 2, reel: "reel-real/reel.mp4", upload: "reel-real/reel-upload.mp4", cover: "reel-real/cover.jpg", coverInfo: { kind: "map", style: "bottom" }, audit: { at: new Date(Date.now() + 5000).toISOString(), clean: true }, ...(id === "e-flag" ? { postedTikTok: "2026-12-10" } : {}) };
    writeFileSync(join(dir, id, "episode.json"), JSON.stringify({ id, slug: id, title: id, caseSlug: `c-${id}`, publishDate: "2026-12-01", reelReal: R }));
  }
  const ids = (o) => buildPool(dir, { today: "2026-12-14", ...o }).pool.map((c) => c.draft).sort();
  assert.deepEqual(ids({}), ["e-new", "e-posted"], "the postedTikTok flag keeps e-flag out");
  assert.deepEqual(ids({ posted: ["e-posted"] }), ["e-new"]);
  rmSync(dir, { recursive: true, force: true });
});

test("task 17 item 7: a reel or clip that carries only posted.tiktok is posted: not in the pool and not excluded", () => {
  const dir = mkdtempSync(join(tmpdir(), "pool-"));
  for (const id of ["e-new", "e-old"]) {
    mkdirSync(join(dir, id, "reel-real"), { recursive: true });
    writeFileSync(join(dir, id, "reel-real", "reel.mp4"), "x");
    writeOpening(join(dir, id, "reel-real"));
    const R = { status: "built", rules: 2, reel: "reel-real/reel.mp4", upload: "reel-real/reel-upload.mp4", cover: "reel-real/cover.jpg", coverInfo: { kind: "map", style: "bottom" }, audit: { at: new Date(Date.now() + 5000).toISOString(), clean: true }, ...(id === "e-old" ? { posted: { tiktok: { account: "crimetimesnacks", at: "2026-12-13T20:00:00Z", aiLabel: true } } } : {}) };
    writeFileSync(join(dir, id, "episode.json"), JSON.stringify({ id, slug: id, title: id, caseSlug: `c-${id}`, publishDate: "2026-12-01", reelReal: R }));
  }
  const r = buildPool(dir, { today: "2026-12-14" });
  assert.deepEqual(r.pool.map((c) => c.draft), ["e-new"]);
  assert.deepEqual(r.excluded, []);
  rmSync(dir, { recursive: true, force: true });
});

test("the real views file lists the posted reels and every one is a draft", () => {
  const posted = readPosted();
  // Seeded with the eight reels on TikTok on 2026-12-13; it only grows (Laci, then whatever `mark` records).
  assert.ok(posted.length >= 8, `${posted.length} posted`);
  for (const id of posted) assert.ok(existsSync(join(import.meta.dirname, "studio", "drafts", id)) || !existsSync(join(import.meta.dirname, "studio", "drafts")), id);
});

test("views come first, then the formats a case has not had; the case's queued count only breaks ties", () => {
  const mk = (i, c, f) => ({ draft: `d${i}`, key: `${f}-${i}`, format: f, caseSlug: c, publishDate: "2026-11-01", coverKind: "map", coverStyle: `s${i}`, path: `p${i}`, centre: `m${i}` });
  // Case A has most views and three clips; case B has fewer views. Views order beats balance: A, B, A, B...
  const pool = [mk(1, "A", "tape"), mk(2, "A", "file"), mk(3, "A", "clock"), mk(4, "B", "tape"), mk(5, "B", "file")];
  const q = planSlots(emptyQ(), pool, { today: "2026-12-14", views: { A: 100, B: 50 } });
  assert.deepEqual(daysOf(q).slice(0, 4).map((s) => s.case), ["A", "B", "A", "B"]);
  // Equal views: the case with fewer queued clips goes first.
  const q2 = planSlots({ slots: [{ date: "2026-12-13", status: "posted", draft: "z", key: "z", format: "episode", case: "A" }] }, pool, { today: "2026-12-14", views: { A: 10, B: 10 } });
  assert.equal(daysOf(q2).find((s) => s.date === "2026-12-14").case, "B");
});

test("a clip posted long ago still blocks its centre", () => {
  const posted = { slots: [{ date: "2026-11-14", status: "posted", draft: "dA", key: "clock-x", format: "clock", case: "z", centre: "doc:x" }, { date: "2026-11-15", status: "skipped" }] };
  const file = { draft: "dA", key: "file-x", format: "file", caseSlug: "c1", publishDate: "2026-11-01", coverKind: "map", coverStyle: "s", path: "p", centre: "doc:x" };
  const q = planSlots(posted, [file], { today: "2026-12-14" });
  assert.equal(live(q).filter((s) => s.status === "queued").length, 0, "30 days on, the same document is still taken");
  assert.ok(q.slots.some((s) => s.status === "posted"), "the posted slot stays in the file");
  assert.ok(!q.slots.some((s) => s.date === "2026-11-15"), "old skipped days are trimmed");
});

test("a queue or views file that cannot be read is never written over or planned from", () => {
  const dir = mkdtempSync(join(tmpdir(), "bad-"));
  const f = join(dir, "clips-queue.json");
  writeFileSync(f, '{"slots": [{"date": ');
  assert.throws(() => writeQueue(f, (q) => q), /not valid JSON/);
  assert.equal(readFileSync(f, "utf8"), '{"slots": [{"date": ', "the file is byte for byte as it was");
  assert.deepEqual(readQueue(join(dir, "missing.json")), { slots: [] }, "a file that is not there is an empty queue");
  const v = join(dir, "clips-views.json");
  writeFileSync(v, "{ nope");
  assert.throws(() => readViews(v), /not valid JSON/);
  assert.throws(() => readPosted(v), /not valid JSON/);
  rmSync(dir, { recursive: true, force: true });
});

test("an update pushes the queue back one day", () => {
  const q = planSlots(emptyQ(), fixturePool(30), { today: "2026-12-14", views: {} });
  const before = daysOf(q).map((s) => s.key);
  const upd = { draft: "dU", key: "update-1", format: "update", caseSlug: "case-u", coverKind: "titlecard", coverStyle: "u", path: "dU/clips/update-1" };
  const r = insertUpdate(q, upd, "2026-12-14");
  const d = daysOf(r);
  assert.equal(d.find((s) => s.date === "2026-12-15").key, "update-1");
  assert.equal(d[0].key, before[0], "today is untouched");
  assert.deepEqual(d.slice(2).map((s) => s.key), before.slice(1), "everything after moves back one day");
  assert.equal(d.find((s) => s.date === "2026-12-16").at, "2026-12-17T00:00:00Z", "and each keeps 18:00 Chicago");
  assert.equal(q.slots.find((s) => s.date === "2026-12-15").key, before[1], "the input is not changed");
  // A skipped day absorbs the push.
  const r2 = insertUpdate({ slots: slotsFrom("2026-12-14", 4).map((s, i) => ({ ...s, status: i === 2 ? "skipped" : "queued", key: `k${i}`, format: ["tape", "clock", "tape", "footage"][i], case: `c${i}` })) }, upd, "2026-12-14");
  assert.deepEqual(daysOf(r2).map((s) => s.key), ["k0", "update-1", "k1", "k3"]);
});

test("an inserted update keeps the rotation at its seams", () => {
  const mk = (date, key, format, cs, extra = {}) => ({ date, at: `${date}T18:00`, status: "queued", draft: "d", key, format, case: cs, ...extra });
  const dates = (n) => slotsFrom("2026-12-14", n).map((s) => s.date);
  const upd = (cs) => ({ draft: "dU", key: `update-${cs}`, caseSlug: cs, path: `dU/clips/update-${cs}` });
  const keysOf = (q) => daysOf(q).map((s) => s.key);
  const w = dates(9);
  // 1: an update for A is queued tomorrow; a second, for B, does not land beside it.
  const q1 = { slots: [mk(w[0], "t0", "tape", "x0"), mk(w[1], "uA", "update", "A"), mk(w[2], "t2", "tape", "x2"), mk(w[3], "c3", "clock", "x3"), mk(w[4], "t4", "tape", "x4")] };
  const r1 = insertUpdate(q1, upd("B"), "2026-12-14");
  assert.deepEqual(keysOf(r1), ["t0", "uA", "t2", "update-B", "c3", "t4"], "first day whose neighbours are neither an update nor B; the rest shift by one");
  assert.equal(r1.notes, undefined, "no note when the rotation holds");
  // 2: tomorrow holds a clock of case A; an update for A may not land tomorrow or the day after.
  const q2 = { slots: [mk(w[0], "t0", "tape", "x0"), mk(w[1], "cA", "clock", "A"), mk(w[2], "t2", "tape", "x2"), mk(w[3], "t3", "tape", "x3")] };
  const r2 = insertUpdate(q2, upd("A"), "2026-12-14");
  assert.equal(r2.slots.find((s) => s.date === w[1]).key, "cA", "tomorrow keeps its clip");
  assert.equal(r2.slots.find((s) => s.date === w[2]).key, "t2", "the day after is still next to case A");
  assert.equal(r2.slots.find((s) => s.date === w[3]).key, "update-A", "it lands on the first day with no case A beside it");
  assert.equal(r2.slots.find((s) => s.date === w[4]).key, "t3");
  // 3: an empty queue lands tomorrow.
  const r3 = insertUpdate({ slots: [] }, upd("A"), "2026-12-14");
  assert.deepEqual(r3.slots.map((s) => s.date), [w[1]]);
  assert.equal(r3.notes, undefined);
  // 4: every candidate day has an update or case A beside it: tomorrow, with a note.
  const q4 = { slots: [mk(w[0], "x", "tape", "z"), ...[1, 2, 3, 4, 5, 6, 7].map((i) => mk(w[i], `u${i}`, i % 2 ? "update" : "clock", i % 2 ? "Q" : "A"))] };
  const r4 = insertUpdate(q4, upd("A"), "2026-12-14");
  assert.equal(r4.slots.find((s) => s.date === w[1]).key, "update-A", "tomorrow");
  assert.equal(r4.notes.length, 1);
  assert.match(r4.notes[0], /^update dU\/update-A on 2026-12-15 sits beside .+; no day in the next six kept the rotation$/);
  // 5: pinned days are never moved.
  const q5 = { slots: [mk(w[0], "t0", "tape", "x0"), mk(w[1], "p1", "tape", "x1", { status: "posted" }), mk(w[2], "t2", "tape", "x2"), mk(w[3], "s3", "footage", "x3", { series: true }), mk(w[4], "t4", "clock", "x4")] };
  const r5 = insertUpdate(q5, upd("B"), "2026-12-14");
  assert.equal(r5.slots.find((s) => s.date === w[1]).key, "p1");
  assert.equal(r5.slots.find((s) => s.date === w[3]).key, "s3");
  assert.equal(r5.slots.find((s) => s.date === w[2]).key, "update-B");
  assert.equal(r5.slots.find((s) => s.date === w[4]).key, "t2", "the push skips the series day");
  // 6: a skipped tomorrow absorbs the push, so the day after it keeps its own slot as the neighbour.
  const q6 = { slots: [mk(w[0], "t0", "tape", "x0"), { date: w[1], at: `${w[1]}T18:00`, status: "skipped", reason: "none" }, mk(w[2], "uA", "update", "A"), mk(w[3], "t3", "tape", "x3")] };
  const r6 = insertUpdate(q6, upd("B"), "2026-12-14");
  assert.notEqual(r6.slots.find((s) => s.date === w[1]).key, "update-B", "not tomorrow: an update sits on the day after");
  assert.equal(r6.slots.find((s) => s.date === w[4]).key, "update-B");
  const q6b = { slots: [mk(w[0], "t0", "tape", "x0"), mk(w[2], "cB", "clock", "B"), mk(w[3], "t3", "tape", "x3")] };
  assert.notEqual(insertUpdate(q6b, upd("B"), "2026-12-14").slots.find((s) => s.date === w[1])?.key, "update-B", "an empty tomorrow with a clip of the same case after it is refused too");
  // 7: offsets 1-6 all unacceptable: the fallback day, never offset 7.
  const q7 = { slots: [mk(w[0], "x", "tape", "z"), ...[1, 2, 3, 4, 5, 6, 7].map((i) => mk(w[i], `u${i}`, "update", `Q${i}`))] };
  const r7 = insertUpdate(q7, upd("A"), "2026-12-14");
  assert.equal(r7.slots.find((s) => s.date === w[1]).key, "update-A");
  assert.ok(r7.slots.every((s) => s.date <= w[8]) && !r7.slots.some((s) => s.key === "update-A" && s.date === w[7]));
  assert.equal(r7.notes.length, 1);
});

test("an inserted update is refused where the shift makes two slots neighbours that break the rotation", () => {
  const mk = (date, key, format, cs, extra = {}) => ({ date, at: `${date}T18:00`, status: "queued", draft: "d", key, format, case: cs, ...extra });
  const w = slotsFrom("2026-12-14", 9).map((s) => s.date);
  const upd = (cs) => ({ draft: "dU", key: `update-${cs}`, caseSlug: cs, path: `dU/clips/update-${cs}` });
  // (a) tomorrow is clean for the update itself, but the push would move the clock of X onto the skipped day, beside another clock.
  const qa = { slots: [mk(w[0], "t0", "tape", "x0"), mk(w[1], "cX", "clock", "X"), { date: w[2], at: `${w[2]}T18:00`, status: "skipped", reason: "none" }, mk(w[3], "cY", "clock", "Y"), mk(w[4], "t4", "tape", "x4")] };
  const ra = insertUpdate(qa, upd("B"), "2026-12-14");
  assert.equal(ra.slots.find((s) => s.date === w[1]).key, "cX", "tomorrow keeps its clip");
  assert.equal(ra.slots.find((s) => s.date === w[2]).key, "update-B", "the update takes the skipped day, so nothing moves");
  assert.equal(ra.slots.find((s) => s.date === w[3]).key, "cY");
  assert.equal(ra.notes, undefined);
  // the same with the neighbour of the same case rather than the same format
  const qa2 = { slots: [mk(w[0], "t0", "tape", "x0"), mk(w[1], "cX", "clock", "X"), { date: w[2], at: `${w[2]}T18:00`, status: "skipped", reason: "none" }, mk(w[3], "fY", "footage", "X"), mk(w[4], "t4", "tape", "x4")] };
  assert.equal(insertUpdate(qa2, upd("B"), "2026-12-14").slots.find((s) => s.date === w[2]).key, "update-B", "two clips of one case are not made neighbours either");
  // (b) the clock of tomorrow would jump the posted day and land beside a posted clock.
  const qb = { slots: [mk(w[0], "t0", "tape", "x0"), mk(w[1], "q1", "clock", "x1"), mk(w[2], "p2", "clock", "xp", { status: "posted" }), mk(w[3], "t3", "tape", "x3"), mk(w[4], "t4", "footage", "x4")] };
  const rb = insertUpdate(qb, upd("B"), "2026-12-14");
  assert.equal(rb.slots.find((s) => s.date === w[1]).key, "q1", "tomorrow keeps its clip");
  assert.equal(rb.slots.find((s) => s.date === w[2]).key, "p2", "the posted day stays");
  assert.equal(rb.slots.find((s) => s.date === w[3]).key, "update-B");
  assert.equal(rb.slots.find((s) => s.date === w[4]).key, "t3");
  assert.equal(rb.notes, undefined);
});

// ---- the weekly build and the Monday message (Task 15) -----------------------------------------------
import { buildWeek, mondayMessage, inputsChanged, runClipsStep } from "./clips-week.mjs";
import { utimesSync } from "node:fs";

// A fake world: three episodes, each able to build tape and clock clips; a built clip joins the pool.
function weekWorld({ busyAfter = Infinity, failKey = null, holdKey = null } = {}) {
  const calls = [], said = [], sent = [];
  const pool = [];
  const dir = mkdtempSync(join(tmpdir(), "week-"));
  const episodes = ["dA", "dB", "dC"].map((id, i) => ({ id, caseSlug: `case-${id}`, publishDate: `2026-11-0${i + 1}` }));
  const deps = {
    today: "2026-12-14", say: (m) => said.push(m), notify: async (t) => sent.push(t), queueFile: join(dir, "clips-queue.json"),
    hunt: async () => ({ skipped: "footage-hunt.mjs is not built yet" }),
    readPool: () => ({ pool: pool.slice(), episodes }), readStale: () => new Map(), views: { "case-dC": 30, "case-dB": 20, "case-dA": 10 },
    listVariants: async () => [{ format: "tape", key: "tape-1" }, { format: "clock", key: "clock-1" }],
    recorded: () => new Map(),
    busyWith: () => (calls.length >= busyAfter ? "render.lock held by pid 4242" : ""),
    makeClip: async (format, id, o) => {
      calls.push(`${format}:${id}`);
      if (format === failKey) throw new Error("boom");
      if (format === holdKey) return { ok: true, id, key: `${format}-1`, held: true, reason: "no footage" };
      pool.push({ draft: id, key: `${format}-1`, format, caseSlug: `case-${id}`, publishDate: "2026-11-01", coverKind: "map", coverStyle: `s${calls.length}`, centre: `c${calls.length}`, path: `${id}/clips/${format}-1` });
      return { ok: true, id, key: `${format}-1`, built: true, clean: true, ready: true };
    },
  };
  return { deps, calls, said, sent, dir, pool };
}

test("buildWeek stops building when a render starts", async () => {
  const w = weekWorld({ busyAfter: 1 });
  const r = await buildWeek(w.deps);
  assert.equal(w.calls.length, 1, "one build, then the render that started is left alone");
  assert.equal(r.built.length, 1);
  assert.ok(r.skipped.length >= 1 && r.skipped.every((s) => /render.lock held by pid 4242/.test(s.reason)), "the rest are deferred with the reason");
  assert.ok(w.sent[0].includes("render.lock held by pid 4242"), "and the message says so");
  rmSync(w.dir, { recursive: true, force: true });
});

test("buildWeek builds the newest episode first, then the back catalog by views, and writes the queue", async () => {
  const w = weekWorld();
  const r = await buildWeek({ ...w.deps, newEpisode: "dA" });
  assert.deepEqual(w.calls.slice(0, 2), ["tape:dA", "clock:dA"], "this week's episode first");
  assert.deepEqual(w.calls.slice(2, 4), ["tape:dC", "clock:dC"], "then the case with the most views");
  assert.ok(r.queue.slots.length > 0 && existsSync(w.deps.queueFile), "the queue is written");
  assert.equal(JSON.parse(readFileSync(w.deps.queueFile, "utf8")).slots.length, r.queue.slots.length);
  assert.equal(w.sent.length, 1, "one clips message");
  rmSync(w.dir, { recursive: true, force: true });
});

test("buildWeek without a published episode builds only the back catalog, and a held or failed clip is listed with its reason", async () => {
  const w = weekWorld({ holdKey: "tape", failKey: "clock" });
  const r = await buildWeek(w.deps);
  assert.ok(r.held.some((h) => h.reason === "no footage"), "a hold is recorded with its reason");
  assert.ok(r.held.some((h) => /boom/.test(h.reason)), "a throw is held with its message, not fatal");
  assert.match(w.sent[0], /no footage/);
  assert.match(w.sent[0], /boom/);
  rmSync(w.dir, { recursive: true, force: true });
});

test("buildWeek never builds the new episode's series unless the episode published", async () => {
  for (const newEpisode of [null, "dA"]) {
    const w = weekWorld();
    w.deps.listVariants = async () => [{ format: "series", key: "series-1" }, { format: "tape", key: "tape-1" }];
    await buildWeek({ ...w.deps, newEpisode });
    assert.equal(w.calls.includes("series:dA"), newEpisode === "dA", `newEpisode=${newEpisode}`);
    assert.ok(!w.calls.some((c) => c === "series:dB" || c === "series:dC"), "back catalog never builds a series");
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test("buildWeek --dry hunts, builds, writes and sends nothing", async () => {
  const w = weekWorld();
  let hunted = false;
  const r = await buildWeek({ ...w.deps, dry: true, newEpisode: "dA", hunt: async () => { hunted = true; } });
  assert.equal(w.calls.length, 0);
  assert.equal(hunted, false);
  assert.equal(existsSync(w.deps.queueFile), false);
  assert.equal(w.sent.length, 0);
  assert.ok(w.said.some((l) => /2026-12-14/.test(l)), "the plan is printed");
  assert.ok(Array.isArray(r.queue.slots));
  rmSync(w.dir, { recursive: true, force: true });
});

test("buildWeek says once that the hunt was skipped when footage-hunt.mjs is missing", async () => {
  const w = weekWorld();
  delete w.deps.hunt;
  await buildWeek({ ...w.deps, newEpisode: "dA", huntScript: join(w.dir, "no-such-hunt.mjs") });
  assert.equal(w.said.filter((l) => /footage hunt skipped/i.test(l)).length, 1);
  rmSync(w.dir, { recursive: true, force: true });
});

test("the Monday message lists seven slots and warns when fewer than 10 days are queued", () => {
  const slots = slotsFrom("2026-12-14", 14).map((s, i) => (i < 3 ? { ...s, status: "queued", format: "clock", case: "case-x" } : { ...s, status: "skipped", reason: "no clip" }));
  const text = mondayMessage({ today: "2026-12-14", queue: { slots }, built: [], held: [{ format: "tape", id: "dB", reason: "no footage" }], skipped: [] });
  assert.equal((text.match(/^- 2026-/gm) || []).length, 7);
  assert.match(text, /2026-12-14 clock case-x/);
  assert.match(text, /2026-12-17 nothing queued/);
  assert.match(text, /tape dB: no footage/);
  assert.match(text, /Only 3 of the next 14 days/);
  const full = mondayMessage({ today: "2026-12-14", queue: { slots: slots.map((s) => ({ ...s, status: "queued", format: "tape", case: "c" })) }, built: [], held: [], skipped: [] });
  assert.doesNotMatch(full, /Only \d+ of the next/);
});

test("a held clip is rebuilt when its voice track is newer than the hold, and left alone when nothing is", async () => {
  const w = weekWorld();
  const drafts = join(w.dir, "drafts");
  for (const id of ["dA", "dB", "dC"]) mkdirSync(join(drafts, id), { recursive: true });
  const hold = { key: "tape-1", status: "held", held: "no footage", at: "2026-12-10T12:00:00Z" };
  const stamp = (f, iso) => { writeFileSync(f, "x"); const t = new Date(iso); utimesSync(f, t, t); };
  stamp(join(drafts, "dA", "voice.wav"), "2026-12-11T12:00:00Z");   // newer than the hold
  stamp(join(drafts, "dB", "voice.wav"), "2026-12-09T12:00:00Z");   // older
  w.deps.listVariants = async () => [{ format: "tape", key: "tape-1" }];
  w.deps.recorded = () => new Map([["tape-1", hold]]);
  await buildWeek({ ...w.deps, draftsDir: drafts });
  assert.deepEqual(w.calls.sort(), ["tape:dA"], "only the draft whose voice.wav changed is retried");
  rmSync(w.dir, { recursive: true, force: true });
});

test("inputsChanged: material, research and a rewritten script count; a clip record's own write does not", () => {
  const dir = mkdtempSync(join(tmpdir(), "inp-"));
  mkdirSync(join(dir, "reel-real"));
  const hold = { at: "2026-12-10T12:00:00Z" };
  const stamp = (f, iso) => { writeFileSync(join(dir, f), "x"); const t = new Date(iso); utimesSync(join(dir, f), t, t); };
  stamp("episode.json", "2026-12-10T12:00:03Z"); // the hold's own record write
  assert.equal(inputsChanged(dir, hold, [hold]), "", "nothing newer");
  stamp("reel-real/material-add.json", "2026-12-11T00:00:00Z");
  assert.equal(inputsChanged(dir, hold, [hold]), "reel-real/material-add.json");
  rmSync(join(dir, "reel-real/material-add.json"));
  stamp("episode.json", "2026-12-12T00:00:00Z");
  assert.match(inputsChanged(dir, hold, [hold]), /script/);
  assert.equal(inputsChanged(dir, hold, [hold, { at: "2026-12-12T00:00:01Z" }]), "", "a later clip record explains the newer episode.json");
  rmSync(dir, { recursive: true, force: true });
});

test("the clip step never throws, and a held Monday runs it before exit 3", async () => {
  const sent = [];
  assert.equal(await runClipsStep({ today: "2026-12-14", queueFile: "/nonexistent-dir/q.json", readPool: () => { throw new Error("pool unreadable"); }, say: () => {}, notify: async (t) => sent.push(t) }), false);
  assert.match(sent[0], /pool unreadable/);
  const src = readFileSync(new URL("./episode-weekly.mjs", import.meta.url), "utf8");
  assert.match(src, /if \(e\.held\) \{[\s\S]{0,120}await clipsStep\(null\);\s*process\.exit\(3\)/, "the held path runs the clip step, with no new episode, then exits 3");
  assert.doesNotMatch(src, /const msg = `CrimeTimeSnacks: the weekly episode job failed[\s\S]{0,200}clipsStep/, "a crash does not");
});

import { clipsStep } from "./clips-step.mjs";
test("the clip step resolves, reports and sends one line when its module cannot load, and never throws", async () => {
  const sent = [], said = [];
  const bad = () => Promise.reject(new SyntaxError("Unexpected token"));
  assert.equal(await clipsStep(null, { importer: bad, notify: async (t) => sent.push(t), say: (m) => said.push(m) }), false);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /could not load.*Unexpected token/);
  assert.match(said[0], /could not load/);
  assert.equal(await clipsStep(null, { importer: bad, notify: async () => { throw new Error("relay down"); }, say: () => {} }), false, "a failing notify cannot throw either");
  assert.equal(await clipsStep(null, { dry: true, importer: bad, notify: async (t) => sent.push(t), say: () => {} }), false);
  assert.equal(sent.length, 1, "dry sends nothing");
  assert.equal(await clipsStep(null, { importer: async () => ({ runClipsStep: async () => { throw new Error("x"); } }), say: () => {} }), false, "a throwing step is caught too");
  assert.equal(await clipsStep("e1", { importer: async () => ({ runClipsStep: async (o) => o.newEpisode === "e1" }), say: () => {} }), true);
});

test("episode-weekly.mjs --dry alone exits 2 before anything runs or is sent", () => {
  const r = spawnSync(process.execPath, [new URL("./episode-weekly.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "--dry"], { encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--dry is only for --clips-only/);
  assert.doesNotMatch(r.stdout + r.stderr, /relay|Telegram|waiting|===/i, "nothing was started or sent");
});

// ---- clips-post.mjs: the daily posting helpers --------------------------------------------------------

import { readFileSync as readFileSyncP } from "node:fs";
import { todaysItems, markSlot, writeViewsFrom, chicagoToday } from "./clips-post.mjs";

// One draft with a built clip (audited clean after it was built) and one with a clip that never was audited.
function postFixture() {
  const root = mkdtempSync(join(tmpdir(), "post-"));
  const drafts = join(root, "drafts");
  const mk = (id, key, { audited = true, clone, reel = false } = {}) => {
    const rel = reel ? "reel-real" : `clips/${key}`;
    const dir = join(drafts, id, rel);
    mkdirSync(dir, { recursive: true });
    const F = reel ? ["reel.mp4", "reel-upload.mp4"] : ["clip.mp4", "clip-upload.mp4"];
    writeFileSync(join(dir, F[0]), "x"); writeFileSync(join(dir, F[1]), "x"); writeFileSync(join(dir, "cover.jpg"), "x");
    writeFileSync(join(dir, "caption.txt"), `caption of ${id}/${key}\n`);
    writeOpening(dir);
    const rec = { status: "built", builtAt: "2026-12-01T00:00:00Z", cover: `${rel}/cover.jpg`, ...(audited ? { audit: { at: new Date(Date.now() + 5000).toISOString(), clean: true } } : {}) };
    const ep = { id, slug: id, title: id, caseSlug: `c-${id}`, publishDate: "2026-12-01" };
    if (reel) ep.reelReal = { ...rec, rules: 2, reel: `${rel}/reel.mp4`, upload: `${rel}/reel-upload.mp4` };
    else ep.clips = [{ ...rec, key, format: "tape", dir: rel, ...(clone === undefined ? {} : { clone }) }];
    writeFileSync(join(drafts, id, "episode.json"), JSON.stringify(ep));
  };
  mk("e-ok", "tape", { clone: true });
  mk("e-oncam", "oncamera", { clone: false });
  mk("e-bad", "tape", { audited: false });
  mk("e-reel", "reel", { reel: true });
  const slot = (date, draft, key, extra = {}) => ({ date, at: `${date}T00:00:00Z`, status: "queued", draft, key, path: `${draft}/clips/${key}`, format: key === "reel" ? "episode" : "tape", case: `c-${draft}`, ...extra });
  return { root, drafts, slot, queueFile: join(root, "queue.json"), viewsFile: join(root, "views.json") };
}

test("today returns the ready clip with its files, caption and AI label", () => {
  const f = postFixture();
  const q = { slots: [f.slot("2026-12-14", "e-ok", "tape")] };
  const r = todaysItems(q, { today: "2026-12-14", draftsDir: f.drafts });
  assert.equal(r.length, 1);
  assert.equal(r[0].ready, true);
  assert.equal(r[0].episodeId, "e-ok");
  assert.equal(r[0].key, "tape");
  assert.match(r[0].upload, /clip-upload\.mp4$/);
  assert.match(r[0].cover, /cover\.jpg$/);
  assert.equal(r[0].caption, `caption of e-ok/tape\n\nRef: ${clipRef("e-ok", "tape")}\n`, "the caption, with the clip's reference added (R82 ledger 229)");
  assert.equal(r[0].aiLabel, true);
  assert.deepEqual(r[0].platforms, ["tiktok", "instagram"]);
  rmSync(f.root, { recursive: true, force: true });
});

test("today: a clip that fails clipReady is ready false with the reason, and the on-camera clip has no AI label", () => {
  const f = postFixture();
  const bad = todaysItems({ slots: [f.slot("2026-12-14", "e-bad", "tape")] }, { today: "2026-12-14", draftsDir: f.drafts });
  assert.equal(bad[0].ready, false);
  assert.match(bad[0].reason, /has not been audited/);
  assert.equal(bad[0].upload, null);
  const cam = todaysItems({ slots: [f.slot("2026-12-14", "e-oncam", "oncamera")] }, { today: "2026-12-14", draftsDir: f.drafts });
  assert.equal(cam[0].ready, true);
  assert.equal(cam[0].aiLabel, false);
  const gone = todaysItems({ slots: [f.slot("2026-12-14", "e-nope", "tape")] }, { today: "2026-12-14", draftsDir: f.drafts });
  assert.equal(gone[0].ready, false);
  assert.match(gone[0].reason, /no draft/);
  const held = todaysItems({ slots: [f.slot("2026-12-14", "e-ok", "tape", { status: "held", held: "its case moved on" })] }, { today: "2026-12-14", draftsDir: f.drafts });
  assert.equal(held[0].ready, false);
  assert.match(held[0].reason, /its case moved on/);
  const skipped = todaysItems({ slots: [{ date: "2026-12-14", status: "skipped", reason: "none" }] }, { today: "2026-12-14", draftsDir: f.drafts });
  assert.deepEqual(skipped, []);
  rmSync(f.root, { recursive: true, force: true });
});

test("today: the weekly reel is read through reelReady", () => {
  const f = postFixture();
  const r = todaysItems({ slots: [f.slot("2026-12-14", "e-reel", "reel")] }, { today: "2026-12-14", draftsDir: f.drafts });
  assert.equal(r[0].ready, true);
  assert.match(r[0].upload, /reel-upload\.mp4$/);
  assert.equal(r[0].caption, `caption of e-reel/reel\n\nRef: ${clipRef("e-reel", "reel")}\n`, "the caption, with the clip's reference added (R82 ledger 229)");
  assert.equal(r[0].aiLabel, true);
  rmSync(f.root, { recursive: true, force: true });
});

test("today: a missed Instagram slot from yesterday comes back before today's, for Instagram only", () => {
  const f = postFixture();
  const q = { slots: [
    f.slot("2026-12-13", "e-ok", "tape", { status: "posted", tiktok: "https://www.tiktok.com/@crimetimesnacks/video/1", instagram: "failed:upload timed out" }),
    f.slot("2026-12-14", "e-oncam", "oncamera"),
  ] };
  const r = todaysItems(q, { today: "2026-12-14", draftsDir: f.drafts });
  assert.deepEqual(r.map((x) => x.date), ["2026-12-13", "2026-12-14"]);
  assert.deepEqual(r[0].platforms, ["instagram"]);
  assert.deepEqual(r[1].platforms, ["tiktok", "instagram"]);
  // Posted on both, an old slot with no record, and a slot more than a week old are not offered.
  const q2 = { slots: [
    f.slot("2026-12-13", "e-ok", "tape", { status: "posted", tiktok: "https://t/1", instagram: "https://i/1" }),
    f.slot("2026-12-12", "e-ok", "tape"),
    f.slot("2026-12-01", "e-ok", "tape", { status: "posted", tiktok: "https://t/1", instagram: "failed:x" }),
  ] };
  assert.deepEqual(todaysItems(q2, { today: "2026-12-14", draftsDir: f.drafts }), []);
  rmSync(f.root, { recursive: true, force: true });
});

test("mark records the urls and failures on the slot, and only the platforms named", () => {
  const f = postFixture();
  writeFileSync(f.queueFile, JSON.stringify({ slots: [f.slot("2026-12-14", "e-ok", "tape"), f.slot("2026-12-15", "e-oncam", "oncamera")] }));
  markSlot("2026-12-14", { tiktok: "https://tiktok/1", instagram: "failed:window minimized" }, { queueFile: f.queueFile, viewsFile: f.viewsFile });
  let s = readQueue(f.queueFile).slots;
  assert.equal(s[0].status, "posted");
  assert.equal(s[0].tiktok, "https://tiktok/1");
  assert.equal(s[0].instagram, "failed:window minimized");
  assert.equal(s[1].status, "queued", "the other day is untouched");
  // The retry marks Instagram alone; TikTok's url stays.
  markSlot("2026-12-14", { instagram: "https://insta/1" }, { queueFile: f.queueFile, viewsFile: f.viewsFile });
  s = readQueue(f.queueFile).slots;
  assert.equal(s[0].tiktok, "https://tiktok/1");
  assert.equal(s[0].instagram, "https://insta/1");
  // Both failed: nothing posted, the slot stays queued with the reasons.
  markSlot("2026-12-15", { tiktok: "failed:wrong handle", instagram: "failed:wrong profile" }, { queueFile: f.queueFile, viewsFile: f.viewsFile });
  assert.equal(readQueue(f.queueFile).slots[1].status, "queued");
  assert.throws(() => markSlot("2026-12-20", { tiktok: "https://x/1" }, { queueFile: f.queueFile, viewsFile: f.viewsFile }), /no slot for 2026-12-20/);
  assert.throws(() => markSlot("2026-12-14", { tiktok: "posted ok" }, { queueFile: f.queueFile, viewsFile: f.viewsFile }), /url or failed:/);
  assert.throws(() => markSlot("2026-12-14", {}, { queueFile: f.queueFile, viewsFile: f.viewsFile }), /nothing to record/);
  assert.equal(existsSync(f.viewsFile), false, "a clip that is not a reel writes no views file");
  rmSync(f.root, { recursive: true, force: true });
});

test("mark adds a posted episode reel's id to clips-views.json posted, once, and keeps the rest of the file", () => {
  const f = postFixture();
  writeFileSync(f.queueFile, JSON.stringify({ slots: [f.slot("2026-12-14", "e-reel", "reel")] }));
  writeFileSync(f.viewsFile, JSON.stringify({ _README: "keep", asOf: "2026-12-13", views: { a: 1 }, posted: ["old"] }));
  markSlot("2026-12-14", { tiktok: "failed:x", instagram: "https://insta/1" }, { queueFile: f.queueFile, viewsFile: f.viewsFile });
  assert.deepEqual(JSON.parse(readFileSyncP(f.viewsFile, "utf8")).posted, ["old"], "Instagram alone does not list it");
  markSlot("2026-12-14", { tiktok: "https://tiktok/9" }, { queueFile: f.queueFile, viewsFile: f.viewsFile });
  markSlot("2026-12-14", { tiktok: "https://tiktok/9" }, { queueFile: f.queueFile, viewsFile: f.viewsFile });
  const v = JSON.parse(readFileSyncP(f.viewsFile, "utf8"));
  assert.deepEqual(v.posted, ["old", "e-reel"]);
  assert.equal(v._README, "keep");
  assert.deepEqual(v.views, { a: 1 });
  rmSync(f.root, { recursive: true, force: true });
});

test("mark leaves a corrupt views file untouched and throws", () => {
  const f = postFixture();
  writeFileSync(f.queueFile, JSON.stringify({ slots: [f.slot("2026-12-14", "e-reel", "reel")] }));
  writeFileSync(f.viewsFile, "{ not json");
  assert.throws(() => markSlot("2026-12-14", { tiktok: "https://tiktok/9" }, { queueFile: f.queueFile, viewsFile: f.viewsFile }), /not valid JSON/);
  assert.equal(readFileSyncP(f.viewsFile, "utf8"), "{ not json");
  rmSync(f.root, { recursive: true, force: true });
});

test("views rewrites views, adds the scraped posted ids, keeps the rest, and refuses a bad file or shape", () => {
  const f = postFixture();
  writeFileSync(f.viewsFile, JSON.stringify({ _README: "keep", asOf: "2026-12-13", views: { a: 1 }, posted: ["old"], reels: { r: 1 } }));
  writeViewsFrom({ views: { a: 5, b: 7 }, posted: ["e1", "e2"] }, { viewsFile: f.viewsFile, today: "2026-12-21" });
  const v = JSON.parse(readFileSyncP(f.viewsFile, "utf8"));
  assert.deepEqual(v.views, { a: 5, b: 7 });
  assert.deepEqual(v.posted, ["old", "e1", "e2"], "posted only grows (R82 I1)");
  assert.equal(v.asOf, "2026-12-21");
  assert.equal(v._README, "keep");
  assert.deepEqual(v.reels, { r: 1 });
  assert.equal(existsSync(`${f.viewsFile}.${process.pid}.tmp`), false, "the temp file was renamed away");
  assert.throws(() => writeViewsFrom({ views: { a: "many" } }, { viewsFile: f.viewsFile, today: "2026-12-21" }), /views/);
  assert.throws(() => writeViewsFrom({ views: {}, posted: "e1" }, { viewsFile: f.viewsFile, today: "2026-12-21" }), /posted/);
  assert.deepEqual(JSON.parse(readFileSyncP(f.viewsFile, "utf8")).views, { a: 5, b: 7 }, "a refused write changes nothing");
  writeViewsFrom({ views: { c: 1 } }, { viewsFile: f.viewsFile, today: "2026-12-22" });
  assert.deepEqual(JSON.parse(readFileSyncP(f.viewsFile, "utf8")).posted, ["old", "e1", "e2"], "a scrape with no posted list leaves posted alone");
  writeFileSync(f.viewsFile, "{ not json");
  assert.throws(() => writeViewsFrom({ views: {} }, { viewsFile: f.viewsFile, today: "2026-12-21" }), /not valid JSON/);
  assert.equal(readFileSyncP(f.viewsFile, "utf8"), "{ not json");
  rmSync(f.viewsFile);
  writeViewsFrom({ views: { z: 2 } }, { viewsFile: f.viewsFile, today: "2026-12-21" });
  assert.deepEqual(JSON.parse(readFileSyncP(f.viewsFile, "utf8")).views, { z: 2 }, "a missing file is created");
  rmSync(f.root, { recursive: true, force: true });
});

test("chicagoToday gives the Central date, not the UTC one", () => {
  assert.equal(chicagoToday(new Date("2026-12-15T03:00:00Z")), "2026-12-14");
  assert.equal(chicagoToday(new Date("2026-12-14T23:30:00Z")), "2026-12-14");
});

test("clips-post.mjs today exits 2 when nothing is ready, and its prompt file holds the standing rules", () => {
  const f = postFixture();
  writeFileSync(f.queueFile, JSON.stringify({ slots: [f.slot("2026-12-14", "e-bad", "tape")] }));
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "clips-post.mjs"), "today", "--json", "--today", "2026-12-14", "--queue", f.queueFile, "--drafts", f.drafts], { encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout).slots[0].ready, false);
  const prompt = readFileSyncP(join(import.meta.dirname, "cron", "clips-post-task.md"), "utf8");
  for (const must of [/`format` is `moment`/, /do not run `episode-clip\.mjs --updates`/, /clips-post\.mjs today/, /crimetimesnacks/, /passport\/web\/account\/info/, /AI-generated content/, /instagram-profiles/, /never switch/i, /switch back/i, /37423818383/, /Video published/, /post list/i, /clips-post\.mjs mark/, /clips-post\.mjs views/, /Monday/, /never post .*not mark/i, /no emojis/i, /minimized|visible/i]) assert.match(prompt, must);
  assert.doesNotMatch(prompt, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
  rmSync(f.root, { recursive: true, force: true });
});

/* ---------------------------------------------------- official channels and the footage hunt */
import { OFFICIAL_CHANNELS, NOT_REACHED, REFUSED_CHANNELS, officialChannel } from "./reel-real/channels.mjs";
import { keepPick, parsePicks, channelsFor, titleNamesCase } from "./footage-hunt.mjs";
import { clipFields } from "./footage.mjs";
import { officialSource, republicationRestriction } from "./reel-real/allowlist.mjs";

test("officialChannel refuses a channel nobody recorded", () => {
  const r = officialChannel("https://www.youtube.com/channel/UCnobodyrecordedthis");
  assert.equal(r.ok, false);
  assert.match(r.reason, /not recorded/);
  assert.equal(officialChannel("").ok, false);
  assert.equal(officialChannel("not a url").ok, false);
  const table = { "https://www.youtube.com/channel/UCabc": { office: "Example DA", linkedFrom: "https://example.gov/media", checked: "2026-12-14" } };
  assert.deepEqual(officialChannel("https://youtube.com/channel/UCabc/", table), { ok: true, office: "Example DA" });
  assert.equal(officialChannel("https://www.youtube.com/channel/UCABC", table).ok, false, "a channel id is case sensitive");
  assert.equal(officialChannel("https://www.youtube.com/@Handle/videos", { "https://www.youtube.com/@handle": table["https://www.youtube.com/channel/UCabc"] }).ok, true, "a handle is not case sensitive and /videos is the same channel");
});

test("every recorded channel is linked from an official page, dated, and not restricted", () => {
  for (const [url, e] of Object.entries(OFFICIAL_CHANNELS)) {
    assert.ok(e.office && e.linkedFrom && /^\d{4}-\d{2}-\d{2}$/.test(e.checked), url);
    assert.equal(officialSource(e.linkedFrom).ok, true, `${url} is linked from ${e.linkedFrom}, which is not an official host`);
    assert.equal(officialChannel(url).ok, true, url);
  }
  for (const r of REFUSED_CHANNELS) assert.ok(r.channel && r.sentence && r.page, "a refusal carries its sentence");
  for (const n of NOT_REACHED) assert.ok(n.site && n.why && n.checked);
  assert.equal(republicationRestriction("Videos are posted for the public."), null);
});

test("the hunt drops distress, child and uncharged picks", () => {
  const ok = { in: 10, out: 24, kind: "bodycam", why: "the officer reaches the door", distress: false, child: false, uncharged: false };
  assert.equal(keepPick(ok), true);
  for (const f of ["distress", "child", "uncharged"]) {
    const { [f]: _gone, ...lacks } = ok;
    assert.equal(keepPick(lacks), false, `a pick with no ${f} flag is dropped`);
    assert.equal(keepPick({ ...ok, [f]: null }), false);
  }
  assert.equal(keepPick({ ...ok, distress: true }), false);
  assert.equal(keepPick({ ...ok, child: true }), false);
  assert.equal(keepPick({ ...ok, uncharged: true }), false);
  assert.equal(keepPick({ ...ok, out: 12 }), false, "under 4 s");
  assert.equal(keepPick({ ...ok, out: 51 }), false, "over 40 s");
  assert.equal(keepPick({ ...ok, kind: "tiktok" }), false, "an unknown kind");
  assert.equal(keepPick({ ...ok, in: 30, out: 20 }), false);
  assert.equal(keepPick(null), false);
});

test("parsePicks reads the model's JSON and keeps the sensitive flags so they can be dropped", () => {
  const picks = parsePicks('Here you go:\n```json\n{"picks":[{"in":"12.5","out":30,"kind":"interview","why":"says where he was","child":true},{"in":1,"out":9,"kind":"court","why":"x"}]}\n```');
  assert.equal(picks.length, 2);
  assert.equal(picks[0].in, 12.5);
  assert.equal(picks[0].child, true);
  assert.equal(picks[1].distress, null, "a flag the model left out stays unanswered");
  assert.equal(parsePicks('{"picks":[{"in":1,"out":9,"kind":"court","distress":"no","child":false,"uncharged":"yes"}]}')[0].uncharged, true);
  assert.deepEqual(parsePicks("no json here"), []);
  assert.deepEqual(parsePicks('{"picks":"nope"}'), []);
});

test("a new clip defaults to faces blur, and keep is only ever set on purpose", () => {
  assert.deepEqual(clipFields({}), { kind: "recording", faces: "blur", distress: null, child: null, uncharged: null }, "a flag nobody set is null, never false");
  assert.equal(clipFields({ kind: "bodycam" }).faces, "blur");
  assert.equal(clipFields({ kind: "bodycam", faces: "keep" }).faces, "keep");
  assert.equal(clipFields({ faces: "anything else" }).faces, "blur");
  assert.throws(() => clipFields({ kind: "tiktok" }), /kind/);
  assert.equal(clipFields({ distress: true, child: "true" }).child, true);
});

test("channelsFor picks only the accepted channels of agencies the research names", () => {
  const table = {
    "https://www.youtube.com/@a": { office: "Alpha County Sheriff", linkedFrom: "https://alpha.gov", checked: "2026-12-14", match: ["alpha county sheriff"] },
    "https://www.youtube.com/@b": { office: "Beta County District Attorney", linkedFrom: "https://beta.gov", checked: "2026-12-14" },
    "https://www.youtube.com/@c": { office: "Gamma Police", linkedFrom: "https://gamma.gov", checked: "2026-12-14" },
  };
  const research = "The Alpha County Sheriff's Office searched. The beta county district attorney charged him.";
  assert.deepEqual(channelsFor(research, table).map((c) => c.url), ["https://www.youtube.com/@a", "https://www.youtube.com/@b"]);
  assert.deepEqual(channelsFor("", table), []);
});

test("titleNamesCase wants the case's own words in the upload title", () => {
  assert.equal(titleNamesCase("Delphi Murders: ISP press conference", ["delphi"]), true);
  assert.equal(titleNamesCase("Budget hearing", ["delphi"]), false);
  assert.equal(titleNamesCase("Anything", []), false);
  assert.equal(titleNamesCase("Profile of a trooper", ["file"]), false, "a whole word, not a piece of one");
});

import { huntEpisode, isNewsTitle, caseTerms } from "./footage-hunt.mjs";

test("the hunt on --plan lists uploads and never adds, picks or cuts; it never lists an unrecorded channel", async () => {
  const table = { "https://www.youtube.com/@sheriff": { office: "Alpha County Sheriff", linkedFrom: "https://alpha.gov", checked: "2026-12-14" } };
  const calls = [];
  const deps = {
    readEpisode: () => ({ research: "The Alpha County Sheriff led it. The Omega Police did not.", title: "The Zebra Murders", caseTitle: "Zebra", caseSlug: "zebra", slug: "the-zebra-murders" }),
    listUploads: (u) => { calls.push(["list", u]); return [{ id: "v1", title: "Zebra case press conference", url: "u1", seconds: 600 }, { id: "v2", title: "Budget", url: "u2", seconds: 60 }]; },
    addSource: async () => { calls.push(["add"]); return { id: "v1" }; }, cutClip: async () => { calls.push(["cut"]); return { id: "c" }; },
    readCues: () => [], picks: async () => { calls.push(["picks"]); return []; },
    aboutCase: async (label, ups) => { calls.push(["about"]); return ups.map((u) => u.id); },
  };
  const lines = [];
  const r = await huntEpisode("e1", { plan: true, say: (m) => lines.push(m), deps, table });
  assert.deepEqual(calls, [["list", "https://www.youtube.com/@sheriff"], ["about"]], "plan mode asks the model, and adds nothing");
  assert.deepEqual(r.channels[0].uploads.map((u) => u.id), ["v1"]);
  assert.match(lines.join("\n"), /Plan only: nothing was added/);
  assert.deepEqual(r.added, []);
});

test("the hunt without --plan cuts only kept picks, at faces blur, and survives one upload failing", async () => {
  const table = { "https://www.youtube.com/@court": { office: "Alpha County Superior Court", linkedFrom: "https://alpha.gov", checked: "2026-12-14" } };
  const cuts = [];
  const deps = {
    readEpisode: () => ({ research: "Alpha County Superior Court heard it.", title: "Zebra", caseTitle: "Zebra", caseSlug: "zebra", slug: "zebra" }),
    listUploads: () => [{ id: "v1", title: "Zebra hearing", url: "u1" }, { id: "v2", title: "Zebra sentencing", url: "u2" }],
    addSource: async ({ url, rights }) => { if (url === "u1") throw new Error("restricted"); assert.equal(rights, "court"); return { id: "v2" }; },
    readCues: () => [{ t: 1, text: "x" }],
    aboutCase: async (label, ups) => ups.map((u) => u.id),
    picks: async () => [{ in: 5, out: 20, kind: "court", why: "a", distress: false, child: false, uncharged: false }, { in: 30, out: 50, kind: "court", why: "b", distress: true, child: false, uncharged: false }],
    cutClip: async (o) => { cuts.push(o); return { id: `${o.id}-${o.in}` }; },
  };
  const r = await huntEpisode("e1", { say: () => {}, deps, table });
  assert.equal(cuts.length, 1);
  assert.equal(cuts[0].faces, "blur");
  assert.equal(cuts[0].kind, "court");
  assert.equal(r.dropped.length, 1);
});

test("the hunt skips an upload that is a network's interview, and the Indiana State Police channel stays refused", () => {
  assert.equal(isNewsTitle("Attorney General Alan Wilson on NEWSMAX (Full Interview)"), true);
  assert.equal(isNewsTitle("Murdaugh sentencing statement"), false);
  assert.equal(officialChannel("https://www.youtube.com/channel/UCu5Bg1KjBd7H1GxgkuV3YJA").ok, false);
  assert.ok(REFUSED_CHANNELS.some((r) => r.channel.endsWith("UCu5Bg1KjBd7H1GxgkuV3YJA") && /not intended for republication/.test(r.sentence)));
});

test("caseTerms leaves out generic words and the words of the agency's own name", () => {
  const src = ["Bryan Kohberger and the Moscow, Idaho Murders", "Moscow", "murders-in-moscow"];
  assert.deepEqual(caseTerms(src, "Idaho State Police"), ["bryan", "kohberger", "moscow"]);
  assert.deepEqual(caseTerms(["The Idaho Murders"], "Idaho State Police"), ["idaho"], "the case's own words stand when nothing else is left");
});

import { aboutPrompt, parseAbout, pickPrompt, caseLabelOf } from "./footage-hunt.mjs";

const TASK17_TABLE = { "https://www.youtube.com/@court": { office: "Alpha County Superior Court", linkedFrom: "https://alpha.gov", checked: "2026-12-14" } };
const task17Deps = (over = {}) => ({
  readEpisode: () => ({ research: "Alpha County Superior Court heard it.", title: "Zebra", caseTitle: "Zebra", caseSlug: "zebra", slug: "zebra" }),
  listUploads: () => [{ id: "v1", title: "Zebra hearing", url: "u1" }, { id: "v2", title: "Zebra Road ribbon cutting", url: "u2" }],
  addSource: async () => ({ id: "v1" }), cutClip: async () => ({ id: "c" }), readCues: () => [], picks: async () => [],
  aboutCase: async (label, ups) => ups.map((u) => u.id),
  ...over,
});

test("task 17 (a): an upload the model says is not about the case is never added and is recorded in notAbout", async () => {
  const added = [], lines = [];
  const deps = task17Deps({ addSource: async ({ url }) => { added.push(url); return { id: "v1" }; }, aboutCase: async () => ["v1"] });
  const r = await huntEpisode("e1", { say: (m) => lines.push(m), deps, table: TASK17_TABLE });
  assert.deepEqual(added, ["u1"]);
  assert.deepEqual(r.notAbout, [{ id: "v2", title: "Zebra Road ribbon cutting", channel: "https://www.youtube.com/@court" }]);
  assert.deepEqual(r.channels[0].uploads.map((u) => u.id), ["v1"]);
  assert.match(lines.join("\n"), /v2  not about the case: Zebra Road ribbon cutting/);
  assert.match(lines.join("\n"), /2 uploads, 2 name the case \(zebra\), 1 about it/);
});

test("task 17 (b): when aboutCase throws, nothing from that channel is added and the error is kept", async () => {
  let added = 0; const lines = [];
  const deps = task17Deps({ addSource: async () => { added++; return { id: "v1" }; }, aboutCase: async () => { throw new Error("model down"); } });
  const r = await huntEpisode("e1", { say: (m) => lines.push(m), deps, table: TASK17_TABLE });
  assert.equal(added, 0);
  assert.match(r.channels[0].error, /model down/);
  assert.match(lines.join("\n"), /model down/);
  assert.deepEqual(r.added, []);
});

test("task 17: aboutCase is skipped when a channel has no matched uploads", async () => {
  let asked = 0;
  const deps = task17Deps({ listUploads: () => [{ id: "v9", title: "Budget", url: "u9" }], aboutCase: async () => { asked++; return []; } });
  await huntEpisode("e1", { say: () => {}, deps, table: TASK17_TABLE });
  assert.equal(asked, 0);
});

test("task 17 (c): picks gets the case label as its third argument; caseLabelOf drops a slug-shaped caseTitle", async () => {
  const seen = [];
  const deps = task17Deps({ listUploads: () => [{ id: "v1", title: "Zebra hearing", url: "u1" }], picks: async (...a) => { seen.push(a); return []; } });
  await huntEpisode("e1", { say: () => {}, deps, table: TASK17_TABLE });
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], "Zebra hearing");
  assert.equal(seen[0][2], "Zebra");
  assert.equal(caseLabelOf({ title: "The Zebra Murders", caseTitle: "zebra-murders" }), "The Zebra Murders");
  assert.equal(caseLabelOf({ title: "The Zebra Murders", caseTitle: "Zebra" }), "The Zebra Murders (Zebra)");
  assert.equal(caseLabelOf({ title: "Zebra", caseTitle: "Zebra" }), "Zebra");
  assert.equal(caseLabelOf({ title: "Zebra", caseTitle: "" }), "Zebra");
});

test("task 17 (d): parseAbout keeps only real ids and throws on text that is not an about list", () => {
  const ups = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
  assert.deepEqual(parseAbout('{"about":["a","zzz"]}', ups), ["a"]);
  assert.deepEqual(parseAbout('Here: {"about":["a","b"]}', ups), ["a", "b"]);
  assert.deepEqual(parseAbout('{"about":[]}', ups), []);
  assert.throws(() => parseAbout("nope", ups));
  assert.throws(() => parseAbout('{"picks":[]}', ups));
});

test("task 17 (e): the pick prompt names the case and the about prompt lists every upload", () => {
  const p = pickPrompt("Zebra hearing", [{ t: 3, text: "hello" }], "The Zebra Murders");
  assert.ok(p.user.startsWith("CASE: The Zebra Murders"));
  assert.match(p.user, /TITLE: Zebra hearing/);
  assert.match(p.user, /\[3\] hello/);
  assert.match(p.system, /about the case named in CASE/);
  assert.match(p.system, /\{"picks":\[\]\} when the video is about anything else/);
  assert.match(p.system, /distress/);
  const ups = [{ id: "v1", title: "One" }, { id: "v2", title: "Two" }];
  const a = aboutPrompt("The Zebra Murders", ups);
  assert.ok(a.user.startsWith("CASE: The Zebra Murders"));
  for (const u of ups) assert.ok(a.user.includes(`${u.id}  ${u.title}`));
  assert.match(a.system, /\{"about":/);
  assert.match(a.system, /When unsure, leave it out/);
});

test("task 17 (f): plan mode asks aboutCase and never adds", async () => {
  let asked = 0, added = 0; const lines = [];
  const deps = task17Deps({ addSource: async () => { added++; return { id: "v1" }; }, aboutCase: async () => { asked++; return ["v1"]; } });
  const r = await huntEpisode("e1", { plan: true, say: (m) => lines.push(m), deps, table: TASK17_TABLE });
  assert.equal(asked, 1);
  assert.equal(added, 0);
  assert.deepEqual(r.channels[0].uploads.map((u) => u.id), ["v1"]);
  assert.deepEqual(r.notAbout.map((u) => u.id), ["v2"]);
});

// ---- Task 9: captions of real recordings and face blurring ----
import { agree, privateSpans, captionRecording, muteFilter, applyPrivate } from "./reel-real/recording-captions.mjs";
import { facesBlurred } from "./reel-real/shots.mjs";
import { spawnSync as spawnPy } from "node:child_process";

test("agree ignores case and punctuation", () => {
  const r = agree(["Hello,", "officer."], ["hello", "Officer"]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.words, ["Hello,", "officer."]);
});

test("agree fails on a name", () => {
  const r = agree(["I", "saw", "Gabby", "there"], ["I", "saw", "Gabe", "there"]);
  assert.equal(r.ok, false);
  assert.match(r.why, /Gabby/);
  assert.match(r.why, /Gabe/);
});

test("agree fails on a negation, in either direction", () => {
  assert.equal(agree(["he", "did", "it"], ["he", "didn't", "it"]).ok, false);
  assert.equal(agree(["he", "never", "left"], ["he", "ever", "left"]).ok, false);
  assert.equal(agree(["it", "was", "not", "him"], ["it", "was", "him"]).ok, false);
});

test("agree fails on a number, whether written or spoken", () => {
  assert.equal(agree(["at", "10", "pm"], ["at", "11", "pm"]).ok, false);
  assert.equal(agree(["at", "ten", "pm"], ["at", "eleven", "pm"]).ok, false);
  assert.equal(agree(["at", "10", "pm"], ["at", "ten", "pm"]).ok, true, "10 and ten are one number");
});

test("agree marks a plain word inaudible", () => {
  const r = agree(["the", "car", "stopped"], ["a", "car", "stopped"]);
  assert.equal(r.ok, true);
  assert.equal(r.words[0], "[inaudible]");
  assert.equal(r.words[1], "car");
});

test("agree keeps the timing of the first pass and a capitalised function word is not a name", () => {
  const A = [{ w: "The", t: 0.2 }, { w: "car", t: 0.6 }, { w: "stopped", t: 1.0 }];
  const B = [{ w: "A", t: 0.25 }, { w: "car", t: 0.65 }, { w: "stopped", t: 1.1 }];
  const r = agree(A, B);
  assert.equal(r.ok, true);
  assert.deepEqual(r.words, [{ w: "[inaudible]", t: 0.2 }, { w: "car", t: 0.6 }, { w: "stopped", t: 1.0 }]);
});

test("agree: a word only one pass heard is inaudible, unless it is a name or a not", () => {
  assert.deepEqual(agree(["well", "um", "yes"], ["well", "yes"]).words, ["well", "[inaudible]", "yes"]);
  assert.equal(agree(["well", "yes"], ["well", "not", "yes"]).ok, false);
  assert.equal(agree(["well", "yes"], ["well", "Denver", "yes"]).ok, false);
});

test("privateSpans finds an address and a phone number", () => {
  const words = "she lives at 1122 King Road call 208 555 0134".split(" ");
  const s = privateSpans(words);
  assert.equal(s.length, 2);
  assert.deepEqual(s.map((x) => x.why), ["address", "phone"]);
});

test("privateSpans: written and spoken phone numbers, and what is not one", () => {
  assert.equal(privateSpans("call 208-555-0134 now".split(" ")).length, 1);
  assert.equal(privateSpans("call 555-0134 now".split(" ")).length, 1, "seven digits");
  assert.equal(privateSpans("call two zero eight five five five zero one three four now".split(" ")).length, 1);
  assert.equal(privateSpans("call 2085550134 now".split(" ")).length, 1);
  assert.equal(privateSpans("it happened in 2019 at 3 pm".split(" ")).length, 0);
  assert.equal(privateSpans("call 555 0134 or 208 555 0134".split(" ")).length, 2);
});

test("privateSpans: an address needs a street word within four words of its number", () => {
  assert.equal(privateSpans("he lived at 14 Oak Avenue then".split(" ")).length, 1);
  assert.equal(privateSpans("he lived at 14 Oak Park Hills Avenue".split(" ")).length, 1, "four words after the number");
  assert.equal(privateSpans("he lived at 14 Oak Park Hills Heights Avenue".split(" ")).length, 0, "five words after it");
  assert.equal(privateSpans("about 3 ways to look at it".split(" ")).length, 0, "an ordinary word 'way' is not a street");
  assert.equal(privateSpans("at 3 Maple Way tonight".split(" ")).length, 1);
});

test("privateSpans carries the times of the words", () => {
  const ws = [{ w: "at", t: 1 }, { w: "1122", t: 1.4 }, { w: "King", t: 1.9 }, { w: "Road", t: 2.3, e: 2.7 }, { w: "then", t: 3 }];
  const [s] = privateSpans(ws);
  assert.equal(s.from, 1.4);
  assert.equal(s.to, 2.7);
});

test("applyPrivate swaps the words of a span for one label", () => {
  const ws = [{ w: "at", t: 1 }, { w: "1122", t: 1.4 }, { w: "King", t: 1.9 }, { w: "Road", t: 2.3 }, { w: "then", t: 3 }];
  const out = applyPrivate(ws, privateSpans(ws));
  assert.deepEqual(out.map((w) => w.w), ["at", "[address removed]", "then"]);
  assert.equal(out[1].t, 1.4);
});

test("muteFilter gates the recording and lays a 1 kHz tone at -20 dB over the spans", () => {
  const f = muteFilter([{ from: 1.4, to: 2.7 }]);
  assert.match(f, /between\(t,1\.400,2\.700\)/);
  assert.match(f, /0\.1\*sin\(2\*PI\*1000\*t\)/, "1 kHz at a peak of 0.1, which is -20 dBFS");
  assert.equal(muteFilter([]), null);
});

const turboOk = mkdtempSync(join(tmpdir(), "turbo-"));
writeFileSync(join(turboOk, "model.bin"), "x");
const fakeAsr = (byModel) => async (_file, model) => byModel[model];
const W2 = (s) => s.split(" ").map((w, i) => ({ w, t: +(i * 0.4).toFixed(2) }));

test("captionRecording with a transcript times the agency's words to one ASR pass", async () => {
  const asr = fakeAsr({ turbo: W2("hello officer we are on scene") });
  const r = await captionRecording("f.mp4", 0, 3, { transcript: "Hello, Officer. We're on scene.", asr, cut: async () => "x.wav", busy: () => "", turboDir: turboOk });
  assert.equal(r.ok, true);
  assert.deepEqual(r.words.map((w) => w.w), ["Hello,", "Officer.", "We're", "on", "scene."]);
  assert.equal(r.words[1].t, 0.4);
  assert.ok(r.words.every((w, i, a) => i === 0 || w.t >= a[i - 1].t), "times never go backwards");
});

test("captionRecording refuses a transcript that does not belong to the recording", async () => {
  const asr = fakeAsr({ turbo: W2("hello officer we are on scene") });
  const r = await captionRecording("f.mp4", 0, 3, { transcript: "completely different words about something else entirely", asr, cut: async () => "x.wav", busy: () => "", turboDir: turboOk });
  assert.equal(r.ok, false);
  assert.match(r.why, /transcript/);
});

test("captionRecording without a transcript needs both passes to agree", async () => {
  const cut = async () => "x.wav", busy = () => "", turboDir = turboOk;
  const good = await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({ medium: W2("we found Gabby inside"), turbo: W2("we found Gabby inside") }), cut, busy, turboDir });
  assert.equal(good.ok, true);
  assert.deepEqual(good.words.map((w) => w.w), ["we", "found", "Gabby", "inside"]);
  const bad = await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({ medium: W2("we found Gabby inside"), turbo: W2("we found Gabe inside") }), cut, busy, turboDir });
  assert.equal(bad.ok, false);
  assert.match(bad.why, /Gabby/);
});

test("captionRecording replaces an address and reports the span to mute", async () => {
  const same = W2("she lives at 1122 King Road tonight");
  const r = await captionRecording("f.mp4", 0, 4, { asr: fakeAsr({ medium: same, turbo: same }), cut: async () => "x.wav", busy: () => "", turboDir: turboOk });
  assert.equal(r.ok, true);
  assert.deepEqual(r.words.map((w) => w.w), ["she", "lives", "at", "[address removed]", "tonight"]);
  assert.equal(r.mute.length, 1);
  assert.equal(r.mute[0].why, "address");
});

test("captionRecording holds while a render or audit is running", async () => {
  const r = await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({}), cut: async () => "x.wav", busy: () => "tts_clone.py", turboDir: turboOk });
  assert.equal(r.ok, false);
  assert.match(r.why, /running/);
});

test("captionRecording says so when large-v3-turbo is not installed rather than listening twice to one model", async () => {
  const r = await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({}), cut: async () => "x.wav", busy: () => "", turboDir: join(tmpdir(), "no-such-model-dir") });
  assert.equal(r.ok, false);
  assert.match(r.why, /large-v3-turbo/);
});

test("facesBlurred blurs unless faces is exactly keep, and holds when faces.py cannot run", () => {
  const never = () => { throw new Error("must not run"); };
  const f = { id: "a", file: "C:/x/a.mp4", external: true, faces: "keep" };
  assert.equal(facesBlurred(f, "W", { run: never }), f, "an explicit keep is shown as it is");
  for (const [n, faces] of [["missing", undefined], ["blur", "blur"], ["misspelled", "Keep"], ["other", "no"], ["null", null], ["empty", ""]]) {
    const calls = [];
    const item = { id: `c-${n}`, file: "C:/x/c.mp4", external: true, ...(faces === undefined ? {} : { faces }) };
    const out = facesBlurred(item, join(tmpdir(), `w-${n}`), { run: (cmd, args) => { calls.push(args); return { status: 0 }; } });
    assert.equal(calls.length, 1, `${n}: goes through the blur`);
    assert.ok(calls[0].includes("blur") && calls[0].includes("C:/x/c.mp4"));
    assert.equal(out.external, true);
    assert.notEqual(out.file, "C:/x/c.mp4");
  }
  assert.throws(() => facesBlurred({ id: "d", file: "C:/x/d.mp4", external: true }, join(tmpdir(), "w-y"), { run: () => ({ status: 2, stderr: "model missing" }) }), /faces\.py.*model/, "a missing faces field holds when the blur cannot run");
});

test("faces.py exits 2 when the model is missing or its hash is wrong", () => {
  const dir = mkdtempSync(join(tmpdir(), "faces-"));
  try {
    const py = join(import.meta.dirname, "reel-real", "faces.py");
    const none = spawnPy("python", ["-I", py, "blur", "in.mp4", join(dir, "o.mp4")], { encoding: "utf8", env: { ...process.env, CTS_YUNET_MODEL: join(dir, "nope.onnx") } });
    assert.equal(none.status, 2, none.stderr);
    writeFileSync(join(dir, "bad.onnx"), "not the model");
    const bad = spawnPy("python", ["-I", py, "blur", "in.mp4", join(dir, "o.mp4")], { encoding: "utf8", env: { ...process.env, CTS_YUNET_MODEL: join(dir, "bad.onnx") } });
    assert.equal(bad.status, 2, bad.stderr);
    assert.match(bad.stderr, /sha-?256/i);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- Task 10: format 1, the tape ----
import tape, { recordingsIn, shareOf, TAPE_SHARE } from "./reel-real/formats/tape.mjs";
import { waveLabel, recordingCaps } from "./reel-real/build.mjs";
import { libraryFootage } from "./reel-real/material.mjs";

// A recording in the footage library, as prepare gives it to a format.
const libRec = (id, o = {}) => ({ id: `lib-${id}`, kind: "video", library: true, external: true, file: `C:/lib/${id}.mp4`, seconds: 12, clipKind: "recording", rights: "agency", distress: false, child: false, uncharged: false,
  office: "Sacramento County Sheriff", officeName: "Sacramento County Sheriff", linkText: "Sacramento County Sheriff, April 25, 2018", ...o });
const heardWords = (src = "transcription") => ({ ok: true, source: src, why: "", mute: [], words: ["Nine", "one", "one", "what's", "your", "emergency"].map((w, i) => ({ w, t: i * 0.8 })) });
// A script whose sentence 0 names who, where and when, sentence 20 is the status, and sentence 9 follows the one that quotes the call.
const mkTape = (o = {}, footage = [libRec("a1")]) => {
  const cs = Array.from({ length: 30 }, (_, n) => cand(n, { text: `Deputies logged report number ${n} at the county office.` }));
  cs[0] = cand(0, { text: "On April 25, 2018, Sacramento County deputies arrested a man at a home in Citrus Heights.", words: 15 });
  cs[20] = cand(20, { text: "The case is set for trial next year.", status: true, words: 8 });
  const prep = { cands: cs, byN: new Map(cs.map((c) => [c.n, c])), ep: { title: "Test case" }, dir: "none", REEL: "none", research: "", material: { documents: [], footage }, places: [], ...o };
  return { prep, cs };
};
const secsBy = (m) => (n) => m[n] ?? 4;
const tapeCtx = (secs, cap = async () => heardWords()) => ({ ...planCtx(secs), captionRecording: cap, busy: () => "" });

test("the tape is registered as a format of 20 to 52 s, no aerial, cloned narration", () => {
  assert.equal(FORMATS.tape.name, "tape");
  assert.deepEqual(FORMATS.tape.seconds, [20, 52]);
  assert.equal(FORMATS.tape.aerialMax, 0);
  assert.equal(FORMATS.tape.clone, true);
});

test("recordingsIn: only a library recording of 10 s or more, at agency or court tier, none of the anti-goal kinds", () => {
  const m = { footage: [
    libRec("ok"), libRec("court", { rights: "court" }),
    libRec("news", { rights: "news" }), libRec("short", { seconds: 9.5 }), libRec("bodycam", { clipKind: "bodycam" }), libRec("nokind", { clipKind: null }),
    libRec("dist", { distress: true }), libRec("kid", { child: true }), libRec("unch", { uncharged: true }),
    { id: "video1", kind: "video", seconds: 40, file: "x.mp4" },
  ] };
  const r = recordingsIn(m);
  assert.deepEqual(r.eligible.map((x) => x.f.id), ["lib-ok", "lib-court"]);
  const why = Object.fromEntries(r.refused.map((x) => [x.id, x.why]));
  assert.match(why["lib-news"], /news/);
  assert.match(why["lib-short"], /10 s/);
  assert.match(why["lib-bodycam"], /bodycam/);
  assert.match(why["lib-nokind"], /not marked as a recording/);
  assert.match(why["lib-dist"], /distress/);
  assert.match(why["lib-kid"], /child/);
  assert.match(why["lib-unch"], /never charged|uncharged/);
  assert.equal(why.video1, undefined, "a plain video is not a recording and is not listed");
});

test("recordingsIn: audio from the episode's material counts; a long one is cut at a word, and one with no word times is refused", () => {
  const heard = Array.from({ length: 80 }, (_, i) => ({ w: `w${i}`, s: i * 0.5, e: i * 0.5 + 0.4 }));
  const ok = { distress: false, child: false, uncharged: false };
  const m = { footage: [
    { id: "audio1", kind: "audio", seconds: 14, file: "a.mp3", officeName: "Idaho State Police", ...ok },
    { id: "audio2", kind: "audio", seconds: 120, file: "b.mp3", officeName: "Idaho State Police", heard, ...ok },
    { id: "audio3", kind: "audio", seconds: 120, file: "c.mp3", officeName: "Idaho State Police", ...ok },
    { id: "audio4", kind: "audio", seconds: 14, file: "d.mp3", officeName: "Idaho State Police", ...ok, distress: true },
  ] };
  const r = recordingsIn(m);
  assert.deepEqual(r.eligible.map((x) => [x.f.id, x.start, x.end]), [["audio1", 0, 14], ["audio2", 0, 29.9]]);
  assert.match(r.refused.find((x) => x.id === "audio3").why, /word times|longer than/);
  assert.match(r.refused.find((x) => x.id === "audio4").why, /distress/);
});

test("the label carries the office and the date the clip's own label gives, and no date when it gives none", () => {
  assert.equal(recordingsIn({ footage: [libRec("a")] }).eligible[0].label, "Released recording: Sacramento County Sheriff, April 25, 2018");
  assert.equal(recordingsIn({ footage: [libRec("a", { linkText: "Sacramento County Sheriff, interview room" })] }).eligible[0].label, "Released recording: Sacramento County Sheriff");
});

test("shareOf is the recording's part of the speech", () => {
  assert.equal(shareOf(12, [6, 3]), 12 / 21);
  assert.equal(TAPE_SHARE, 0.6);
});

test("tape variants: one per recording whose captions pass, keyed tape-<clip>, carrying the captions", async () => {
  const { prep } = mkTape({}, [libRec("DmmK9LQNkoM-466"), libRec("b2")]);
  const calls = [];
  const vs = await tape.variants(prep, tapeCtx(null, async (file, a, b) => { calls.push([file, a, b]); return file.includes("b2") ? { ok: false, words: [], mute: [], why: "the two passes heard \"Smith\" and \"Smyth\", which differ on a name" } : heardWords(); }));
  assert.deepEqual(vs.map((v) => v.key), ["tape-dmmk9lqnkom-466"]);
  assert.equal(vs[0].caption.ok, true);
  assert.deepEqual(calls[0], ["C:/lib/DmmK9LQNkoM-466.mp4", 0, 12]);
  assert.match(vs.excluded.find((x) => x.id === "lib-b2").why, /differ on a name/);
});

test("no tape from a recording whose captions fail: variants excludes it with the reason", async () => {
  const { prep } = mkTape();
  const v = await tape.variants(prep, tapeCtx(null, async () => ({ ok: false, words: [], mute: [], why: "the two passes heard \"Smith\" and \"Smyth\", which differ on a name" })));
  assert.ok(v.none, JSON.stringify(v));
  assert.match(v.none, /lib-a1/);
  assert.match(v.none, /differ on a name/);
});

test("tape variants say why when the library holds no eligible recording, and never listen to a refused one", async () => {
  const never = async () => { throw new Error("must not listen"); };
  const { prep } = mkTape({}, [libRec("a", { distress: true }), libRec("b", { rights: "news" })]);
  const v = await tape.variants(prep, tapeCtx(null, never));
  assert.match(v.none, /distress/);
  assert.match(v.none, /news/);
  assert.match((await tape.variants({}, tapeCtx(null, never))).none, /no released recording/);
});

test("the tape is at least 60 percent recording: a share under it drops the opening sentence", async () => {
  // A 12 s recording, a 6 s opening sentence and a 3 s status: 12 of 21 s is 57 percent; without the opening, 12 of 15.
  const { prep } = mkTape();
  const secs = secsBy({ 0: 6, 20: 3 });
  const [v] = await tape.variants(prep, tapeCtx(secs));
  const plan = await tape.plan(prep, v, tapeCtx(secs));
  assert.equal(plan.hold, undefined, plan.hold);
  assert.deepEqual(plan.items.map((i) => i.kind), ["audio", "voice"], "the opening sentence is the one dropped");
  assert.deepEqual(plan.items[1].n, [20], "the status closes it");
  const rec = plan.items[0].end - plan.items[0].start;
  assert.ok(rec / (rec + (plan.items[1].end - plan.items[1].start)) >= TAPE_SHARE);
  assert.match(plan.hookText, /Sacramento County/, "the on-screen hook is still the sentence that names who, where and when");
});

test("a tape that already is 60 percent recording keeps both sentences, in order: before, recording, after", async () => {
  const { prep } = mkTape({}, [libRec("long", { seconds: 20 })]);
  const secs = secsBy({ 0: 4, 20: 4 });
  const [v] = await tape.variants(prep, tapeCtx(secs));
  const plan = await tape.plan(prep, v, tapeCtx(secs));
  assert.deepEqual(plan.items.map((i) => i.kind), ["voice", "audio", "voice"]);
  assert.deepEqual(plan.items[0].n, [0]);
  assert.equal(plan.items[1].footageId, "lib-long");
  assert.equal(plan.items[1].start, 0);
  assert.equal(plan.items[1].end, 20);
  assert.equal(plan.hookText.startsWith("On April 25, 2018"), true);
});

test("a tape that is under 60 percent even without its opening sentence is held, with the figures", async () => {
  const { prep } = mkTape({}, [libRec("a1", { seconds: 10 })]);
  const secs = secsBy({ 0: 6, 20: 8 });
  const [v] = await tape.variants(prep, tapeCtx(secs));
  const plan = await tape.plan(prep, v, tapeCtx(secs));
  assert.match(plan.hold, /60 percent/);
  assert.match(plan.hold, /55 percent/);
});

test("the recording item carries the captions' words and the spans to mute; two passes say so on screen, an agency transcript does not", async () => {
  const mute = [{ from: 1.2, to: 2.4, why: "address", i: 2, j: 4 }];
  const words = [{ w: "I", t: 0.2 }, { w: "[address removed]", t: 1.3 }];
  const { prep } = mkTape({}, [libRec("long", { seconds: 20 })]);
  const secs = secsBy({ 0: 4, 20: 4 });
  const two = await tape.plan(prep, (await tape.variants(prep, tapeCtx(secs, async () => ({ ok: true, source: "transcription", words, mute, why: "" }))))[0], tapeCtx(secs));
  const rec = two.items.find((i) => i.kind === "audio");
  assert.deepEqual(rec.capWords, words);
  assert.deepEqual(rec.mute, mute);
  assert.equal(rec.label, "Released recording: Sacramento County Sheriff, April 25, 2018");
  const ov = two.overlay(two.items.map((it, k) => ({ ...it, at: 0.08 + k * 5, dur: 5 })), { endAt: 16 });
  assert.equal(ov.bigWave, true);
  assert.equal(ov.labels.length, 1);
  assert.match(ov.labels[0].text, /^Captions transcribed from the recording$/);
  assert.equal(ov.labels[0].a, 5.08);
  assert.equal(ov.labels[0].b, 10.08);
  const one = await tape.plan(prep, (await tape.variants(prep, tapeCtx(secs, async () => ({ ok: true, source: "agency-transcript", words, mute: [], why: "" }))))[0], tapeCtx(secs));
  const ov1 = one.overlay(one.items.map((it, k) => ({ ...it, at: 0.08 + k * 5, dur: 5 })), { endAt: 16 });
  assert.equal(ov1.bigWave, true);
  assert.equal(ov1.labels, undefined, "no transcription label when the agency's own words are captioned");
});

test("the tape's picture is dark shots over the whole clip and nothing else", async () => {
  const { prep } = mkTape({}, [libRec("long", { seconds: 20 })]);
  const secs = secsBy({ 0: 4, 20: 4 });
  const plan = await tape.plan(prep, (await tape.variants(prep, tapeCtx(secs)))[0], tapeCtx(secs));
  const items = plan.items.map((it, k) => ({ ...it, at: 0.08 + k * 8, dur: 8 }));
  const shots = plan.picture(items, { endAt: 24.5 });
  assert.ok(shots.every((s) => s.type === "dark"));
  assert.equal(shots[0].a, 0);
  const last = shots[shots.length - 1];
  assert.ok(Math.abs(last.a + last.dur - 24.5) < 0.01);
  for (let i = 1; i < shots.length; i++) assert.ok(Math.abs(shots[i].a - (shots[i - 1].a + shots[i - 1].dur)) < 0.01, "no gap");
});

test("tape plan holds when a recording's captions fail at plan time, and when it is no longer eligible", async () => {
  const { prep } = mkTape({}, [libRec("long", { seconds: 20 })]);
  const secs = secsBy({ 0: 4, 20: 4 });
  const p1 = await tape.plan(prep, { key: "tape-long", footageId: "lib-long", start: 0, end: 20 }, tapeCtx(secs, async () => ({ ok: false, words: [], mute: [], why: "no speech was heard" })));
  assert.match(p1.hold, /no speech was heard/);
  const flagged = mkTape({}, [libRec("long", { seconds: 20, distress: true })]);
  const p2 = await tape.plan(flagged.prep, { key: "tape-long", footageId: "lib-long", start: 0, end: 20, caption: heardWords() }, tapeCtx(secs));
  assert.match(p2.hold, /distress/);
  assert.match((await tape.plan(prep, { key: "tape-x", footageId: "lib-gone" }, tapeCtx(secs))).hold, /no longer/);
});

test("the closing sentence is the status, else the sentence after the opening one, never one that opens on a pronoun", async () => {
  const { prep, cs } = mkTape({}, [libRec("long", { seconds: 20 })]);
  cs[20].status = false;
  cs[1] = cand(1, { text: "He said nothing during the drive to the station." });
  cs[2] = cand(2, { text: "Investigators searched the home that evening." });
  const secs = secsBy({ 0: 4, 1: 4, 2: 4 });
  const plan = await tape.plan({ ...prep, byN: new Map(cs.map((c) => [c.n, c])) }, (await tape.variants(prep, tapeCtx(secs)))[0], tapeCtx(secs));
  assert.deepEqual(plan.items.map((i) => i.n || null), [[0], null], "no status and the next line opens on He: the clip closes on the recording, the end card decides");
});

test("the caption of a tape says its words are transcribed when two passes made them", async () => {
  const { prep } = mkTape({}, [libRec("long", { seconds: 20 })]);
  const secs = secsBy({ 0: 4, 20: 4 });
  const plan = await tape.plan(prep, (await tape.variants(prep, tapeCtx(secs)))[0], tapeCtx(secs));
  assert.match(plan.captionExtra, /transcri/);
  assert.equal(plan.centre, "footage:lib-long");
});

test("waveLabel is the item's own label, cut to 90, else the office; recordingCaps chunks a long recording and leaves a short quote whole", () => {
  assert.equal(waveLabel({}, { officeName: "Idaho State Police" }), "Released recording: Idaho State Police");
  assert.equal(waveLabel({ label: "Released recording: Idaho State Police, April 1, 2018" }, { officeName: "x" }), "Released recording: Idaho State Police, April 1, 2018");
  assert.equal(waveLabel({ label: "x".repeat(200) }, {}).length, 90);
  const short = { at: 2, dur: 5, capWords: [{ w: "“Hello", t: 0 }, { w: "there.”", t: 1 }] };
  const c1 = recordingCaps(short);
  assert.equal(c1.length, 1);
  assert.equal(c1[0].quote, true);
  assert.equal(c1[0].b, 7);
  const words = Array.from({ length: 40 }, (_, i) => ({ w: i % 8 === 7 ? `word${i},` : `word${i}`, t: +(i * 0.5).toFixed(2) }));
  const long = { at: 1, dur: 21, capWords: words };
  const c2 = recordingCaps(long);
  assert.ok(c2.length > 3);
  assert.ok(c2.every((c) => c.quote && c.words.length <= 8));
  assert.equal(c2.flatMap((c) => c.words).length, 40, "every word is shown once");
  for (let i = 1; i < c2.length; i++) assert.ok(Math.abs(c2[i - 1].b - c2[i].a) < 0.01, "one caption hands over to the next");
  assert.equal(c2[c2.length - 1].b, 22);
});

test("libraryFootage carries what the clip records about itself, so a format can refuse on it", () => {
  const src = { url: "https://youtu.be/x", channelUrl: "https://youtube.com/c", channel: "Idaho State Police", rights: "agency" };
  const f = libraryFootage(src, { id: "x-1", label: "Idaho State Police, May 1, 2018", abs: "C:/lib/x-1.mp4", seconds: 12, kind: "recording", distress: true, child: false, uncharged: true });
  assert.equal(f.id, "lib-x-1");
  assert.equal(f.kind, "video", "the weekly reel still sees library clips as footage");
  assert.equal(f.clipKind, "recording");
  assert.equal(f.rights, "agency");
  assert.equal(f.distress, true);
  assert.equal(f.child, false);
  assert.equal(f.uncharged, true);
  const bare = libraryFootage(src, { id: "z", abs: "C:/z.mp4", seconds: 12, kind: "recording" });
  assert.equal(bare.distress, undefined, "a flag nobody recorded is not made false");
  assert.equal(bare.child, undefined);
  assert.equal(bare.uncharged, undefined);
  assert.equal(libraryFootage(src, { id: "y", abs: "C:/y.mp4", seconds: 3 }).clipKind, null, "a clip cut before kinds were recorded is not a recording");
});

// ---- Task 10, round 2: fails closed on unchecked recordings (R67), the cover (R68), captions listened to once (R69) ----
import { cacheKey, captionsFor, strikingLine } from "./reel-real/formats/tape.mjs";
import { coverLine, printedOn } from "./reel-real/cover.mjs";
import { writeFileSync as wfile, readFileSync as rfile } from "node:fs";

test("R67: material audio with no flags recorded is excluded as not checked; all three false is eligible; any true is excluded", () => {
  const a = (id, o = {}) => ({ id, kind: "audio", seconds: 14, file: `${id}.mp3`, officeName: "Idaho State Police", ...o });
  const ok = { distress: false, child: false, uncharged: false };
  const r = recordingsIn({ footage: [a("bare"), a("clean", ok), a("some", { distress: false, child: false }), a("nullish", { ...ok, child: null }), a("d", { ...ok, distress: true }), a("c", { ...ok, child: true }), a("u", { ...ok, uncharged: true })] });
  assert.deepEqual(r.eligible.map((x) => x.f.id), ["clean"]);
  const why = Object.fromEntries(r.refused.map((x) => [x.id, x.why]));
  for (const id of ["bare", "some", "nullish"]) assert.equal(why[id], "not checked for distress, a child or an uncharged person", id);
  assert.match(why.d, /distress/);
  assert.match(why.c, /child/);
  assert.match(why.u, /never charged/);
});

test("R67: a library clip cut before the flags were recorded is not played", () => {
  const r = recordingsIn({ footage: [libRec("old", { distress: undefined, child: undefined, uncharged: undefined })] });
  assert.equal(r.eligible.length, 0);
  assert.match(r.refused[0].why, /not checked/);
});

test("R68: the cover line is the longest clean run of 4 to 12 words", () => {
  const W = (s) => s.split(" ").map((w, i) => ({ w, t: i }));
  const a = strikingLine(W("Hello there. [inaudible] I am at the corner and he is running now. [inaudible] okay thanks"));
  assert.equal(a.text, "I am at the corner and he is running now.", "10 clean words beat the 2 and 2 around them");
  assert.equal(a.t0, 3);
  assert.equal(a.t1, 12);
  const long = strikingLine(W("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen"));
  assert.equal(long.text.split(" ").length, 12, "a long clean run gives its first 12");
  const sentence = strikingLine(W("one two three four five six. seven eight nine ten eleven twelve thirteen fourteen"));
  assert.equal(sentence.text, "one two three four five six.", "or up to a sentence end inside 12");
});

test("R68: the cover line skips runs with [inaudible] or a removed span, and is null when no run qualifies", () => {
  const W = (s) => s.split(" ").map((w, i) => ({ w, t: i }));
  const words = (...ws) => ws.map((w, i) => ({ w, t: i }));
  assert.equal(strikingLine(W("a b c [inaudible] d e f")), null);
  assert.equal(strikingLine(words("one", "two", "[address removed]", "three", "four")), null);
  assert.equal(strikingLine(words("one", "two", "three", "[number removed]", "this", "one", "is", "clean", "enough")).text, "this one is clean enough");
  assert.equal(strikingLine([]), null);
  assert.equal(strikingLine(undefined), null);
});

test("R68: the tape hands build its cover: a quoted line from the recording, no kinds, a frame in the waveform, the audio credit", async () => {
  const words = "Nine one one what is the address of your emergency".split(" ").map((w, i) => ({ w, t: 0.5 + i * 0.6 }));
  const { prep } = mkTape({}, [libRec("long", { seconds: 20 })]);
  const secs = secsBy({ 0: 4, 20: 4 });
  const cap = async () => ({ ok: true, source: "transcription", words, mute: [], why: "" });
  const plan = await tape.plan(prep, (await tape.variants(prep, tapeCtx(secs, cap)))[0], tapeCtx(secs));
  assert.equal(plan.coverHook, "\u201cNine one one what is the address of your emergency\u201d");
  assert.deepEqual(plan.coverKinds, []);
  const items = plan.items.map((it, k) => ({ ...it, at: 0.08 + k * 5, dur: k === 1 ? 20 : 5 }));
  const f = plan.coverFrame(items, { endAt: 30 });
  assert.equal(f.printed, "Nine one one what is the address of your emergency");
  assert.equal(f.credit, "Audio: Sacramento County Sheriff");
  const rec = items[1];
  assert.ok(f.at >= 3.8 && f.at > rec.at && f.at < rec.at + rec.dur, "inside the recording and after the hook");
  // The words are printed on that frame, so the cover may quote them.
  const line = coverLine({ hook: plan.coverHook, frame: { file: "x", at: f.at, printed: f.printed }, printed: await printedOn({ printed: f.printed }), lines: [] });
  assert.equal(line.from, plan.coverHook);
  assert.equal(coverLine({ hook: plan.coverHook, frame: {}, printed: "", lines: [] }), null, "without the printed words a quotation is not allowed");
  assert.deepEqual(coverFrames([], [], { file: "o.mp4", at: f.at, printed: f.printed }), { footage: { file: "o.mp4", at: f.at, printed: f.printed } });
});

test("R68: with no clean line the cover is the waveform with the label only", async () => {
  const words = [{ w: "I", t: 0.1 }, { w: "[inaudible]", t: 0.5 }, { w: "no", t: 1 }];
  const { prep } = mkTape({}, [libRec("long", { seconds: 20 })]);
  const secs = secsBy({ 0: 4, 20: 4 });
  const plan = await tape.plan(prep, (await tape.variants(prep, tapeCtx(secs, async () => ({ ok: true, source: "transcription", words, mute: [], why: "" }))))[0], tapeCtx(secs));
  assert.equal(plan.coverHook, "Sacramento County Sheriff, April 25, 2018");
  const f = plan.coverFrame(plan.items.map((it, k) => ({ ...it, at: 0.08 + k * 5, dur: 10 })), { endAt: 30 });
  assert.equal(f.printed, undefined);
  assert.equal(f.credit, "Audio: Sacramento County Sheriff");
});

// A real file for the cache to key on.
const capFile = () => { const d = mkdtempSync(join(tmpdir(), "tapecap-")); const file = join(d, "clip.mp4"); wfile(file, "abcdef"); return { d, file }; };
const libAt = (file) => libRec("c1", { file });

test("R69: a kept result is used with no captioner call, and nothing is kept beside a missing file", async () => {
  const { d, file } = capFile();
  try {
    const calls = [];
    const cap = async () => { calls.push(1); return heardWords(); };
    const prep = { REEL: d, material: {} };
    const r = recordingsIn({ footage: [libAt(file)] }).eligible[0];
    const first = await captionsFor(prep, r, { captionRecording: cap, busy: () => "" });
    assert.equal(first.ok, true);
    assert.equal(calls.length, 1);
    assert.ok(existsSync(file + ".captions.json"), "kept next to the clip");
    const again = await captionsFor(prep, r, { captionRecording: async () => { throw new Error("must not listen"); }, busy: () => "a render" });
    assert.deepEqual(again, first, "a hit needs neither the captioner nor an idle PC");
    // And through variants.
    const vs = await tape.variants({ ...mkTape({}, [libAt(file)]).prep, REEL: d }, { captionRecording: async () => { throw new Error("must not listen"); }, busy: () => "a render" });
    assert.equal(vs.length, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("R69: a changed mtime, size, span or transcript misses", async () => {
  const { d, file } = capFile();
  try {
    const k0 = cacheKey(file, 0, 12);
    assert.equal(cacheKey(file, 0, 12), k0);
    assert.notEqual(cacheKey(file, 0, 11), k0);
    assert.notEqual(cacheKey(file, 0, 12, "agency words"), k0);
    utimesSync(file, new Date(2020, 0, 1), new Date(2020, 0, 2));
    assert.notEqual(cacheKey(file, 0, 12), k0);
    const calls = [];
    const cap = async () => { calls.push(1); return heardWords(); };
    const prep = { REEL: d, material: {} };
    const r = recordingsIn({ footage: [libAt(file)] }).eligible[0];
    await captionsFor(prep, r, { captionRecording: cap, busy: () => "" });
    utimesSync(file, new Date(2021, 0, 1), new Date(2021, 0, 2));
    await captionsFor(prep, r, { captionRecording: cap, busy: () => "" });
    assert.equal(calls.length, 2, "the file changed, so it was listened to again");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("R69: a miss while something runs lists captions pending, calls no captioner and builds nothing from it", async () => {
  const { d, file } = capFile();
  try {
    const prep = { ...mkTape({}, [libAt(file)]).prep, REEL: d };
    const never = async () => { throw new Error("must not listen"); };
    const v = await tape.variants(prep, { captionRecording: never, busy: () => "tts_clone.py running" });
    assert.match(v.none, /captions pending/);
    assert.match(v.none, /lib-c1/);
    const p = await tape.plan(prep, { key: "tape-c1", footageId: "lib-c1", start: 0, end: 12 }, { ...planCtx(), captionRecording: never, busy: () => "tts_clone.py running" });
    assert.match(p.hold, /captions pending/);
    assert.equal(existsSync(file + ".captions.json"), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("R69: a failure that is about this PC is not kept; one about the recording is, and material audio is kept in the draft's work folder", async () => {
  const { d, file } = capFile();
  try {
    const prep = { REEL: d, material: {} };
    const r = recordingsIn({ footage: [libAt(file)] }).eligible[0];
    await captionsFor(prep, r, { captionRecording: async () => ({ ok: false, words: [], mute: [], why: "a render or audit is running (x)" }), busy: () => "" });
    assert.equal(existsSync(file + ".captions.json"), false);
    await captionsFor(prep, r, { captionRecording: async () => ({ ok: false, words: [], mute: [], why: "the two passes differ on a name", verdict: true }), busy: () => "" });
    assert.equal(JSON.parse(rfile(file + ".captions.json", "utf8")).result.why, "the two passes differ on a name");
    mkdirSync(join(d, "work"));
    const a = { id: "audio1", kind: "audio", seconds: 14, file, officeName: "ISP", external: true, distress: false, child: false, uncharged: false };
    await captionsFor(prep, recordingsIn({ footage: [a] }).eligible[0], { captionRecording: async () => heardWords(), busy: () => "" });
    assert.ok(existsSync(join(d, "work", "captions-audio1.json")));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---- Task 10, fix round 1 (R71): an unchecked flag is null; a crashed pass is never cached ----
import { flagOf, flagArg } from "./footage.mjs";

test("R71: a flag is true for yes, false for no, and null for anything else", () => {
  for (const v of [true, "true", "yes", "YES", " Yes "]) assert.equal(flagOf(v), true, String(v));
  for (const v of [false, "false", "no", "No"]) assert.equal(flagOf(v), false, String(v));
  for (const v of [undefined, null, "", "maybe", 1, 0, "unknown"]) assert.equal(flagOf(v), null, String(v));
  assert.deepEqual(clipFields({ distress: "no", child: "yes", uncharged: false }), { kind: "recording", faces: "blur", distress: false, child: true, uncharged: false });
});

test("R71: --distress yes|no, a bare --distress means yes, and a flag not given is null", () => {
  const a = ["--clip", "x", "--distress", "yes", "--child", "no", "--uncharged"];
  assert.equal(flagArg(a, "--distress"), true);
  assert.equal(flagArg(a, "--child"), false);
  assert.equal(flagArg(a, "--uncharged"), true, "bare at the end");
  assert.equal(flagArg(["--distress", "--child", "no"], "--distress"), true, "bare before another option");
  assert.equal(flagArg(a, "--missing"), null);
  assert.equal(flagArg(["--child", "maybe"], "--child"), null, "an answer that is neither yes nor no is not an answer");
});

test("R71: captionRecording marks a content verdict and not a crash", async () => {
  const cut = async () => "x.wav", busy = () => "", turboDir = turboOk;
  const bad = await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({ medium: W2("we found Gabby inside"), turbo: W2("we found Gabe inside") }), cut, busy, turboDir });
  assert.equal(bad.verdict, true);
  const quiet = await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({ medium: [], turbo: [] }), cut, busy, turboDir });
  assert.equal(quiet.verdict, true);
  const crash = await captionRecording("f.mp4", 0, 3, { asr: async () => { throw new Error("medium pass failed: killed"); }, cut, busy, turboDir });
  assert.equal(crash.ok, false);
  assert.equal(crash.verdict, undefined);
  assert.equal((await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({}), cut: async () => { throw new Error("cannot cut the piece"); }, busy, turboDir })).verdict, undefined);
  assert.equal((await captionRecording("f.mp4", 0, 3, { asr: fakeAsr({}), cut, busy: () => "tts_clone.py", turboDir })).verdict, undefined);
});

test("R71: a disagreement is cached; a crashed pass is not, and the next call runs the captioner again", async () => {
  const { d, file } = capFile();
  try {
    const prep = { REEL: d, material: {} };
    const r = recordingsIn({ footage: [libAt(file)] }).eligible[0];
    const idle = () => "";
    const verdict = { ok: false, words: [], mute: [], why: "the two passes heard Smith and Smyth, which differ on a name", verdict: true };
    let n = 0;
    await captionsFor(prep, r, { captionRecording: async () => { n++; return verdict; }, busy: idle });
    const again = await captionsFor(prep, r, { captionRecording: async () => { n++; return heardWords(); }, busy: idle });
    assert.equal(n, 1, "the verdict is kept");
    assert.equal(again.ok, false);
    rmSync(file + ".captions.json");
    let m = 0;
    const crash = { ok: false, words: [], mute: [], why: "medium pass failed: killed" };
    await captionsFor(prep, r, { captionRecording: async () => { m++; return crash; }, busy: idle });
    assert.equal(existsSync(file + ".captions.json"), false, "a crash is not written");
    const ok = await captionsFor(prep, r, { captionRecording: async () => { m++; return heardWords(); }, busy: idle });
    assert.equal(m, 2, "the captioner ran again");
    assert.equal(ok.ok, true);
    assert.equal(existsSync(file + ".captions.json"), true, "a result is kept");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ---- Task 11: format 2, the footage ----
import footage, { clipsIn as footageClips, piecesOf, RANK as FOOTAGE_RANK } from "./reel-real/formats/footage.mjs";
import * as tapeMod from "./reel-real/formats/tape.mjs";
import * as footageLib from "./footage.mjs";
import * as huntMod from "./footage-hunt.mjs";
import * as buildMod from "./reel-real/build.mjs";

// A library clip as prepare gives it to a format: picture in the mp4, sound in the wav beside it.
const vclip = (id, o = {}) => ({ id: `lib-${id}`, kind: "video", library: true, external: true, file: `C:/lib/${id}.mp4`, audioFile: `C:/lib/${id}.wav`, sourceId: "SRC1", seconds: 8, clipKind: "bodycam", rights: "agency",
  distress: false, child: false, uncharged: false, office: "Alpha County Sheriff", officeName: "Alpha County Sheriff", linkText: "Alpha County Sheriff, April 25, 2018", ...o });
// Words every 0.6 s from 0 to `to`, with a 1.2 s pause after each `pauseAt` second mark.
const talk = (to, pauses = []) => { const w = []; let t = 0; while (t < to - 0.7) { w.push({ w: `w${w.length}`, t: +t.toFixed(2) }); t += 0.6; if (pauses.some((p) => Math.abs(t - p) < 0.31)) t += 1.2; } return w; };
const heardClip = (src = "transcription", pauses = []) => async (file, a, b) => ({ ok: true, source: src, why: "", mute: [], words: talk(b - a, pauses) });
const footCtx = (secs, cap = heardClip()) => ({ ...planCtx(secs), captionRecording: cap, busy: () => "" });
const mkFoot = (footageList) => {
  const cs = Array.from({ length: 30 }, (_, n) => cand(n, { text: `Deputies logged report number ${n} at the county office.` }));
  cs[0] = cand(0, { text: "On April 25, 2018, Sacramento County deputies arrested a man at a home in Citrus Heights.", words: 15 });
  cs[20] = cand(20, { text: "The case is set for trial next year.", status: true, words: 8 });
  return { cs, prep: { cands: cs, byN: new Map(cs.map((c) => [c.n, c])), ep: { title: "Test case" }, dir: "none", REEL: "none", research: "", material: { documents: [], footage: footageList }, places: [] } };
};

test("the footage is registered as a format of 30 to 60 s, no aerial, cloned narration", () => {
  assert.equal(FORMATS.footage.name, "footage");
  assert.deepEqual(FORMATS.footage.seconds, [30, 60]);
  assert.equal(FORMATS.footage.aerialMax, 0);
  assert.equal(FORMATS.footage.clone, true);
  assert.deepEqual(FOOTAGE_RANK, ["bodycam", "dashcam", "interview", "court", "press"]);
});

test("press conferences only when nothing else: a source with one press and two bodycam clips yields bodycam pieces only", async () => {
  const list = [vclip("p1", { clipKind: "press", seconds: 14 }), vclip("b1", { seconds: 14 }), vclip("b2", { seconds: 14 })];
  const { prep } = mkFoot(list);
  const vs = await footage.variants(prep, footCtx(secsBy({}), heardClip("transcription", [7])));
  assert.equal(vs.length, 1);
  assert.equal(vs[0].key, "footage-src1");
  assert.deepEqual([...new Set(vs[0].pieces.map((p) => p.footageId))].sort(), ["lib-b1", "lib-b2"]);
  assert.match(vs.excluded.find((x) => x.id === "lib-p1").why, /press conference.*nothing else/);
  const plan = await footage.plan(prep, vs[0], footCtx(secsBy({}), heardClip("transcription", [7])));
  assert.ok(plan.items.filter((i) => i.kind === "audio").every((i) => i.footageId !== "lib-p1"));
  // With nothing else in the source, the press conferences are played.
  const only = mkFoot([vclip("p1", { clipKind: "press", seconds: 8 }), vclip("p2", { clipKind: "press", seconds: 8 }), vclip("p3", { clipKind: "press", seconds: 8 })]);
  const v2 = await footage.variants(only.prep, footCtx());
  assert.deepEqual([...new Set(v2[0].pieces.map((p) => p.footageId))].sort(), ["lib-p1", "lib-p2", "lib-p3"]);
});

test("no narration over people talking: no voice item overlaps an audio item, laid out as the build lays them", async () => {
  const { prep } = mkFoot([vclip("b1", { seconds: 14 }), vclip("b2", { seconds: 14 })]);
  const ctx = footCtx(secsBy({ 0: 5, 20: 5 }), heardClip("transcription", [7]));
  const [v] = await footage.variants(prep, ctx);
  const plan = await footage.plan(prep, v, ctx);
  assert.equal(plan.hold, undefined);
  let t = 0;
  const span = plan.items.map((it) => { const d = it.end - it.start, r = { kind: it.kind, a: t, b: t + d }; t += d; return r; });
  const aud = span.filter((x) => x.kind === "audio"), voc = span.filter((x) => x.kind === "voice");
  assert.ok(aud.length >= 3 && aud.length <= 4);
  for (const a of aud) for (const x of voc) assert.ok(x.b <= a.a || x.a >= a.b, "a voice item overlaps a piece of footage");
  assert.deepEqual(plan.items.map((i) => i.kind), ["voice", ...aud.map(() => "audio"), "voice"], "the hook first, the pieces together, the closing line last");
});

test("clipsIn: a clip is played only with a kind, agency or court tier, all three flags false, 4 s or more and a sound file", () => {
  const m = { footage: [vclip("ok"), vclip("court", { clipKind: "court", rights: "court" }), vclip("news", { rights: "news" }), vclip("rec", { clipKind: "recording" }), vclip("nokind", { clipKind: null }),
    vclip("dist", { distress: true }), vclip("unset", { child: null }), vclip("undef", { uncharged: undefined }), vclip("short", { seconds: 3.5 }), vclip("mute", { audioFile: null }),
    { id: "video1", kind: "video", seconds: 40, file: "x.mp4" }, { id: "audio1", kind: "audio", seconds: 40, file: "x.mp3" }] };
  const r = footageClips(m);
  assert.deepEqual([...r.sources.values()].flat().map((x) => x.f.id), ["lib-ok", "lib-court"]);
  const why = Object.fromEntries(r.refused.map((x) => [x.id, x.why]));
  assert.match(why["lib-news"], /news/);
  assert.match(why["lib-rec"], /recording clip/);
  assert.match(why["lib-nokind"], /kind/);
  assert.match(why["lib-dist"], /distress/);
  assert.match(why["lib-unset"], /not checked for distress, a child or an uncharged person/);
  assert.match(why["lib-undef"], /not checked/);
  assert.match(why["lib-short"], /4 s/);
  assert.match(why["lib-mute"], /sound file/);
  assert.equal(why.video1, undefined);
});

test("the flag gate is the tape's one: the same function says why, for both formats", () => {
  assert.equal(tapeMod.flagsWhy(vclip("a")), null);
  assert.match(tapeMod.flagsWhy(vclip("a", { child: true })), /a child/);
  assert.match(tapeMod.flagsWhy(vclip("a", { distress: null })), /not checked/);
  const t = tapeMod.recordingsIn({ footage: [vclip("a", { clipKind: "recording", child: null })] });
  assert.equal(t.refused[0].why, tapeMod.flagsWhy(vclip("a", { child: null })));
});

test("a source needs two clips, and three pieces with speech; each exclusion says why", async () => {
  const one = mkFoot([vclip("b1", { seconds: 10 })]);
  assert.match((await footage.variants(one.prep, footCtx())).none, /needs 2 or more/);
  const two = mkFoot([vclip("b1", { seconds: 10 }), vclip("b2", { seconds: 10 })]);
  assert.match((await footage.variants(two.prep, footCtx())).none, /2 usable pieces; a footage clip needs 3/);
  const other = mkFoot([vclip("b1", { sourceId: "A" }), vclip("b2", { sourceId: "A" }), vclip("b3", { sourceId: "A" }), vclip("c1", { sourceId: "B" }), vclip("c2", { sourceId: "B" }), vclip("c3", { sourceId: "B" })]);
  assert.deepEqual((await footage.variants(other.prep, footCtx())).map((v) => v.key), ["footage-a", "footage-b"]);
  assert.match((await footage.variants({ material: { footage: [] } }, footCtx())).none, /no released video/);
});

test("a clip whose captions fail is not used, and the pieces come from its listened-to words, never listened to twice", async () => {
  const { prep } = mkFoot([vclip("b1"), vclip("b2"), vclip("b3"), vclip("bad")]);
  const files = [];
  const cap = async (file, a, b) => { files.push(file); return file.includes("bad") ? { ok: false, words: [], mute: [], why: "the two passes heard \"Smith\" and \"Smyth\", which differ on a name" } : heardClip()(file, a, b); };
  const [v] = await footage.variants(prep, footCtx(null, cap));
  assert.deepEqual([...new Set(v.pieces.map((p) => p.footageId))].sort(), ["lib-b1", "lib-b2", "lib-b3"]);
  assert.match((await footage.variants(prep, footCtx(null, cap))).excluded.find((x) => x.id === "lib-bad").why, /its captions failed: the two passes heard/);
  assert.ok(files.every((f) => f.endsWith(".wav")), "the sound file is listened to, not the silent mp4");
});

test("piecesOf: a clip of 12 s or less is one piece; a longer one is cut at pauses into pieces of 4 to 12 s; words and mutes are on the piece's clock", () => {
  const words = talk(30, [8, 17, 25]);
  const p = piecesOf({ words, mute: [] }, 30);
  assert.ok(p.length >= 3);
  for (const x of p) assert.ok(x.end - x.start >= 4 && x.end - x.start <= 12, `${x.start}-${x.end}`);
  for (let i = 1; i < p.length; i++) assert.equal(p[i].start, p[i - 1].end, "pieces follow on from each other");
  for (const x of p) assert.ok(x.words[0].t < 1, "the first word of a piece is near its start");
  const gaps = words.filter((w, k) => k && w.t - words[k - 1].t >= 0.7);
  for (const x of p.slice(1)) assert.ok(gaps.some((g) => Math.abs(g.t - 0.1 - x.start) < 0.02), "cut in a pause, just before the word that follows it");
  const one = piecesOf({ words: talk(9), mute: [] }, 9);
  assert.deepEqual([one.length, one[0].start, one[0].end], [1, 0, 9]);
  assert.deepEqual(piecesOf({ words: talk(3), mute: [] }, 3), [], "under 4 s");
  assert.deepEqual(piecesOf({ words: talk(30), mute: [] }, 30), [], "a long clip with no pause has no place to cut");
  // A muted span (an address) moves with its piece; the only pause that lay inside it is not cut at.
  const m = [{ from: 9.5, to: 10.9, why: "address", i: 14, j: 16 }];
  const q = piecesOf({ words, mute: m }, 30);
  const inside = q.find((x) => x.mute.length);
  assert.ok(inside);
  assert.equal(+(inside.mute[0].from + inside.start).toFixed(2), 9.5);
  assert.ok(inside.mute[0].to <= inside.end - inside.start);
  const across = piecesOf({ words, mute: [{ from: 7.1, to: 10.9, why: "phone", i: 12, j: 16 }] }, 30);
  assert.deepEqual(across, [], "the one pause within reach of the first piece is inside a muted span, so there is no place to cut");
});

test("a plan keeps three or four pieces in 60 s with the two sentences, best kinds first, in the order they happened", async () => {
  const { prep } = mkFoot([vclip("b1", { seconds: 9 }), vclip("i1", { clipKind: "interview", seconds: 9 }), vclip("c1", { clipKind: "court", seconds: 9 }), vclip("d1", { clipKind: "dashcam", seconds: 9 }), vclip("b2", { seconds: 9 })]);
  const ids = (plan) => plan.items.filter((i) => i.kind === "audio").map((i) => i.footageId);
  const ctx = footCtx(secsBy({ 0: 7, 20: 7 }));
  const [v] = await footage.variants(prep, ctx);
  const four = await footage.plan(prep, v, ctx);
  assert.deepEqual(ids(four), ["lib-b1", "lib-i1", "lib-d1", "lib-b2"], "body camera, dash camera and the interview beat the court stream, which is left out; library order");
  assert.ok(lengthOfItems(four.items) <= 60);
  const three = await footage.plan(prep, v, footCtx(secsBy({ 0: 12, 20: 12 })));
  assert.deepEqual(ids(three), ["lib-b1", "lib-d1", "lib-b2"], "a fourth piece would run past 60 s");
  assert.match((await footage.plan(prep, v, footCtx(secsBy({ 0: 20, 20: 20 })))).hold, /1 piece fit in 60 s/);
});
const lengthOfItems = (items) => items.reduce((a, it) => a + (it.end - it.start) - 0.1, 0) + 3.9;

test("the audio items carry the captions' words and mutes, the piece's span and the agency's credit; nothing sets faces", async () => {
  const mute = [{ from: 1.2, to: 2.4, why: "address", i: 2, j: 3 }];
  const words = [{ w: "I", t: 0.2 }, { w: "[address removed]", t: 1.3 }, { w: "okay", t: 3.0 }, { w: "stop", t: 4.0 }, { w: "now", t: 5 }];
  const { prep } = mkFoot([vclip("b1", { seconds: 9 }), vclip("b2", { seconds: 9 }), vclip("b3", { seconds: 9 })]);
  const ctx = footCtx(secsBy({ 0: 4, 20: 4 }), async () => ({ ok: true, source: "agency-transcript", words, mute, why: "" }));
  const [v] = await footage.variants(prep, ctx);
  const plan = await footage.plan(prep, v, ctx);
  const rec = plan.items.find((i) => i.kind === "audio");
  assert.deepEqual(rec.capWords, words);
  assert.deepEqual(rec.mute, mute);
  assert.equal([rec.start, rec.end].join(), "0,9");
  assert.equal(rec.label, "Released video: Alpha County Sheriff, April 25, 2018");
  assert.equal(rec.onVideo, true);
  assert.doesNotMatch(JSON.stringify(plan.items), /"keep"/);
  assert.equal(plan.captionExtra, undefined, "an agency transcript needs no note");
  const two = await footage.plan(prep, (await footage.variants(prep, footCtx(secsBy({ 0: 4, 20: 4 }), async () => ({ ok: true, source: "transcription", words, mute: [], why: "" }))))[0], ctx);
  assert.match(two.captionExtra, /transcribed from it/);
  const ov = two.overlay(two.items.map((it, k) => ({ ...it, at: 0.08 + k * 5, dur: 5 })), { endAt: 25 });
  assert.equal(ov.labels.length, 3);
  assert.match(ov.labels[0].text, /^Captions transcribed from the recording$/);
});

test("the picture is the footage itself: the hook over the first piece, the closing line over the last, a take to every 3 s under them, no waveform", async () => {
  const { prep } = mkFoot([vclip("b1", { seconds: 10 }), vclip("b2", { seconds: 10 }), vclip("b3", { seconds: 10 })]);
  const ctx = footCtx(secsBy({ 0: 5, 20: 5 }));
  const [v] = await footage.variants(prep, ctx);
  const plan = await footage.plan(prep, v, ctx);
  const items = plan.items.map((it, k) => ({ ...it, at: k === 0 ? 0.08 : 0, dur: it.end - it.start }));
  let t = 0.08; for (const it of items) { it.at = +t.toFixed(3); t += it.dur; }
  const shots = plan.picture(items, { endAt: t });
  assert.ok(shots.every((s) => s.type === "footage" && s.dur > 0));
  assert.ok(shots.filter((s) => s.srcAt == null).every((s) => s.dur <= 3.01), "takes under the opener and closer, one to every 3 s; a piece is one shot of its own frames (R82 I6)");
  assert.deepEqual([...new Set(shots.filter((s) => s.item === "line1").map((s) => s.id))], ["lib-b1"]);
  assert.deepEqual([...new Set(shots.filter((s) => s.item === "line2").map((s) => s.id))], ["lib-b3"]);
  assert.deepEqual([...new Set(shots.filter((s) => s.item === "rec2").map((s) => s.id))], ["lib-b2"]);
  assert.equal(shots[0].a, 0);
  assert.ok(Math.abs(shots.reduce((a, s) => a + s.dur, 0) - t) < 0.01, "the shots cover the clip");
  assert.ok(plan.coverKinds.includes("footage"));
  assert.equal(plan.overlay(items, { endAt: t }).bigWave, undefined);
  assert.equal(buildMod.showsWave(items[1]), false, "a piece on its own video draws no waveform and keeps the video credit");
  assert.equal(buildMod.showsWave({ kind: "audio" }), true, "a tape's recording still does");
  assert.equal(buildMod.showsWave(items[0]), false);
});

test("a plan is held when a clip it was made from is no longer eligible, and when no sentence can open it", async () => {
  const list = [vclip("b1"), vclip("b2"), vclip("b3")];
  const { prep } = mkFoot(list);
  const [v] = await footage.variants(prep, footCtx());
  const flagged = mkFoot([vclip("b1"), vclip("b2", { distress: true }), vclip("b3")]);
  assert.match((await footage.plan(flagged.prep, v, footCtx())).hold, /lib-b2 is no longer one a footage clip may play/);
  const bare = { ...prep, cands: prep.cands.map((c) => ({ ...c, words: 3 })) };
  assert.match((await footage.plan(bare, v, footCtx())).hold, /no sentence of the script can open/);
});

test("faces: a library clip's footage item has no faces field, so every shot of it is blurred (R66); only an explicit keep is not", () => {
  const f = libraryFootage({ url: "u", rights: "agency", channel: "Alpha", id: "SRC1" }, { id: "x-1", label: "l", abs: "C:/lib/x-1.mp4", seconds: 9, kind: "bodycam" });
  assert.equal(f.faces, undefined);
  const calls = [];
  const run = (...a) => { calls.push(a); return { status: 0 }; };
  const out = facesBlurred({ ...f, id: "lib-x-1" }, join(tmpdir(), "cts-faces-none"), { run });
  assert.equal(calls.length, 1, "blurred");
  assert.notEqual(out.file, f.file);
  assert.equal(facesBlurred({ ...f, faces: "keep" }, tmpdir(), { run }).file, f.file);
});

test("libraryFootage carries its source and the sound file; a library clip's captions are read from the wav", async () => {
  const src = { id: "SRC1", url: "https://youtu.be/x", channel: "Idaho State Police", rights: "agency" };
  const f = libraryFootage(src, { id: "x-1", label: "l", abs: "C:/lib/x-1.mp4", audioAbs: "C:/lib/x-1.wav", seconds: 12, kind: "bodycam" });
  assert.equal(f.sourceId, "SRC1");
  assert.equal(f.audioFile, "C:/lib/x-1.wav");
  assert.equal(libraryFootage(src, { id: "y", abs: "C:/y.mp4", seconds: 3 }).audioFile, null);
  assert.equal(tapeMod.fileOf({}, f), "C:/lib/x-1.wav");
  assert.equal(tapeMod.fileOf({}, { ...f, audioFile: null }), "C:/lib/x-1.mp4");
});

test("the cutter's cap is one constant, and the hunt cuts what the cutter would: a 35 s pick is clamped to 30 s", async () => {
  assert.equal(footageLib.MAX_CLIP_S, 30);
  assert.equal(footageLib.clipSeconds(100, 135), 30);
  assert.equal(footageLib.clipSeconds(100, 112), 12);
  const pick = { in: 100, out: 135, kind: "bodycam", why: "x", distress: false, child: false, uncharged: false };
  assert.equal(huntMod.keepPick(pick), true, "35 s is a pick the model may make");
  const q = huntMod.clampPick(pick);
  assert.equal(q.out - q.in, footageLib.clipSeconds(pick.in, pick.out));
  assert.equal(q.out - q.in, 30);
  assert.equal(huntMod.clampPick({ ...pick, out: 112 }).out, 112, "a short pick is left alone");
  const table = { "https://www.youtube.com/@court": { office: "Alpha County Superior Court", linkedFrom: "https://alpha.gov", checked: "2026-12-14" } };
  const cuts = [];
  const deps = {
    readEpisode: () => ({ research: "Alpha County Superior Court heard it.", title: "Zebra", caseTitle: "Zebra", caseSlug: "zebra", slug: "zebra" }),
    listUploads: () => [{ id: "v1", title: "Zebra hearing", url: "u1" }],
    addSource: async () => ({ id: "v1" }), readCues: () => [{ t: 1, text: "x" }], picks: async () => [pick], aboutCase: async (label, ups) => ups.map((u) => u.id),
    cutClip: async (o) => { cuts.push(o); return { id: `${o.id}-${o.in}` }; },
  };
  await huntMod.huntEpisode("e1", { say: () => {}, deps, table });
  assert.equal(cuts.length, 1);
  assert.equal(cuts[0].out - cuts[0].in, 30, "the cut asked for is the cut made");
  assert.equal(cuts[0].in, 100);
});

// ---- Task 12: the update format and voiceLine ----------------------------------------------------------
import { readFileSync as readSrc } from "node:fs";
import { dirname as dirOf } from "node:path";
import { fileURLToPath as urlPath } from "node:url";
import updateFormat, * as updateMod from "./reel-real/formats/update.mjs";
import * as voiceMod from "./voice-line.mjs";
import { spoken as spokenForClone } from "./pronounce.mjs";

const HERE12 = dirOf(urlPath(import.meta.url));
const TODAY12 = "2026-12-14";
const row12 = (o = {}) => ({ id: 41, case_slug: "gabby-petito", happened_on: "2026-12-12", title: "A judge ruled on the motion", summary: "A judge ruled on the motion to suppress on Friday.", url: "https://www.courts.state.example.gov/filing.pdf", approved_at: "2026-12-13T15:00:00Z", ...o });

test("T12: an update older than 7 days is not eligible; one inside the week, approved, is", () => {
  assert.equal(updateMod.isEligible(row12({ happened_on: "2026-12-06" }), TODAY12), false, "8 days old");
  assert.equal(updateMod.isEligible(row12({ happened_on: "2026-12-07" }), TODAY12), true, "7 days old");
  assert.equal(updateMod.isEligible(row12({ happened_on: "2026-12-14" }), TODAY12), true, "today");
  assert.equal(updateMod.isEligible(row12({ happened_on: "2026-12-20" }), TODAY12), false, "a date that has not happened");
  assert.equal(updateMod.isEligible(row12({ approved_at: null }), TODAY12), false, "not approved");
});

test("T12: the variant is update-<id> only for an approved, in-week update whose case has this published episode", async () => {
  const prep = { ep: { status: "published", caseSlug: "gabby-petito" } };
  const rows = [row12(), row12({ id: 42, happened_on: "2026-11-01" }), row12({ id: 43, case_slug: "someone-else" }), row12({ id: 44, approved_at: null })];
  const vs = await updateFormat.variants(prep, { updates: rows, today: TODAY12 });
  assert.deepEqual(vs.map((v) => v.key), ["update-41"]);
  const none = await updateFormat.variants({ ep: { status: "draft", caseSlug: "gabby-petito" } }, { updates: rows, today: TODAY12 });
  assert.match(none.none, /not published/);
  const gone = await updateFormat.variants(prep, { updates: [rows[1]], today: TODAY12 });
  assert.ok(gone.none, "nothing eligible is a reason, not an empty list");
});

test("T12: the format is registered: 15 to 27 s, one aerial at most, cloned narration, built", async () => {
  assert.equal(FORMATS.update, updateFormat);
  assert.deepEqual(updateFormat.seconds, [15, 27]);
  assert.equal(updateFormat.aerialMax, 1);
  assert.equal(updateFormat.clone, true);
  assert.notDeepEqual(await updateFormat.variants({ ep: { status: "published", caseSlug: "x" } }, { updates: [], today: TODAY12 }), { none: "not built yet" });
});

test("T12: approvedUpdates reads cts_case_updates with the brief's select, through sb, and writes nothing", async () => {
  const calls = [];
  const rows = await updateMod.approvedUpdates("2026-12-07T00:00:00Z", { sb: async (path, opt) => { calls.push([path, opt]); return [row12()]; } });
  assert.equal(rows.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "cts_case_updates?select=id,case_slug,happened_on,title,summary,url,approved_at&status=eq.approved&approved_at=gte.2026-12-07T00:00:00.000Z");
  assert.equal(calls[0][1], undefined, "a plain GET: no method, body or header is passed");
});

test("T12: the clone and ASR argument lists are what episode-repair.mjs always built, and it builds them with these helpers", () => {
  const ep = { voice: { exaggeration: 0.6, cfg: 0.3 } };
  assert.deepEqual(voiceMod.cloneArgs({ ep, jsonl: "J.jsonl", outdir: "O", seed: 108 }),
    ["--ref", voiceMod.REFERENCE, "--jsonl", "J.jsonl", "--outdir", "O", "--exaggeration", "0.6", "--cfg", "0.3", "--seed", "108"]);
  assert.deepEqual(voiceMod.cloneArgs({ ep: {}, jsonl: "J", outdir: "O", seed: 7 }).slice(6),
    ["--exaggeration", "0.45", "--cfg", "0.5", "--seed", "7"], "the defaults are 0.45 and 0.5");
  assert.deepEqual(voiceMod.asrArgs("heard.json", ["a.wav", "b.wav"]), [join(voiceMod.STUDIO, "asr_words.py"), "--batch", "heard.json", "a.wav", "b.wav"]);
  assert.equal(voiceMod.VENV_PY, join(voiceMod.STUDIO, ".venv", "Scripts", "python.exe"));
  assert.equal(voiceMod.REFERENCE, join(voiceMod.STUDIO, "voice", "cory-reference.wav"));
  const src = readSrc(join(HERE12, "episode-repair.mjs"), "utf8");
  assert.match(src, /cloneArgs\(\{/);
  assert.match(src, /asrArgs\(/);
  assert.doesNotMatch(src, /"--exaggeration"/, "the argument list lives in one place");
  assert.doesNotMatch(src, /"--batch"/);
});

function fakeRun12(log, words) {
  return (cmd, args) => {
    log.push([cmd, args]);
    if (/tts_clone/.test(args[0])) {
      const out = args[args.indexOf("--outdir") + 1];
      mkdirSync(out, { recursive: true }); writeFileSync(join(out, "p000.wav"), "wav");
      log.jsonl = readSrc(args[args.indexOf("--jsonl") + 1], "utf8");
    } else {
      const f = args.slice(3); writeFileSync(args[2], JSON.stringify(Object.fromEntries(f.map((x) => [x, words]))));
    }
    return { status: 0, stdout: "", stderr: "" };
  };
}

test("T12: voiceLine runs the clone with the draft's voice settings, listens to the result, and returns its words", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "vl-")); const log = [];
  const words = [{ w: "Hello", s: 0.2, e: 0.5, p: 0.9 }];
  const out = join(tmp, "line.wav");
  const r = await voiceMod.voiceLine({ voice: { exaggeration: 0.5, cfg: 0.4 } }, "Hello there.", out, { seed: 108, run: fakeRun12(log, words), busy: () => "", lock: () => () => {}, sleep: async () => {} });
  assert.equal(r.file, out);
  assert.deepEqual(r.heard, words);
  assert.ok(existsSync(out));
  assert.equal(log.length, 2);
  assert.equal(log[0][0], voiceMod.VENV_PY);
  assert.equal(log[0][1][0], join(voiceMod.STUDIO, "tts_clone.py"));
  assert.deepEqual(log[0][1].slice(1, 3), ["--ref", voiceMod.REFERENCE]);
  assert.equal(log[0][1][log[0][1].indexOf("--seed") + 1], "108");
  assert.equal(log[0][1][log[0][1].indexOf("--exaggeration") + 1], "0.5");
  assert.deepEqual(JSON.parse(log.jsonl), { i: 0, text: spokenForClone("Hello there.") });
  assert.equal(log[1][0], "python");
  assert.deepEqual(log[1][1].slice(0, 2), voiceMod.asrArgs("x", []).slice(0, 2));
  rmSync(tmp, { recursive: true, force: true });
});

test("T12: voiceLine waits while anything else renders, holds the lock while it works, and gives up after the wait", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "vl-")); const log = [], events = [];
  let busyFor = 2;
  const common = { run: fakeRun12(log, []), sleep: async (ms) => { events.push(`sleep ${ms}`); } };
  await voiceMod.voiceLine({}, "Hi.", join(tmp, "a.wav"), { ...common, busy: () => (busyFor-- > 0 ? "tts_clone.py" : ""), lock: (what) => { events.push(`lock ${what}`); return () => events.push("release"); } });
  assert.deepEqual(events.map((e) => e.split(" ")[0]), ["sleep", "sleep", "lock", "release"], "two waits, then the lock, then it lets go");
  assert.equal(log.length, 2);
  await assert.rejects(voiceMod.voiceLine({}, "Hi.", join(tmp, "b.wav"), { ...common, busy: () => "episode-audit.mjs", lock: () => () => {}, maxWaitMs: 30000, pollMs: 10000 }), /still busy/);
  assert.equal(log.length, 2, "nothing rendered while busy");
  rmSync(tmp, { recursive: true, force: true });
});

// A prepared episode with one document, enough for the update's plan.
const doc12 = (id, over = {}) => ({ id, title: `Doc ${id}`, url: `https://www.courts.state.example.gov/${id}.pdf`, pages: 6, dir: `C:/x/${id}`, officeName: "State courts", wordsByPage: { 1: { words: [] }, 2: { words: [[0, 0, 5, 5, "The", 0, 0], [6, 0, 9, 5, "judge", 0, 0], [10, 0, 14, 5, "denied", 0, 0], [15, 0, 20, 5, "the", 0, 0], [21, 0, 30, 5, "motion", 0, 0], [31, 0, 34, 5, "to", 0, 0], [35, 0, 44, 5, "suppress", 0, 0], [45, 0, 49, 5, "on", 0, 0], [50, 0, 59, 5, "Friday", 0, 0]] } }, ...over });
const prep12 = (docs, cands = []) => ({ ep: { id: "e1", status: "published", caseSlug: "gabby-petito", title: "Gabby", voice: { exaggeration: 0.45, cfg: 0.5 } }, dir: join(tmpdir(), "x-never-written"), material: { documents: docs, footage: [] }, cands, byN: new Map(), places: [] });
const voiceOk12 = (text, secs = 6) => ({ voice: async (ep, t, wav) => ({ file: wav, heard: spokenForClone(t).split(/\s+/).map((w, i) => ({ w, s: 0.3 + i * 0.3, e: 0.5 + i * 0.3, p: 0.9 })) }), probe: () => secs, finish: async (file) => ({ file, dur: secs + 0.5, lead: 0.25 }), compare: undefined });

test("T12: a news URL is never shown: the picture is the episode's document, and an official one is shown when the episode holds it", async () => {
  const a = doc12("a"), b = doc12("b", { pages: 40 });
  const news = row12({ url: "https://www.cnn.com/x" });
  const pick = updateMod.pictureDoc(prep12([a, b], [{ docs: [{ doc: "a", page: 2, score: 0.9 }] }]), news);
  assert.equal(pick.doc.id, "a", "the strongest of the episode's documents: the one its script leans on");
  assert.equal(pick.own, false);
  assert.match(pick.why, /news|official/i);
  const own = updateMod.pictureDoc(prep12([a, b]), row12({ url: "https://www.courts.state.example.gov/b.pdf" }));
  assert.equal(own.doc.id, "b");
  assert.equal(own.own, true);
  const notHeld = updateMod.pictureDoc(prep12([a]), row12({ url: "https://www.courts.state.example.gov/other.pdf" }));
  assert.equal(notHeld.doc.id, "a", "an official source the episode never downloaded is not drawn: the strongest document stands in");
  assert.equal(notHeld.own, false);
  assert.equal(updateMod.pictureDoc(prep12([]), news), null);
  // Through the plan: the news URL appears nowhere in what is drawn.
  const plan = await updateFormat.plan(prep12([a]), { key: "update-41", row: news }, { today: TODAY12, ...voiceOk12(news.summary), say: () => {} });
  assert.ok(!plan.hold, plan.hold);
  assert.ok(!JSON.stringify(plan.items).includes("cnn.com"));
  const shots = plan.picture(plan.items.map((it, k) => ({ ...it, at: k ? 7 : 0.08, dur: it.dur ?? it.end - it.start })), { endAt: 16 });
  assert.ok(shots.every((s) => s.doc === "a" || s.type === "dark"), "every shot is the episode's document");
  assert.ok(!JSON.stringify(shots).includes("cnn.com"));
});

test("T12: the voiced sentence is the approved summary verbatim, else the title; the date is large; a short sentence gets a held beat, not more words", async () => {
  const r = row12({ summary: "  A judge ruled on the motion to suppress on Friday.  " });
  const seen = [];
  const d = voiceOk12("x");
  const plan = await updateFormat.plan(prep12([doc12("a")]), { key: "update-41", row: r }, { today: TODAY12, ...d, voice: async (ep, t, wav) => { seen.push(t); return d.voice(ep, t, wav); }, say: () => {} });
  assert.ok(!plan.hold, plan.hold);
  assert.deepEqual(seen, ["A judge ruled on the motion to suppress on Friday."]);
  const cam = plan.items.find((i) => i.kind === "camera");
  assert.equal(cam.text, "A judge ruled on the motion to suppress on Friday.");
  assert.equal(plan.items[0], cam);
  assert.ok(plan.items.some((i) => i.kind === "beat"), "6 s of speech is held over the page to reach 15 s");
  const total = plan.items.reduce((a, it) => a + (it.kind === "beat" ? it.dur : it.end - it.start) - 0.1, 0) + 3.9;
  assert.ok(total >= 15 && total <= 27, `${total}`);
  const ov = plan.overlay(plan.items.map((it, k) => ({ ...it, at: 0.08 + k * 6, dur: it.dur ?? it.end - it.start })), { endAt: 14 });
  assert.equal(ov.clockBig, true);
  assert.equal(ov.clock[0].text, "DEC 12");
  assert.equal(plan.captionExtra, "Case update dated December 12, 2026.");
  assert.equal(plan.carriesStatus, true, "the update is the clip's status; the episode's old one is not printed under it");
  const t = [];
  await updateFormat.plan(prep12([doc12("a")]), { key: "update-41", row: row12({ summary: "" }) }, { today: TODAY12, ...d, voice: async (ep, text, wav) => { t.push(text); return d.voice(ep, text, wav); }, say: () => {} });
  assert.deepEqual(t, ["A judge ruled on the motion"], "an empty summary voices the title");
});

test("T12: a plan is held, before anything is voiced, for an old update, no document, or no sentence", async () => {
  const never = { voice: async () => { throw new Error("voiced"); }, say: () => {}, today: TODAY12 };
  assert.match((await updateFormat.plan(prep12([doc12("a")]), { key: "update-41", row: row12({ happened_on: "2026-11-01" }) }, never)).hold, /older than 7 days|not eligible/);
  assert.match((await updateFormat.plan(prep12([]), { key: "update-41", row: row12() }, never)).hold, /document/);
  assert.match((await updateFormat.plan(prep12([doc12("a")]), { key: "update-41", row: row12({ summary: "", title: "" }) }, never)).hold, /sentence/);
  assert.match((await updateFormat.plan(prep12([doc12("a")]), { key: "update-41", row: row12({ summary: Array(70).fill("word").join(" ") + "." }) }, never)).hold, /too long/);
});

test("T12: a dry plan voices nothing", async () => {
  const plan = await updateFormat.plan(prep12([doc12("a")]), { key: "update-41", row: row12() }, { today: TODAY12, dry: true, voice: async () => { throw new Error("voiced"); }, say: () => {} });
  assert.ok(!plan.hold, plan.hold);
  assert.equal(plan.items[0].kind, "camera");
});

test("T12: voicing is audited: a confirmed finding re-voices on the next seed, up to three seeds, then holds; an unstable one passes", async () => {
  const seeds = [];
  const finding = { kind: "MISHEARD", text: "x", said: "suppress", heard: "supreme", seconds: [1, 2], pi: 0 };
  const base = { voice: async (ep, t, wav, o) => { seeds.push(o.seed); return { file: wav, heard: [] }; }, probe: () => 6, finish: async (f) => ({ file: f, dur: 6.5, lead: 0.25 }), say: () => {} };
  const kept = (n) => async () => ({ ran: true, kept: Array(n).fill(finding), dropped: n ? [] : [finding] });
  const ep = { id: "e1" };
  const hold = await updateMod.voiceUpdate(ep, "A judge ruled.", join(tmpdir(), "vu"), { ...base, compare: () => ({ findings: [finding] }), confirm: kept(1) });
  assert.equal(seeds.length, 3, "three seeds");
  assert.equal(new Set(seeds).size, 3, "each on a new seed");
  assert.match(hold.hold, /3 seeds|three/i);
  seeds.length = 0;
  const clean = await updateMod.voiceUpdate(ep, "A judge ruled.", join(tmpdir(), "vu"), { ...base, compare: () => ({ findings: [] }), confirm: async () => { throw new Error("no finding, no second listen"); } });
  assert.equal(seeds.length, 1);
  assert.ok(clean.file);
  seeds.length = 0;
  const unstable = await updateMod.voiceUpdate(ep, "A judge ruled.", join(tmpdir(), "vu"), { ...base, compare: () => ({ findings: [finding] }), confirm: kept(0) });
  assert.equal(seeds.length, 1, "a finding the second listen threw out does not hold or re-voice");
  assert.ok(unstable.file);
  seeds.length = 0;
  let n = 0;
  const second = await updateMod.voiceUpdate(ep, "A judge ruled.", join(tmpdir(), "vu"), { ...base, compare: () => ({ findings: n++ ? [] : [finding] }), confirm: kept(1) });
  assert.equal(seeds.length, 2);
  assert.ok(second.file);
});


test("T12: --updates builds each eligible update once, inserts it ahead of the queue, takes at most two a week, and posts nothing", async () => {
  const drafts = [{ id: "e1", caseSlug: "gabby-petito", status: "published", publishDate: "2026-09-07", clips: [] }, { id: "e2", caseSlug: "amanda-knox", status: "published", publishDate: "2026-09-08", clips: [] }, { id: "e3", caseSlug: "steven-avery", status: "published", publishDate: "2026-09-09", clips: [] }];
  const rows = [row12({ id: 1 }), row12({ id: 2, case_slug: "amanda-knox" }), row12({ id: 3, case_slug: "steven-avery" })];
  const made = [], inserted = [];
  const ready = (id, key) => ({ ok: true, id, key, built: true, clean: true, ready: true, clip: "x", hook: "h", seconds: 18 });
  const r = await updateMod.buildUpdates({
    today: TODAY12, fetchRows: async () => rows, listDrafts: () => drafts,
    queue: () => ({ slots: [] }), clipInfo: (id, key) => ({ draft: id, key, format: "update", path: `${id}/clips/${key}`, caseSlug: "gabby-petito", hook: "h", coverKind: "document", coverStyle: "a", centre: "doc:a" }),
    make: async (fmt, id, o) => { made.push([fmt, id, o.key]); return ready(id, o.key); },
    insert: (clip) => inserted.push(clip), say: () => {},
  });
  assert.deepEqual(made.map((m) => m[2]).sort(), ["update-1", "update-2"], "two a week, a third case that week is not taken");
  assert.equal(inserted.length, 2);
  assert.equal(r.deferred.length, 1);
  assert.match(r.deferred[0].why, /two/);
  // Already built and queued: nothing is built or inserted again.
  made.length = 0; inserted.length = 0;
  const q = { slots: [{ date: "2026-12-15", status: "queued", draft: "e1", key: "update-1", format: "update" }] };
  const again = await updateMod.buildUpdates({ today: TODAY12, fetchRows: async () => [rows[0]], listDrafts: () => [{ ...drafts[0], clips: [{ key: "update-1", status: "built" }] }], queue: () => q, clipInfo: () => ({}), make: async () => { throw new Error("rebuilt"); }, insert: () => inserted.push(1), say: () => {}, isReady: () => true });
  assert.equal(made.length + inserted.length, 0);
  assert.equal(again.built.length, 0);
  // A held update stays held and is reported, not retried.
  const held = await updateMod.buildUpdates({ today: TODAY12, fetchRows: async () => [rows[0]], listDrafts: () => [{ ...drafts[0], clips: [{ key: "update-1", status: "held", held: "why" }] }], queue: () => ({ slots: [] }), clipInfo: () => ({}), make: async () => { throw new Error("retried"); }, insert: () => inserted.push(1), say: () => {} });
  assert.equal(held.held.length, 1);
  // The real insertUpdate puts it on the first open day from tomorrow.
  const out = insertUpdate({ slots: [] }, { draft: "e1", key: "update-1", caseSlug: "gabby-petito", path: "e1/clips/update-1" }, TODAY12);
  assert.equal(out.slots[0].date, "2026-12-15");
  assert.equal(out.slots[0].format, "update");
});

test("R76: six rows for one event give one variant, the latest approved; a second event on the case the same week is not taken", async () => {
  const six = [1, 2, 3, 4, 5, 6].map((i) => row12({ id: 100 + i, case_slug: "kohberger-trial", happened_on: "2026-12-10", approved_at: `2026-12-1${i < 5 ? 1 : 2}T0${i}:00:00Z` }));
  const prep = { ep: { status: "published", caseSlug: "kohberger-trial" } };
  const vs = await updateFormat.variants(prep, { updates: six, today: TODAY12 });
  assert.deepEqual(vs.map((v) => v.key), ["update-106"], "the latest approved");
  // An alias and its survivor are one case.
  assert.equal(updateMod.onePerEvent([row12({ id: 1, case_slug: "murders-in-moscow" }), row12({ id: 2, case_slug: "kohberger-trial", approved_at: "2026-12-14T00:00:00Z" })]).length, 1);
  const two = await updateFormat.variants(prep, { updates: [...six, row12({ id: 200, case_slug: "kohberger-trial", happened_on: "2026-12-12" })], today: TODAY12 });
  assert.equal(two.length, 2, "two events are two variants; --updates takes one of them");
  const drafts = [{ id: "k1", caseSlug: "kohberger-trial", status: "published", publishDate: "2026-11-30", clips: [] }];
  const made = [];
  const r = await updateMod.buildUpdates({ today: TODAY12, fetchRows: async () => [...six, row12({ id: 200, case_slug: "kohberger-trial", happened_on: "2026-12-12" })], listDrafts: () => drafts, queue: () => ({ slots: [] }), clipInfo: () => ({}),
    make: async (f, id, o) => { made.push(o.key); return { ready: true }; }, insert: () => {}, say: () => {} });
  assert.deepEqual(made, ["update-200"], "the newer event; the other waits");
  assert.equal(r.deferred.length, 1);
  assert.match(r.deferred[0].why, /per case/);
  // A case with an update already queued this week waits.
  const q = { slots: [{ date: "2026-12-15", status: "queued", draft: "k1", key: "update-9", format: "update", case: "kohberger-trial" }] };
  made.length = 0;
  await updateMod.buildUpdates({ today: TODAY12, fetchRows: async () => [six[0]], listDrafts: () => drafts, queue: () => q, clipInfo: () => ({}), make: async (f, id, o) => { made.push(o.key); return { ready: true }; }, insert: () => {}, say: () => {} });
  assert.deepEqual(made, []);
});

import { showsOf } from "./reel-real/shows.mjs";
test("R77: documents are the court record only when every document credit names a court", () => {
  const none = [];
  assert.deepEqual(showsOf(none, ["Opinion. Utah Supreme Court", "Order. Ada County District Court"]), ["the court record itself"]);
  assert.deepEqual(showsOf(none, ["City Of Moab: Independent Review. moabcity.gov"]), ["the documents themselves"]);
  assert.deepEqual(showsOf(none, ["The Zodiac Killer. Federal Bureau of Investigation"]), ["the documents themselves"]);
  assert.deepEqual(showsOf(none, ["Opinion. Utah Supreme Court", "Review. City of Moab"]), ["the documents themselves"], "a mix");
  assert.deepEqual(showsOf(none, ["Video: Moab Police", "Imagery: USGS / USDA NAIP"]), ["footage and audio released by the investigators", "the place from public aerial imagery"]);
  const src = (f) => readSrc(join(HERE12, f), "utf8");
  assert.match(src("episode-clip.mjs"), /showsOf\(items, res\.credits, material\?\.footage \|\| \[\]\)/);
  assert.match(src("episode-reel-real.mjs"), /showsOf\(items, res\.credits, material\?\.footage \|\| \[\]\)/);
  assert.doesNotMatch(src("episode-reel-real.mjs") + src("episode-clip.mjs"), /"the court record itself"/);
});

// ---- Task 13: format 8, on camera -------------------------------------------------------------------------
import cameraFormat, { cameraScript, locateReading, cutReading, askCory, NO_ROUTE } from "./reel-real/formats/camera.mjs";
import { notifyCoryPhoto } from "./notify-cory.mjs";
import { cameraStep } from "./clips-step.mjs";
import { readFileSync as readCam } from "node:fs";

const CAM_THING = ["a muddy boot print", "a torn glove", "a brass key", "a blue tarp", "a cracked phone", "a bent shovel", "a wet receipt"];
const camText = (n) => `Detectives found ${CAM_THING[n % 7]} number ${n} beside the locked shed on King Road.`;
function camPrep(over = {}) {
  const cands = Array.from({ length: 30 }, (_, n) => ({ n, words: 15, text: camText(n), docs: n === 12 ? [{ doc: "d1", page: 3, from: 40, to: 52, score: 0.9, distinctive: 3 }] : n === 13 ? [{ doc: "d1", page: 3, from: 60, to: 70, score: 0.7, distinctive: 2 }] : [], footage: [], places: [], material: n === 12 || n === 13, status: false, question: false }));
  cands[29] = { ...cands[29], text: "Smith has pleaded not guilty and is awaiting trial in Ada County.", status: true, words: 12 };
  return { id: "cam-ep", dir: "none", cands, byN: new Map(cands.map((c) => [c.n, c])), ep: { title: "The King Road case", clips: [] }, material: { documents: [{ id: "d1", title: "Probable cause affidavit", officeName: "Ada County", url: "https://example.gov/aff.pdf" }] }, ...over };
}

test("cameraScript ends on the status sentence and opens on a cold-reading line", () => {
  const r = cameraScript(camPrep());
  assert.ok(!r.hold, r.hold);
  assert.ok(r.sentences.length >= 3 && r.sentences.length <= 5, `${r.sentences.length} sentences`);
  assert.equal(r.sentences[r.sentences.length - 1].n, 29, "the status sentence is last");
  assert.equal(r.sentences[0].n, 12, "the strongest document line opens");
  assert.deepEqual(r.page, { doc: "d1", page: 3, from: 40, to: 52 });
  assert.ok(!/^(that|this|it|he|she|they|but|and|so)\b/i.test(r.sentences[0].text), "reads cold");
  const ns = r.sentences.map((c) => c.n);
  assert.deepEqual(ns, [...ns].sort((a, b) => a - b), "story order, status last");
  const words = r.sentences.reduce((a, c) => a + c.words, 0);
  assert.ok(words >= 48 && words <= 85, `${words} words`);
});

test("cameraScript opens on the series part 1 hook when the episode has one, and holds when no sentence has a document behind it", () => {
  const prep = camPrep();
  prep.cands[20] = { ...prep.cands[20], docs: [{ doc: "d1", page: 5, from: 1, to: 9, score: 0.5, distinctive: 1 }], material: true };
  prep.byN.set(20, prep.cands[20]);
  prep.ep.clips = [{ key: "series-1", hook: "Detectives found a wet receipt number 20 beside the locked shed..." }];
  const r = cameraScript(prep);
  assert.equal(r.sentences[0].n, 20, "the series hook wins over a stronger page");
  assert.deepEqual(r.page, { doc: "d1", page: 5, from: 1, to: 9 });
  const bare = camPrep();
  bare.cands.forEach((c) => { c.docs = []; });
  assert.match(cameraScript(bare).hold, /document/);
});

const said = (text, t0 = 0, step = 0.4) => text.split(/\s+/).map((w, i) => ({ w, s: +(t0 + i * step).toFixed(2), e: +(t0 + i * step + 0.3).toFixed(2) }));
const S = (n, text) => ({ n, text });

test("a changed number in Cory's reading holds the clip", () => {
  const r = locateReading([S(1, "Police say four people were found dead at the house on King Road.")], said("Police say five people were found dead at the house on King Road."));
  assert.match(r.hold, /five/);
  assert.match(r.hold, /sentence 1/);
  assert.match(locateReading([S(1, "Four people were found dead at the house on King Road.")], said("Five people were found dead at the house on King Road.")).hold, /five/i);
});

test("a dropped not, or a changed name, holds the clip; a changed small word does not", () => {
  assert.match(locateReading([S(1, "Smith has not been charged with any crime in the case.")], said("Smith has been charged with any crime in the case.")).hold, /not/);
  assert.match(locateReading([S(1, "Officers spoke to Daniel Reyes outside the house on King Road.")], said("Officers spoke to David Reyes outside the house on King Road.")).hold, /Daniel|David/);
  const ok = locateReading([S(1, "Officers spoke to Daniel Reyes outside the house on King Road.")], said("Officers spoke to Daniel Reyes outside of the house on King Road."));
  assert.ok(ok.spans, ok.hold);
});

test("a sentence that is not in the recording holds it", () => {
  const r = locateReading([S(1, "Detectives found a muddy boot print beside the locked shed.")], said("Thanks for watching and see you next week everyone."));
  assert.match(r.hold, /not in the recording/);
});

test("restarts and filler between sentences are cut: the last full take of each sentence is the one used", () => {
  const one = "Detectives found a muddy boot print beside the locked shed on King Road.";
  const two = "Smith has pleaded not guilty and is awaiting trial in Ada County.";
  // um, a false start, the full take, a breath and an um, the second sentence once.
  const heard = [...said("um", 0, 0.4), ...said("Detectives found a muddy", 1, 0.4), ...said(one, 4, 0.4), ...said("okay um", 8, 0.4), ...said(two, 10, 0.4)];
  const located = locateReading([S(1, one), S(2, two)], heard);
  assert.ok(located.spans, located.hold);
  const [a, b] = located.spans;
  assert.equal(heard[a.i].s, 4, "the full take, not the false start at 1 s");
  assert.equal(heard[b.i].s, 10);
  const cuts = cutReading(located.spans, heard, "x.mp4", (f, t0, t1) => [{ t: t0, db: -20 }, { t: (t0 + t1) / 2, db: -50 }, { t: t1, db: -30 }]);
  assert.ok(cuts[0].start >= 3.2 && cuts[0].start < 4, `starts in the pause before the full take (${cuts[0].start})`);
  assert.ok(cuts[0].end > heard[a.j].e && cuts[0].end < 10, `ends in the pause after it (${cuts[0].end})`);
  assert.ok(cuts[1].start > cuts[0].end - 0.001 && cuts[1].start < 10, "the filler between them is in neither piece");
  assert.ok(cuts[0].words[0].s >= 0.2 && cuts[0].words[0].s < 1.0, "words are timed from the cut");
});

function camDir(files) {
  const d = mkdtempSync(join(tmpdir(), "oncam-"));
  for (const f of files) writeFileSync(join(d, f), "x");
  return d;
}

test("camera variants: no route and no video is a none; each video is a variant named for its file", async () => {
  assert.equal(cameraFormat.name, "camera");
  assert.deepEqual([cameraFormat.seconds, cameraFormat.aerialMax, cameraFormat.clone], [[20, 42], 0, false]);
  assert.equal(NO_ROUTE, "no route for Cory's video yet");
  // The real folder for an id that has none.
  assert.deepEqual(await cameraFormat.variants({ id: "no-such-episode-for-camera" }), { none: NO_ROUTE });
  assert.deepEqual(await cameraFormat.variants({}), { none: NO_ROUTE });
  const empty = camDir(["notes.txt"]);
  assert.deepEqual(await cameraFormat.variants(camPrep(), { cameraDir: empty }), { none: NO_ROUTE });
  const d = camDir(["Cory Take 2.MOV", "a.mp4", "readme.md"]);
  const vs = await cameraFormat.variants(camPrep(), { cameraDir: d });
  assert.deepEqual(vs.map((v) => v.key), ["camera-a", "camera-cory-take-2"]);
  assert.ok(vs.every((v) => /^[a-z0-9][a-z0-9-]*$/.test(v.key) && existsSync(v.file)));
  rmSync(empty, { recursive: true, force: true }); rmSync(d, { recursive: true, force: true });
});

test("camera plan: one camera item per sentence, the document under each, the status narrated; a changed number holds", async () => {
  const prep = camPrep();
  const script = cameraScript(prep);
  const dir = camDir(["a.mp4"]);
  const text = script.sentences.map((c) => c.text);
  let t = 1;
  const heard = text.flatMap((x) => { const w = said(x, t); t = w[w.length - 1].e + 1.5; return w; });
  const ctx = { cameraDir: dir, asr: async () => heard, levels: (f, a, b) => [{ t: (a + b) / 2, db: -40 }], say: () => {} };
  const variant = { key: "camera-a", file: join(dir, "a.mp4") };
  const plan = await cameraFormat.plan(prep, variant, ctx);
  assert.ok(plan.items, plan.hold);
  assert.equal(plan.items.length, script.sentences.length);
  for (const it of plan.items) { assert.equal(it.kind, "camera"); assert.equal(it.src, variant.file); assert.ok(it.end > it.start); assert.equal(it.bottom.type, "doc"); assert.equal(it.bottom.doc, "d1"); }
  assert.deepEqual(plan.items[0].bottom.hl, [[40, 52]], "the opener's line is highlighted");
  assert.deepEqual(plan.items[1].bottom.hl, [[60, 70]], "a sentence the same page bears out has its own line");
  assert.deepEqual(plan.items[plan.items.length - 1].bottom.hl, [], "a sentence the page does not bear out is shown with nothing highlighted");
  assert.ok(plan.items[plan.items.length - 1].cand.status);
  assert.deepEqual(plan.coverKinds, ["camera"]);
  assert.equal(plan.items[0].text, script.sentences[0].text);
  // The same reading with one number changed is held with the word he said.
  const wrong = heard.map((h) => (h.w === "12" ? { ...h, w: "13" } : h));
  const hold = await cameraFormat.plan(prep, variant, { ...ctx, asr: async () => wrong });
  assert.match(hold.hold, /13/);
  // A transcription that fails is a hold, not a crash.
  assert.match((await cameraFormat.plan(prep, variant, { ...ctx, asr: async () => { throw new Error("no python"); } })).hold, /transcribed/);
  rmSync(dir, { recursive: true, force: true });
});

test("camera plan checks the sentences Cory was sent, and holds when the script changed after", async () => {
  const prep = camPrep();
  const script = cameraScript(prep);
  const dir = camDir(["a.mp4"]);
  writeFileSync(join(dir, "script.json"), JSON.stringify({ page: script.page, sentences: script.sentences.map((c) => ({ n: c.n, text: c.text })) }));
  const variant = { key: "camera-a", file: join(dir, "a.mp4") };
  const dry = await cameraFormat.plan(prep, variant, { cameraDir: dir, dry: true });
  assert.equal(dry.items.length, script.sentences.length, "a dry plan needs no recording");
  prep.byN.set(12, { ...prep.byN.get(12), text: "Detectives found a different boot print beside the shed." });
  assert.match((await cameraFormat.plan(prep, variant, { cameraDir: dir, dry: true })).hold, /changed after it was sent/);
  rmSync(dir, { recursive: true, force: true });
});

test("notifyCoryPhoto sends the caption and the page's address over the text transport; no address, the caption alone", async () => {
  const sent = [];
  assert.equal(await notifyCoryPhoto("page3.png", "Affidavit, page 3", { url: "https://example.gov/a.pdf#page=3", send: async (t) => { sent.push(t); return true; }, log: () => {} }), true);
  assert.deepEqual(sent, ["Affidavit, page 3\nhttps://example.gov/a.pdf#page=3"]);
  await notifyCoryPhoto("page3.png", "Affidavit, page 3", { send: async (t) => { sent.push(t); return false; }, log: () => {} });
  assert.equal(sent[1], "Affidavit, page 3");
});

test("askCory sends the sentences, then the page, and saves what it sent; never twice, never without a route", async () => {
  const prep = camPrep();
  const dir = mkdtempSync(join(tmpdir(), "ask-"));
  const texts = [], photos = [], log = [];
  const deps = { dir, say: (m) => log.push(m), prepare: async () => prep, notify: async (t) => { texts.push(t); return true; }, notifyPhoto: async (f, c, o) => { photos.push([f, c, o]); return true; }, pageImage: async () => "page3.png" };
  // No route for the reply: nothing is sent.
  assert.deepEqual(await askCory("cam-ep", { ...deps, route: false }), { sent: false, why: NO_ROUTE });
  assert.equal(texts.length, 0);
  assert.deepEqual(await askCory("cam-ep", { ...deps, route: true }), { sent: true });
  assert.equal(texts.length, 1);
  const script = cameraScript(prep);
  for (const c of script.sentences) assert.ok(texts[0].includes(c.text), c.text);
  assert.match(texts[0], /Probable cause affidavit, page 3/);
  assert.doesNotMatch(texts[0], /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u, "no emojis");
  assert.deepEqual(photos, [["page3.png", "Probable cause affidavit, page 3. Ada County", { url: "https://example.gov/aff.pdf#page=3" }]]);
  const saved = JSON.parse(readCam(join(dir, "script.json"), "utf8"));
  assert.deepEqual(saved.sentences.map((s) => s.n), script.sentences.map((c) => c.n));
  assert.equal((await askCory("cam-ep", { ...deps, route: true })).why, "already asked");
  assert.equal(texts.length, 1);
  rmSync(dir, { recursive: true, force: true });
});

test("askCory: a failed send, a failed page and a script with nothing to read never throw, and a failed text leaves nothing saved", async () => {
  const prep = camPrep();
  const mk = () => mkdtempSync(join(tmpdir(), "ask-"));
  const base = { route: true, say: () => {}, prepare: async () => prep, pageImage: async () => "p.png" };
  const d1 = mk();
  assert.equal((await askCory("x", { ...base, dir: d1, notify: async () => false, notifyPhoto: async () => true })).sent, false);
  assert.equal(existsSync(join(d1, "script.json")), false, "so the next run asks again");
  const d2 = mk();
  assert.equal((await askCory("x", { ...base, dir: d2, notify: async () => { throw new Error("relay down"); }, notifyPhoto: async () => true })).sent, false);
  const d3 = mk();
  assert.equal((await askCory("x", { ...base, dir: d3, notify: async () => true, notifyPhoto: async () => { throw new Error("no photo"); } })).sent, true, "the text went; the page is a log line");
  const d4 = mk();
  const bare = camPrep(); bare.cands.forEach((c) => { c.docs = []; });
  const r = await askCory("x", { ...base, dir: d4, prepare: async () => bare, notify: async () => { throw new Error("must not send"); } });
  assert.equal(r.sent, false);
  assert.match(r.why, /document/);
  for (const d of [d1, d2, d3, d4]) rmSync(d, { recursive: true, force: true });
});

test("cameraStep (the weekly job's guard) never throws: a module that will not load, a throwing ask, a throwing send", async () => {
  const log = [];
  const say = (m) => log.push(m);
  assert.equal(await cameraStep("ep", { say, importer: async () => { throw new Error("syntax error in camera.mjs"); } }), false);
  assert.match(log[0], /syntax error/);
  assert.equal(await cameraStep("ep", { say, importer: async () => ({ askCory: async () => { throw new Error("boom"); } }) }), false);
  const dir = mkdtempSync(join(tmpdir(), "ask-"));
  assert.equal(await cameraStep("cam-ep", { say, route: true, dir, prepare: async () => camPrep(), notify: async () => { throw new Error("relay down"); }, notifyPhoto: async () => true, pageImage: async () => "p.png" }), false);
  assert.equal(await cameraStep("cam-ep", { say, route: true, dir, prepare: async () => camPrep(), notify: async () => true, notifyPhoto: async () => true, pageImage: async () => "p.png" }), true);
  // Not sent without a route: the weekly job's real call sends nothing today.
  assert.equal(await cameraStep("cam-ep", { say }), false);
  rmSync(dir, { recursive: true, force: true });
  // The weekly job calls it only after a publish, through this guard.
  const w = readCam(join(HERE12, "episode-weekly.mjs"), "utf8");
  assert.match(w, /if \(pub\) await cameraAsk\(draft\.id\)/);
  assert.match(w, /cameraStep\(id\)/);
});

/* ---------------------------------------------------- R82: the final review's fixes */
import { reelReady as reelReadyR82, REEL_RULES } from "./reel-real/gate.mjs";
import { buildPool as buildPoolR82 } from "./clips-plan.mjs";
import { todaysItems as todaysR82 } from "./clips-post.mjs";
import { mondayMessage as mondayR82, buildWeek as buildWeekR82 } from "./clips-week.mjs";
import { readFileSync as readR82 } from "node:fs";
const SRC82 = (f) => readR82(join(import.meta.dirname, f), "utf8");

// A draft with a weekly reel built 2026-12-12T06:00Z and audited clean half an hour later.
function reelDraft82(root, id, R = {}, ep = {}) {
  const dir = join(root, id);
  mkdirSync(join(dir, "reel-real"), { recursive: true });
  const file = join(dir, "reel-real", "reel.mp4");
  writeFileSync(file, "x");
  writeFileSync(join(dir, "reel-real", "caption.txt"), `caption of ${id}\n`);
  writeOpening(join(dir, "reel-real"));
  const t = new Date("2026-12-12T06:00:00Z");
  utimesSync(file, t, t);
  writeFileSync(join(dir, "episode.json"), JSON.stringify({ id, slug: id, title: id, caseSlug: `c-${id}`, publishDate: "2026-12-01", ...ep,
    reelReal: { status: "built", reel: "reel-real/reel.mp4", builtAt: "2026-12-12T06:00:00Z", audit: { at: "2026-12-12T06:30:00Z", clean: true }, ...R } }));
  return dir;
}
const epOf82 = (dir) => JSON.parse(readR82(join(dir, "episode.json"), "utf8"));

test("R82 C1: reelReady fails a reel built before the episode's audio was last audited, by builtAt or else the file's time", () => {
  const root = mkdtempSync(join(tmpdir(), "c1-"));
  try {
    const ok = reelDraft82(root, "e-ok", { rules: REEL_RULES }, { audioAudit: { at: "2026-12-11T00:00:00Z" } });
    assert.equal(reelReadyR82(ok, epOf82(ok)).ok, true);
    const stale = reelDraft82(root, "e-stale", { rules: REEL_RULES }, { audioAudit: { at: "2026-12-13T03:39:00Z" } });
    const r = reelReadyR82(stale, epOf82(stale));
    assert.equal(r.ok, false);
    assert.match(r.reason, /built before the episode's audio was last audited/);
    const noStamp = reelDraft82(root, "e-nostamp", { builtAt: undefined }, { audioAudit: { at: "2026-12-13T03:39:00Z" } });
    assert.equal(reelReadyR82(noStamp, epOf82(noStamp)).ok, false, "with no builtAt the reel file's time is the build time");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("R82 C1: buildPool takes a reel only at the current rules version and lists the rest with the reason", () => {
  const root = mkdtempSync(join(tmpdir(), "c1pool-"));
  try {
    reelDraft82(root, "e-old");
    reelDraft82(root, "e-new", { rules: REEL_RULES });
    reelDraft82(root, "e-stale", { rules: REEL_RULES }, { audioAudit: { at: "2026-12-13T03:39:00Z" } });
    reelDraft82(root, "e-posted", {}, {});
    const { pool, excluded } = buildPoolR82(root, { today: "2026-12-14", posted: ["e-posted"] });
    assert.deepEqual(pool.filter((c) => c.key === "reel").map((c) => c.draft), ["e-new"]);
    const why = Object.fromEntries((excluded || []).map((x) => [x.id, x.reason]));
    assert.equal(REEL_RULES, 2);
    assert.equal(why["e-old"], "built before blur-by-default and the caption rule; rebuild with episode-reel-real.mjs");
    assert.match(why["e-stale"], /audio was last audited/);
    assert.equal(why["e-posted"], undefined, "a reel already posted is not listed");
    assert.equal(why["e-new"], undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("R82 C1: the posting helper refuses a reel slot built under older rules", () => {
  const root = mkdtempSync(join(tmpdir(), "c1post-"));
  try {
    reelDraft82(root, "e-old");
    reelDraft82(root, "e-new", { rules: REEL_RULES });
    const slot = (draft) => ({ date: "2026-12-14", at: "2026-12-15T00:00:00Z", status: "queued", draft, key: "reel", format: "episode", case: `c-${draft}` });
    const [old] = todaysR82({ slots: [slot("e-old")] }, { today: "2026-12-14", draftsDir: root });
    assert.equal(old.ready, false);
    assert.match(old.reason, /built before blur-by-default and the caption rule; rebuild with episode-reel-real\.mjs/);
    const [fresh] = todaysR82({ slots: [slot("e-new")] }, { today: "2026-12-14", draftsDir: root });
    assert.equal(fresh.ready, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("R82 C1: the Monday message and the dry run list the reels left out, with the reason", async () => {
  const slots = slotsFrom("2026-12-14", 14).map((s) => ({ ...s, status: "queued", format: "clock", case: "case-x" }));
  const excluded = [{ id: "e-old", title: "Petito", reason: "built before blur-by-default and the caption rule; rebuild with episode-reel-real.mjs" }];
  const text = mondayR82({ today: "2026-12-14", queue: { slots }, excluded });
  assert.match(text, /Petito/);
  assert.match(text, /built before blur-by-default and the caption rule; rebuild with episode-reel-real\.mjs/);
  const dir = mkdtempSync(join(tmpdir(), "c1dry-"));
  const said = [];
  await buildWeekR82({ today: "2026-12-14", dry: true, say: (m) => said.push(m), queueFile: join(dir, "q.json"), readPool: () => ({ pool: [], episodes: [], excluded }), readStale: () => new Map(), views: {} });
  assert.ok(said.some((l) => /Petito/.test(l) && /rebuild with episode-reel-real\.mjs/.test(l)), said.join("\n"));
  rmSync(dir, { recursive: true, force: true });
  // makeReel records the rules a reel was built under.
  assert.match(SRC82("episode-reel-real.mjs"), /rules: REEL_RULES/);
});

import { markSlot as markR82, writeViewsFrom as viewsR82 } from "./clips-post.mjs";
import { readQueue as readQueueR82 } from "./clips-plan.mjs";

test("R82 I1: posted never loses an id: the views refresh adds what it scraped to what was there", () => {
  const dir = mkdtempSync(join(tmpdir(), "i1-"));
  const viewsFile = join(dir, "views.json");
  try {
    writeFileSync(viewsFile, JSON.stringify({ views: { a: 1 }, posted: ["old", "e-a"] }));
    viewsR82({ views: { a: 2 }, posted: ["e-a", "e-b"] }, { viewsFile, today: "2026-12-21" });
    assert.deepEqual(JSON.parse(readR82(viewsFile, "utf8")).posted, ["old", "e-a", "e-b"]);
    viewsR82({ views: { a: 3 }, posted: [] }, { viewsFile, today: "2026-12-28" });
    assert.deepEqual(JSON.parse(readR82(viewsFile, "utf8")).posted, ["old", "e-a", "e-b"], "a scrape that could match none of them removes none");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("R82 I2: mark will not write failed: over a posted link unless --force is given", () => {
  const dir = mkdtempSync(join(tmpdir(), "i2-"));
  const queueFile = join(dir, "q.json"), viewsFile = join(dir, "v.json");
  try {
    writeFileSync(queueFile, JSON.stringify({ slots: [{ date: "2026-12-14", status: "posted", draft: "e", key: "tape-1", tiktok: "https://www.tiktok.com/@crimetimesnacks/video/1", instagram: "failed:window minimized" }] }));
    assert.throws(() => markR82("2026-12-14", { tiktok: "failed:not in the list" }, { queueFile, viewsFile }), /tiktok already has https:\/\/www\.tiktok\.com\/@crimetimesnacks\/video\/1.*--force/);
    assert.equal(readQueueR82(queueFile).slots[0].tiktok, "https://www.tiktok.com/@crimetimesnacks/video/1", "the link stays");
    // A failure over a failure, and a link over a failure, need nothing.
    markR82("2026-12-14", { instagram: "failed:upload timed out" }, { queueFile, viewsFile });
    markR82("2026-12-14", { instagram: "https://www.instagram.com/reel/x/" }, { queueFile, viewsFile });
    assert.throws(() => markR82("2026-12-14", { instagram: "failed:x" }, { queueFile, viewsFile }), /--force/);
    markR82("2026-12-14", { tiktok: "failed:the post was taken down" }, { queueFile, viewsFile, force: true });
    assert.equal(readQueueR82(queueFile).slots[0].tiktok, "failed:the post was taken down");
    assert.match(SRC82("clips-post.mjs"), /args\.includes\("--force"\)/, "the CLI passes --force through");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

import { captionText as captionR82 } from "./episode-clip.mjs";

test("R82 I3: a tape or footage caption says the narration is the episode's and the recordings are as released", () => {
  const ep = { title: "T", slug: "t" };
  const items = [{ id: "line1", kind: "voice", text: "In 2021 a van was stopped outside Moab.", cand: {} }, { id: "rec1", kind: "audio", footageId: "lib-a", quote: "license and registration" }];
  const res = { credits: ["Audio: Moab City, Utah (Moab City Police Department)"] };
  for (const name of ["tape", "footage"]) {
    const text = captionR82({ fmt: FORMATS[name], ep, items, res, plan: {} });
    assert.match(text, /The narration is from the episode; the recordings are heard as released\./, name);
    assert.doesNotMatch(text, /Every word is from the episode/, name);
  }
  const series = captionR82({ fmt: FORMATS.series, ep, items: [items[0]], res: { credits: ["Opinion. Utah Supreme Court"] }, plan: {} });
  assert.match(series, /Every word is from the episode\./, "a clip of narration alone still says so");
});

import { seriesHook as hookR82 } from "./reel-real/lines.mjs";
import { shortHook as shortHookR82 } from "./reel-real/select.mjs";

test("R82 I4: seriesHook never drops a head clause that attributes the claim", () => {
  const three = [
    "Prosecutors say that, on the night of the murders, he drove to the house and killed four students.",
    "According to the charging documents filed last week, the defendant strangled her in the garage.",
    "A new motion filed Tuesday claims that, contrary to earlier testimony, the suspect bought the knife in March.",
  ];
  for (const s of three) {
    const h = hookR82(s);
    assert.ok(s.startsWith(h.replace(/\.\.\.$/, "")), `"${h}" is the head of the sentence or the whole of it, never its tail`);
    assert.ok(/^(Prosecutors|According|A new motion)/.test(h), h);
  }
  // A tail whose dropped head attributes nothing is still used, and the weekly reel's own shortHook is unchanged.
  const plain = "On the night of November 13, 2022, in the small college town of Moscow, Idaho, four students were fatally stabbed.";
  assert.equal(hookR82(plain), "four students were fatally stabbed.");
  assert.equal(shortHookR82(three[0]), "he drove to the house and killed four students.", "shortHook is not changed here (Cory's sign-off)");
});

// A throwaway draft and the injectables makeClip takes, so nothing real is prepared, rendered or locked.
function clipWorld82(fmt, { builder, auditor } = {}) {
  const drafts = mkdtempSync(join(tmpdir(), "i5-"));
  mkdirSync(join(drafts, "d1"));
  writeFileSync(join(drafts, "d1", "episode.json"), JSON.stringify({ title: "T", slug: "t" }));
  const prep = { ep: { title: "T", slug: "t" }, material: { documents: [], footage: [], refused: [], notUsed: [] }, cands: [], byN: new Map(), aside: [], places: [], hadStatus: false, dir: join(drafts, "d1"), REEL: join(drafts, "d1", "reel-real") };
  const opts = { formats: { [fmt.name]: fmt }, drafts, prepare: async () => prep, audited: async () => {}, lock: () => () => {}, say: () => {}, busyWith: () => "", ...(builder ? { builder } : {}), ...(auditor ? { auditor } : {}) };
  const rec = () => JSON.parse(readR82(join(drafts, "d1", "episode.json"), "utf8")).clips || [];
  return { drafts, opts, rec };
}
const item40 = [{ id: "line1", kind: "voice", start: 0, end: 36.2, text: "A line." }];

test("R82 I5: a makeClip that crashes records the clip held, build failed, never left building", async () => {
  const boom = { name: "fake", seconds: [30, 60], aerialMax: 0, clone: true, variants: async () => [{ key: "fake-1" }], plan: async () => { throw new Error("no such page"); } };
  const w = clipWorld82(boom);
  try {
    const r = await makeClip("fake", "d1", { ...w.opts, key: "fake-1" });
    assert.equal(r.held, true);
    assert.match(r.reason, /^build failed: no such page/);
    assert.deepEqual(w.rec().map((c) => [c.key, c.status]), [["fake-1", "held"]]);
    assert.match(w.rec()[0].held, /^build failed: no such page/);
    // A throw after the record says "building" (inside the render) is held the same way.
    const ok = { ...boom, plan: async () => ({ items: item40, hookText: "x" }) };
    const w2 = clipWorld82(ok, { builder: async () => { throw new Error("faces.py cannot run"); } });
    const r2 = await makeClip("fake", "d1", { ...w2.opts, key: "fake-1" });
    assert.equal(r2.held, true);
    assert.deepEqual(w2.rec().map((c) => c.status), ["held"]);
    assert.match(w2.rec()[0].held, /^build failed: faces\.py cannot run/);
    rmSync(w2.drafts, { recursive: true, force: true });
  } finally { rmSync(w.drafts, { recursive: true, force: true }); }
});

test("R82 I5: a clip whose audit is not clean is recorded held with the findings", async () => {
  const fmt = { name: "fake", seconds: [30, 60], aerialMax: 0, clone: true, variants: async () => [{ key: "fake-1" }], plan: async () => ({ items: item40.map((x) => ({ ...x })), hookText: "x" }) };
  const builder = async ({ outDir }) => { mkdirSync(outDir, { recursive: true }); writeFileSync(join(outDir, "clip.mp4"), "x"); return { seconds: 40, mb: 1, uploadMb: 1, credits: [], cover: { kind: "document", style: "top" } }; };
  const auditor = async () => ({ at: new Date(Date.now() + 5000).toISOString(), clean: false, findings: 1, list: ["LEVEL: integrated -19.2 LUFS"], where: [{ kind: "LEVEL" }] });
  const w = clipWorld82(fmt, { builder, auditor });
  try {
    const r = await makeClip("fake", "d1", { ...w.opts, key: "fake-1" });
    assert.equal(r.held, true);
    assert.equal(r.ready, false);
    const [c] = w.rec();
    assert.equal(c.status, "held");
    assert.match(c.held, /audit found 1 thing\(s\) to fix: LEVEL: integrated -19\.2 LUFS/);
    assert.equal(c.audit.clean, false, "the audit stays on the record");
  } finally { rmSync(w.drafts, { recursive: true, force: true }); }
});

test("R82 I5: the Monday build retries a build-failed hold once a week, and leaves any other hold alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "i5week-"));
  try {
    const calls = [];
    const at = (days) => new Date(Date.parse("2026-12-14T14:00:00Z") - days * 86400000).toISOString();
    const recs = new Map([
      ["tape-1", { key: "tape-1", status: "held", held: "build failed: faces.py cannot run", at: at(7) }],
      ["tape-2", { key: "tape-2", status: "held", held: "build failed: boom", at: at(1) }],
      ["clock-1", { key: "clock-1", status: "held", held: "no document records four times", at: at(30) }],
      ["file-1", { key: "file-1", status: "building", at: at(8) }],
    ]);
    await buildWeekR82({ today: "2026-12-14", say: () => {}, queueFile: join(dir, "q.json"), readPool: () => ({ pool: [], episodes: [{ id: "dA", caseSlug: "c", publishDate: "2026-11-01" }] }), readStale: () => new Map(), views: {},
      listVariants: async () => ["tape-1", "tape-2", "clock-1", "file-1"].map((key) => ({ format: key.replace(/-\d+$/, ""), key })), recorded: () => recs, busyWith: () => "", draftsDir: dir,
      makeClip: async (format, id, o) => { calls.push(o.key); return { ok: true, held: true, reason: "still failing" }; } });
    assert.deepEqual(calls.sort(), ["file-1", "tape-1"], "a week-old build failure (or a crash left building) is tried again; yesterday's and a rule hold are not");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("R82 I5: --updates goes on past a row that throws", async () => {
  const drafts = [{ id: "e1", caseSlug: "gabby-petito", status: "published", publishDate: "2026-09-07", clips: [] }, { id: "e2", caseSlug: "amanda-knox", status: "published", publishDate: "2026-09-08", clips: [] }];
  const rows = [row12({ id: 1 }), row12({ id: 2, case_slug: "amanda-knox" })];
  const inserted = [];
  const r = await updateMod.buildUpdates({ today: TODAY12, fetchRows: async () => rows, listDrafts: () => drafts, queue: () => ({ slots: [] }), say: () => {},
    clipInfo: (id, key) => ({ draft: id, key }), insert: (clip) => inserted.push(clip.key),
    make: async (f, id, o) => { if (o.key === "update-1") throw new Error("voice-line crashed"); return { ready: true }; } });
  assert.ok(r.held.some((h) => h.key === "update-1" && /build failed: voice-line crashed/.test(h.why)), JSON.stringify(r.held));
  assert.deepEqual(inserted, ["update-2"], "the next row is still built and queued");
});

import { makeShotCtx as shotCtxR82, renderShot as renderShotR82 } from "./reel-real/shots.mjs";
import { rangeTake as rangeTakeR82 } from "./reel-real/footage.mjs";

test("R82 I6: a footage piece's picture is its own frames: one shot from the piece's start, takes only under the opener and closer", async () => {
  const { prep } = mkFoot([vclip("b1", { seconds: 10 }), vclip("b2", { seconds: 10 }), vclip("b3", { seconds: 10 })]);
  const ctx = footCtx(secsBy({ 0: 5, 20: 5 }));
  const [v] = await footage.variants(prep, ctx);
  const plan = await footage.plan(prep, v, ctx);
  const items = plan.items.map((it) => ({ ...it, dur: it.end - it.start }));
  let t = 0.08; for (const it of items) { it.at = +t.toFixed(3); t += it.dur + 0.3; }
  const shots = plan.picture(items, { endAt: t });
  for (const it of items.filter((i) => i.kind === "audio")) {
    const mine = shots.filter((s) => s.item === it.id);
    assert.equal(mine.length, 1, `${it.id} is one shot, not takes cut every 3 s`);
    assert.equal(mine[0].id, it.footageId);
    assert.equal(mine[0].srcAt, it.start, `${it.id} starts at its own start in the clip`);
    assert.equal(mine[0].a, it.at);
  }
  for (const s of shots.filter((x) => !/^rec/.test(x.item))) assert.equal(s.srcAt, undefined, "the opener and closer are takes");
  assert.ok(Math.abs(shots.reduce((a, s) => a + s.dur, 0) - t) < 0.01, "the shots cover the clip");
});

test("R82 I6: a ranged footage shot renders the blurred range with no push, no retiming and no other seek", async () => {
  const work = mkdtempSync(join(tmpdir(), "i6-"));
  try {
    const item = { ...vclip("b1"), file: join(work, "b1.mp4") };
    const blurCalls = [], rangeCalls = [], ffCalls = [];
    const ctx = shotCtxR82({ material: { footage: [item], documents: [] }, work, srcRoot: work,
      blur: (f) => { blurCalls.push(f.id); return { ...f, file: join(work, "blur-b1.mp4") }; },
      rangeTake: (f, w, from, dur) => { rangeCalls.push([f.file, from, dur]); return { file: join(work, `range-${from}.mp4`), secs: dur }; } });
    ctx.ffmpeg = (args, label) => ffCalls.push([args, label]);
    const shot = { type: "footage", id: item.id, a: 6.1, dur: 7.4, srcAt: 2.25, item: "rec1", file: join(work, "s.mp4") };
    await renderShotR82(shot, 3, ctx);
    assert.deepEqual(blurCalls, ["lib-b1"], "through the faces step");
    assert.deepEqual(rangeCalls, [[join(work, "blur-b1.mp4"), 2.25, 7.4]], "the piece's own range, from the blurred copy");
    assert.equal(ffCalls.length, 1);
    const args = ffCalls[0][0].join(" ");
    assert.ok(args.includes(join(work, "range-2.25.mp4")));
    assert.doesNotMatch(args, /zoompan|minterpolate|setpts=\d/, "no push and no retiming");
    assert.doesNotMatch(args, /-ss/, "the range already starts at the piece");
    assert.match(args, new RegExp(`-frames:v ${Math.round(7.4 * 30)}`));
    assert.equal(shot.kind, "footage");
    assert.equal(ctx.credits.length, 1);
    // A shot with no srcAt (the opener, the closer, the weekly reel) still comes from the takes.
    assert.equal(typeof ctx.takesFor, "function");
  } finally { rmSync(work, { recursive: true, force: true }); }
});

test("R82 I6: rangeTake stabilises the piece's own seconds as the takes do, with no slowing and no interpolation", () => {
  const work = mkdtempSync(join(tmpdir(), "i6r-"));
  try {
    const calls = [];
    const out = rangeTakeR82({ id: "lib-b1", external: true, file: join(work, "b1.mp4"), width: 1080, height: 1920 }, work, 2.25, 7.4, work, { run: (args) => calls.push(args), exists: () => false });
    assert.equal(calls.length, 2);
    const [detect, xform] = calls.map((a) => a.join(" "));
    for (const a of [detect, xform]) { assert.match(a, /-ss 2\.250 -t 7\.400 -i /); }
    assert.match(detect, /vidstabdetect=shakiness=5:accuracy=15/);
    assert.match(xform, /vidstabtransform=input=[^:]+:smoothing=10:zoom=2:optzoom=0,hqdn3d=2:2:4:4,fps=30,/);
    assert.doesNotMatch(xform, /minterpolate|setpts=\d|zoompan/);
    assert.equal(out.secs, 7.4);
    assert.ok(out.file.startsWith(work));
  } finally { rmSync(work, { recursive: true, force: true }); }
});

import * as weekR82 from "./clips-week.mjs";
import * as huntR82 from "./footage-hunt.mjs";

test("R82 I7: the hunt is killed after 45 minutes, and its yt-dlp calls each have a timeout", async () => {
  const seen = [];
  const said = [];
  const spawn = (cmd, args, opts) => { seen.push(opts); return { status: null, signal: "SIGKILL", error: Object.assign(new Error("spawnSync node ETIMEDOUT"), { code: "ETIMEDOUT" }) }; };
  await weekR82.defaultHunt(import.meta.filename, (s) => said.push(s), spawn)("ep1");
  assert.equal(seen[0].timeout, 45 * 60 * 1000);
  assert.equal(seen[0].killSignal, "SIGKILL");
  assert.match(said.join("\n"), /footage hunt for ep1: timed out after 45 minutes/);
  const listed = [];
  const out = huntR82.listUploads("https://www.youtube.com/@AgencyX", (cmd, args, opts) => { listed.push(opts); return { status: 0, stdout: JSON.stringify({ entries: [{ id: "a", title: "T" }] }) }; });
  assert.equal(out.length, 1);
  assert.ok(listed[0].timeout > 0 && listed[0].timeout <= 10 * 60 * 1000, "the channel listing has a timeout");
  assert.equal(listed[0].killSignal, "SIGKILL");
  const src = SRC82("footage.mjs");
  assert.doesNotMatch(src, /run\(YTDLP, \[/, "every yt-dlp call goes through the timed helper");
  assert.match(src, /const ytdlp = \(a, label, ms\) => run\(YTDLP, a, label, ms\)/);
  assert.match(src, /timeout: ms, killSignal: "SIGKILL"/);
  for (const m of src.matchAll(/ytdlp\(\[[\s\S]*?\], "[^"]+", (\w+)\)/g)) assert.match(m[1], /^YTDLP_\w+_MS$/);
  assert.equal([...src.matchAll(/ytdlp\(\[/g)].length, 3, "metadata, captions and the section download");
});

import { CAPTIONER_VERSION } from "./reel-real/recording-captions.mjs";

test("R82 I8: privateSpans mutes a Social Security number, any run of seven digits or more, and a hyphenated house number", () => {
  const ssn = privateSpans("his number is 123-45-6789 on file".split(" "));
  assert.equal(ssn.length, 1);
  assert.deepEqual([ssn[0].i, ssn[0].j], [3, 3]);
  assert.equal(privateSpans("his number is 123 45 6789 on file".split(" ")).length, 1, "said in three groups");
  const eight = privateSpans("account 12345678 was closed".split(" "));
  assert.equal(eight.length, 1, "an eight-digit run");
  assert.equal(eight[0].why, "number");
  assert.equal(applyPrivate("account 12345678 was closed".split(" "), eight).join(" "), "account [number removed] was closed");
  assert.equal(privateSpans("one two three four five six seven eight nine".split(" ")).length, 1, "nine spoken digits, whole");
  const house = privateSpans("she lived at twenty-three Elm Street then".split(" "));
  assert.equal(house.length, 1);
  assert.equal(house[0].why, "address");
  assert.deepEqual([house[0].i, house[0].j], [3, 5]);
  assert.equal(privateSpans("forty-two Maple Avenue".split(" ")).length, 1);
  // Still not private: a year, a time, a six-digit run.
  assert.equal(privateSpans("it happened in 2019 at 3 pm".split(" ")).length, 0);
  assert.equal(privateSpans("case 123456 was filed".split(" ")).length, 0);
});

test("R82 I8: the caption cache key carries the captioner's version, so a change to what is muted listens again", () => {
  const { d, file } = capFile();
  try {
    const k = cacheKey(file, 0, 12);
    assert.equal(JSON.parse(k).captioner, CAPTIONER_VERSION);
    assert.ok(CAPTIONER_VERSION >= 2);
    assert.notEqual(cacheKey(file, 0, 12, null, CAPTIONER_VERSION - 1), k);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

import { eligible as eligibleR82, placesFor as placesR82 } from "./episode-clip.mjs";

test("R82 ledger 100: the Monday listing asks for series variants only for the new episode", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l100-"));
  try {
    const asked = [];
    await buildWeekR82({ today: "2026-12-14", say: () => {}, queueFile: join(dir, "q.json"), newEpisode: "dNew", hunt: async () => {}, busyWith: () => "", draftsDir: dir, views: {},
      readPool: () => ({ pool: [], episodes: [{ id: "dNew", caseSlug: "a", publishDate: "2026-12-14" }, { id: "dOld", caseSlug: "b", publishDate: "2026-10-01" }] }), readStale: () => new Map(),
      listVariants: async (id, o) => { asked.push([id, o]); return []; }, recorded: () => new Map(), makeClip: async () => ({}) });
    assert.deepEqual(asked, [["dNew", { series: true }], ["dOld", { series: false }]]);
    // eligible skips the formats it is told to, and one format that throws does not lose the others.
    const calls = [];
    const formats = {
      series: { name: "series", variants: async () => { calls.push("series"); return [{ key: "series-1" }]; } },
      tape: { name: "tape", variants: async () => { throw new Error("no recordings index"); } },
      clock: { name: "clock", variants: async () => [{ key: "clock-doc1" }] },
    };
    const r = await eligibleR82("x", { skip: ["series"], formats, prepare: async () => ({ ep: { title: "X" } }) });
    assert.deepEqual(calls, [], "series was never listed");
    assert.deepEqual(r.formats.find((f) => f.format === "clock").variants, ["clock-doc1"]);
    assert.match(r.formats.find((f) => f.format === "tape").none, /could not list: no recordings index/);
    assert.match(r.formats.find((f) => f.format === "series").none, /only for the new episode/);
    assert.match(SRC82("clips-week.mjs"), /eligible\(id, \{ skip: series \? \[\] : \["series"\] \}\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("R82 ledger 134: a format whose picture shows no map renders and credits no aerial", () => {
  const prep = { places: [{ id: "p1", label: "Home" }, { id: "p2", label: "Store" }] };
  const items = [{ id: "line1", kind: "voice", cand: { places: ["p2"] } }];
  assert.deepEqual(placesR82({ aerialMax: 0 }, {}, prep, items), [], "no aerial allowed");
  assert.deepEqual(placesR82({ aerialMax: 1 }, { picture: () => [] }, prep, items), [], "its own picture (clock, update): no map is drawn, so none is rendered or credited");
  assert.deepEqual(placesR82({ aerialMax: 1 }, {}, prep, items).map((p) => p.id), ["p1", "p2"], "the default picture (series) may show the places its lines name");
  assert.deepEqual(placesR82({ aerialMax: 1 }, {}, prep, [{ id: "l", kind: "voice", cand: {} }]).map((p) => p.id), ["p1"]);
  assert.match(SRC82("episode-clip.mjs"), /const usedPlaces = placesFor\(fmt, plan, prep, items\);/);
});

import { chooseBeats as chooseBeatsR82, nightOf as nightOfR82 } from "./reel-real/formats/clock.mjs";

test("R82 ledger 136: a night that crosses midnight is told in the order it happened", async () => {
  const b = (minutes) => ({ minutes, page: 1, from: 0, to: 1 });
  const beats = [b(20), b(65), b(1360), b(1395)]; // 12:20 a.m. and 1:05 a.m. listed first, as a report might
  assert.deepEqual(chooseBeatsR82(beats, () => true).map((x) => x.minutes), [1360, 1395, 20, 65]);
  assert.deepEqual(nightOfR82(beats).map((x) => x.minutes).sort((p, q) => p - q), [20, 65, 1360, 1395], "all four are one night");
  // The plan and the overlay: the clock counts forward over midnight, never back to 12:20 before 10:40.
  const T = (n, text, o = {}) => cand(n, { text, material: true, ...o });
  const cands = [
    T(0, "Four students were killed in a house on King Road in Moscow, Idaho."),
    T(1, "At 12:20 a.m., a neighbor heard a thud through the wall."),
    T(2, "At 1:05 a.m., a white car drove past the house."),
    T(3, "At 10:40 p.m., the friends came home from a party."),
    T(4, "At 11:15 p.m., a food truck served them on the street."),
    T(5, "Kohberger was sentenced to life in prison.", { status: true }),
  ];
  const doc = docWith("aff", "At 12:20 a.m. a thud. At 1:05 a.m. a car. At 10:40 p.m. home. At 11:15 p.m. a truck.");
  const prep = { cands, byN: new Map(cands.map((c) => [c.n, c])), ep: { title: "Test case", clipKicker: "The victims" }, dir: "none", material: { documents: [doc], footage: [] }, places: [] };
  const plan = await FORMATS.clock.plan(prep, { key: "clock-aff", doc: "aff" }, planCtx());
  assert.equal(plan.hold, undefined);
  let at = 0.08;
  for (const it of plan.items) { it.dur = it.kind === "beat" ? it.dur : it.end - it.start; it.at = at; at += it.dur; }
  const ov = plan.overlay(plan.items, { endAt: at + 0.25 });
  assert.deepEqual(ov.clock.map((c) => c.text), ["10:40 PM", "11:15 PM", "12:20 AM", "1:05 AM"]);
  for (const c of ov.clock.slice(1)) assert.ok(c.min > c.from, `the count runs forward into ${c.text}: from ${c.from} to ${c.min}`);
  const shown = (m) => { const h = Math.floor(m / 60) % 24; return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  assert.deepEqual(ov.clock.map((c) => shown(c.min)), ["10:40 PM", "11:15 PM", "12:20 AM", "1:05 AM"], "overlay.html's own reading of min");
  // A night inside one day is unchanged.
  assert.deepEqual(chooseBeatsR82([b(257), b(240), b(250), b(244)], () => true).map((x) => x.minutes), [240, 244, 250, 257]);
});

import { spawnSync as spawnR82 } from "node:child_process";

test("R82 ledger 171: the covered page render blacks out a date of birth and a Social Security number", () => {
  const dir = mkdtempSync(join(tmpdir(), "l171-"));
  try {
    const pdf = join(dir, "page.pdf");
    const py = (code, ...args) => spawnR82("python", ["-I", "-c", code, ...args], { encoding: "utf8", windowsHide: true });
    const made = py(`import sys, pymupdf
d = pymupdf.open(); p = d.new_page()
p.insert_text((72, 100), "Name: Jane Roe", fontsize=14)
p.insert_text((72, 140), "DOB: 01/02/1980", fontsize=14)
p.insert_text((72, 180), "SSN 123-45-6789", fontsize=14)
p.insert_text((72, 220), "Officer report follows.", fontsize=14)
d.save(sys.argv[1])`, pdf);
    assert.equal(made.status, 0, made.stderr);
    const docs = join(import.meta.dirname, "reel-real", "docs.py");
    for (const a of [["extract", pdf, dir], ["render", pdf, dir, "1"], ["render", pdf, dir, "1", "covered"]]) {
      const r = spawnR82("python", ["-I", docs, ...a], { encoding: "utf8", windowsHide: true });
      assert.equal(r.status, 0, `${a[0]}: ${r.stderr}`);
    }
    // The mean brightness inside each word's box, on the plain and the covered page.
    const probe = py(`import sys, json
from PIL import Image
words = json.load(open(sys.argv[1], encoding="utf-8"))["words"]["1"]["words"]
out = {}
for name in ("page1.png", "page1-covered.png"):
    img = Image.open(sys.argv[2] + "/" + name).convert("L")
    for w in words:
        box = img.crop((int(w[0]), int(w[1]), int(w[2]), int(w[3])))
        px = list(box.getdata())
        out.setdefault(w[4], {})[name] = sum(px) / len(px)
print(json.dumps(out))`, join(dir, "words.json"), dir);
    assert.equal(probe.status, 0, probe.stderr);
    const m = JSON.parse(probe.stdout);
    for (const secret of ["01/02/1980", "123-45-6789"]) {
      assert.ok(m[secret], `${secret} was extracted`);
      assert.ok(m[secret]["page1.png"] > 120, `${secret} is legible on the plain page (${m[secret]["page1.png"]})`);
      assert.ok(m[secret]["page1-covered.png"] < 40, `${secret} is covered (${m[secret]["page1-covered.png"]})`);
    }
    for (const plain of ["Jane", "Officer"]) assert.ok(Math.abs(m[plain]["page1.png"] - m[plain]["page1-covered.png"]) < 1, `${plain} is left alone`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("R82: a doc or title shot is drawn on the covered page image", async () => {
  const work = mkdtempSync(join(tmpdir(), "covshot-"));
  try {
    const words = [[0, 0, 40, 10, "State", 0, 0], [50, 0, 90, 10, "v.", 0, 0], [100, 0, 160, 10, "Roe", 0, 0], [0, 20, 40, 30, "DOB:", 0, 1], [50, 20, 120, 30, "01/02/1980", 0, 1]];
    const d = { id: "aff", title: "State v. Roe", dir: work, officeName: "Latah County", wordsByPage: { "1": { words } } };
    const ctx = shotCtxR82({ material: { footage: [], documents: [d] }, work, srcRoot: work });
    const asked = [], specs = [];
    ctx.pageImg = (doc, page, covered = false) => { asked.push(covered); return join(work, covered ? "page1-covered.png" : "page1.png"); };
    ctx.runPy = (cmd, args) => { specs.push(JSON.parse(readR82(args[args.length - 1], "utf8"))); return { status: 0 }; };
    await renderShotR82({ type: "doc", doc: "aff", page: 1, hl: [[0, 2]], a: 0, dur: 3, item: "line1", file: join(work, "s1.mp4") }, 1, ctx);
    await renderShotR82({ type: "title", doc: "aff", a: 3, dur: 3, item: "line1", file: join(work, "s2.mp4") }, 2, ctx);
    assert.deepEqual(asked, [true, true]);
    assert.ok(specs.every((s) => s.image.endsWith("page1-covered.png")));
  } finally { rmSync(work, { recursive: true, force: true }); }
});

import { CONVICTED as CONVICTED82 } from "./reel-real/formats/twostories.mjs";

test("R82 ledger 200: CONVICTED ignores the noun sentences and a judge who convicts only when", () => {
  for (const s of ["Court sentences are public record in Idaho.", "Jury sentences in capital cases are rare.", "Under the rule, the judge convicts only when the evidence is beyond doubt."]) assert.equal(CONVICTED82.test(s), false, s);
  for (const s of ["The jury convicted him of four counts of murder.", "The judge sentenced Kohberger to life.", "The court sentences him to life without parole.", "The jury convicts the defendant on all counts.",
    "A judge sentences Smith to 20 years.", "The court sentences her to ten years.", "He was found guilty.", "She pleaded guilty in July."]) assert.equal(CONVICTED82.test(s), true, s);
});

test("R82: a court-tier recording is released by the court, not the investigators", () => {
  const footage = [{ id: "lib-court", rights: "court", officeName: "Idaho Courts" }, { id: "lib-pd", rights: "agency", officeName: "Moscow Police Department" }];
  const court = [{ id: "rec1", kind: "audio", footageId: "lib-court" }];
  assert.deepEqual(showsOf(court, ["Audio: Idaho Courts"], footage), ["footage and audio released by the court"]);
  assert.deepEqual(showsOf([], ["Video: Ada County District Court. Sentencing"], []), ["footage and audio released by the court"], "a credit naming a court");
  assert.deepEqual(showsOf([{ id: "rec1", kind: "audio", footageId: "lib-pd" }], ["Audio: Moscow Police Department"], footage), ["footage and audio released by the investigators"]);
  assert.deepEqual(showsOf([...court, { id: "rec2", kind: "audio", footageId: "lib-pd" }], ["Audio: Idaho Courts", "Audio: Moscow Police Department"], footage), ["footage and audio released by the investigators and the court"]);
  assert.deepEqual(showsOf([], ["Video: Moab Police"]), ["footage and audio released by the investigators"], "no footage list: as before");
  for (const f of ["episode-clip.mjs", "episode-reel-real.mjs"]) assert.match(SRC82(f), /showsOf\(items, res\.credits, material\?\.footage \|\| \[\]\)/, f);
});

test("R82: a library clip is credited to the office channels.mjs records, not the channel's display name", () => {
  const src = { id: "SRC1", url: "https://youtu.be/x", channel: "ISP Idaho", channelUrl: "https://www.youtube.com/@theidahostatepolice", rights: "agency" };
  assert.equal(libraryFootage(src, { id: "x-1", label: "l", abs: "C:/lib/x-1.mp4", seconds: 9, kind: "bodycam" }).office, "Idaho State Police");
  assert.equal(libraryFootage({ ...src, channelUrl: "https://www.youtube.com/@someone-else" }, { id: "x-1", label: "l", abs: "C:/lib/x-1.mp4", seconds: 9 }).office, "ISP Idaho", "a channel the table does not know keeps its own name");
  assert.equal(libraryFootage({ ...src, channelUrl: undefined }, { id: "x-1", label: "l", abs: "C:/lib/x-1.mp4", seconds: 9 }).office, "ISP Idaho");
});

test("R82: every clips today is the Chicago date, not the UTC one", async () => {
  const late = new Date("2026-12-15T03:00:00Z"); // 9 p.m. on the 14th in Chicago
  assert.equal(updateMod.todayIso(late), "2026-12-14");
  const plan = await import("./clips-plan.mjs");
  assert.equal(plan.chicagoToday(late), "2026-12-14");
  assert.equal(chicagoToday, plan.chicagoToday, "one definition");
  for (const f of ["clips-plan.mjs", "clips-week.mjs", "episode-clip.mjs", "clips-post.mjs", "reel-real/formats/update.mjs"]) assert.doesNotMatch(SRC82(f), /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/, f);
  assert.match(SRC82("clips-week.mjs"), /today = chicagoToday\(\)/);
  assert.match(SRC82("episode-clip.mjs"), /const today = chicagoToday\(\);/);
  assert.match(SRC82("clips-plan.mjs"), /opt\("--today"\) \|\| chicagoToday\(\)/);
});

import { clipRef } from "./reel-real/shows.mjs";

test("R82 ledger 229: every caption carries a reference of its own, and the already-up check looks for it", () => {
  const ref = clipRef("dA", "tape-1");
  assert.match(ref, /^cts-[0-9a-f]{6}$/);
  assert.equal(clipRef("dA", "tape-1"), ref);
  assert.notEqual(clipRef("dA", "tape-2"), ref);
  assert.notEqual(clipRef("dB", "tape-1"), ref);
  const text = captionR82({ fmt: FORMATS.tape, ep: { title: "T", slug: "t" }, items: [{ id: "line1", kind: "voice", text: "A line.", cand: {} }], res: { credits: [] }, plan: {}, ref });
  assert.equal(text.trimEnd().split("\n").pop(), `Ref: ${ref}`, "the last line of caption.txt");
  // The posting list gives the ref, and the caption it hands over always carries it (a clip or reel built before the ref was recorded gets it added).
  const f = postFixture();
  try {
    const items = todaysR82({ slots: [f.slot("2026-12-14", "e-ok", "tape"), f.slot("2026-12-13", "e-reel", "reel", { tiktok: "https://www.tiktok.com/@crimetimesnacks/video/9", instagram: "failed:window" })] }, { today: "2026-12-14", draftsDir: f.drafts });
    for (const it of items) {
      assert.equal(it.ref, clipRef(it.episodeId, it.key));
      assert.ok(it.caption.includes(`Ref: ${it.ref}`), it.caption);
      assert.equal(it.caption.split(`Ref: ${it.ref}`).length, 2, "once");
    }
    const cron = readR82(join(import.meta.dirname, "cron", "clips-post-task.md"), "utf8");
    assert.match(cron, /`ref`/);
    assert.doesNotMatch(cron, /caption's first line already exists/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("R82 ledger 230: a slot that cannot be posted is reported once: mark --notified, and today says so", () => {
  const f = postFixture();
  try {
    writeFileSync(f.queueFile, JSON.stringify({ slots: [f.slot("2026-12-13", "e-bad", "tape", { tiktok: "https://www.tiktok.com/@crimetimesnacks/video/1", instagram: "failed:window" }), f.slot("2026-12-14", "e-bad", "tape")] }));
    let items = todaysR82(readQueueR82(f.queueFile), { today: "2026-12-14", draftsDir: f.drafts });
    assert.deepEqual(items.map((i) => [i.date, i.ready, i.notified]), [["2026-12-13", false, false], ["2026-12-14", false, false]]);
    const s = markR82("2026-12-13", { notified: true }, { queueFile: f.queueFile, viewsFile: f.viewsFile });
    assert.ok(s.notified, "the time it was reported");
    assert.equal(s.instagram, "failed:window", "nothing else changes");
    assert.equal(s.status, "posted");
    items = todaysR82(readQueueR82(f.queueFile), { today: "2026-12-14", draftsDir: f.drafts });
    assert.deepEqual(items.map((i) => [i.date, i.notified]), [["2026-12-13", true], ["2026-12-14", false]]);
    assert.throws(() => markR82("2026-12-14", {}, { queueFile: f.queueFile, viewsFile: f.viewsFile }), /nothing to record/);
    assert.match(SRC82("clips-post.mjs"), /notified: args\.includes\("--notified"\)/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("R82 I9 and ledger 230: the docs say what exists, and the posting prompt says how to stop", () => {
  const prompt = readR82(join(import.meta.dirname, "cron", "clips-post-task.md"), "utf8");
  for (const must of [/`data\.username`/, /failed:<reason>/, /Exit 1 means .*stop/s, /--notified/, /`notified`\s+is false/, /`ref`/, /never match on the first line/, /--force/]) assert.match(prompt, must);
  const studio = readR82(join(import.meta.dirname, "STUDIO.md"), "utf8").replace(/\r\n/g, "\n");
  const section = studio.slice(studio.indexOf("## Short clips"), studio.indexOf("## The trailer reel"));
  for (const must of [/What exists \(2026-12-14\)/, /no route/, /ROUTE_LANDS/, /reelReal\.rules` is 2/, /built after the episode's audio was last\s+audited/, /exit 4/i, /created at merge/, /work\/timeline\.json/, /two or three parts/, /`data\.username`/]) assert.match(section, must);
  assert.doesNotMatch(section, /48-hour/, "the clock has no 48-hour rule");
  for (const [fmt, len] of Object.entries({ tape: "20 to 52 s", clock: "30 to 52 s", update: "15 to 27 s", camera: "20 to 42 s", series: "45 to 62 s" })) assert.ok(section.includes(len), `${fmt}: ${len}`);
  assert.match(readR82(join(import.meta.dirname, "cron", "README.md"), "utf8"), /Clip posting .*created at merge/);
});

// ---- R84 round ----
import { seriesHook as hookR84 } from "./reel-real/lines.mjs";

test("R84 OS1: no seriesHook cut drops an attribution, head or tail; the whole sentence or no hook", () => {
  const trailing = [
    "He drove to the house on the night of the murders and killed four students, prosecutors say.",
    "Kohberger drove to the house on King Road at four in the morning and killed four students, according to the affidavit.",
    "Kohberger bought the knife in March, according to court records.",
    "The suspect was seen near the house on King Road at about four in the morning that night, police said.",
  ];
  for (const s of trailing) {
    const h = hookR84(s);
    if (h === null) continue;
    assert.ok(/prosecutors say|according to|police said|court records show/i.test(h), `"${h}" keeps its attribution`);
  }
  // Short enough to fit: the whole sentence, never a cut of it.
  assert.equal(hookR84(trailing[2]), trailing[2]);
  // Too long and every cut drops the attribution: no usable hook (null), never a hook without it.
  assert.equal(hookR84(trailing[0]), null);
  assert.equal(hookR84(trailing[1]), null);
  const records = "Investigators found the victim's phone in the river behind the property near the bridge, court records show.";
  assert.equal(hookR84(records), null);
  // A head or tail with nothing attributing is still cut as before.
  assert.equal(hookR84("On the night of November 13, 2022, in the small college town of Moscow, Idaho, four students were fatally stabbed."), "four students were fatally stabbed.");
});

test("R84 OS1: a plan whose hook has no usable cut holds the clip, nothing renders", async () => {
  let built = false;
  const nohook = { name: "fake", seconds: [30, 60], aerialMax: 0, clone: true, variants: async () => [{ key: "fake-1" }], plan: async () => ({ items: item40, hookText: null }) };
  const w = clipWorld82(nohook, { builder: async () => { built = true; return {}; } });
  try {
    const r = await makeClip("fake", "d1", { ...w.opts, key: "fake-1" });
    assert.equal(r.held, true);
    assert.match(r.reason, /attribut/);
    assert.equal(built, false);
  } finally { rmSync(w.drafts, { recursive: true, force: true }); }
});

import { clipFilter as clipFilterR84 } from "./footage.mjs";
import { spawnSync as spawnR84 } from "node:child_process";

test("R84 OS2: cut()'s filter chain keeps a source's duration at any frame rate and pushes nothing", () => {
  assert.doesNotMatch(clipFilterR84(0.5), /zoompan/, "a footage piece shows no push");
  const dir = join(process.env.CTS_FPS_DIR || tmpdir(), "r84-fps");
  mkdirSync(dir, { recursive: true });
  const probe = (f) => +spawnR84("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout.trim();
  try {
    for (const fps of [25, 30, 60]) {
      const src = join(dir, `src${fps}.mp4`), out = join(dir, `cut${fps}.mp4`);
      let r = spawnR84("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `testsrc=size=640x360:rate=${fps}:duration=4`, "-pix_fmt", "yuv420p", src], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      // The same arguments cut() gives ffmpeg, minus the seek and the length it adds (the whole 4 s source goes through).
      r = spawnR84("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", clipFilterR84(0.5), "-an", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", "-pix_fmt", "yuv420p", "-r", "30", out], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      const d = probe(out);
      assert.ok(Math.abs(d - 4) < 0.1, `${fps} fps source: the cut is ${d} s, the source and its audio are 4 s`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("R84 --updates retries a 'build failed' row inside its 7-day window and never a content hold", async () => {
  const mk = (held) => [{ id: "e1", caseSlug: "gabby-petito", status: "published", publishDate: "2026-09-07", clips: [{ key: "update-1", status: "held", held }] }];
  const run = async (held, rows) => {
    const made = [], inserted = [];
    const r = await updateMod.buildUpdates({ today: TODAY12, fetchRows: async () => rows, listDrafts: () => mk(held), queue: () => ({ slots: [] }), say: () => {},
      clipInfo: (id, key) => ({ draft: id, key }), insert: (c) => inserted.push(c.key), make: async (f, id, o) => { made.push(o.key); return { ready: true }; } });
    return { r, made, inserted };
  };
  const crashed = await run("build failed: ECONNRESET", [row12({ id: 1 })]);
  assert.deepEqual(crashed.made, ["update-1"], "a crash is built again");
  assert.deepEqual(crashed.inserted, ["update-1"]);
  assert.equal(crashed.r.held.length, 0);
  const content = await run("a name in the update is not in its article", [row12({ id: 1 })]);
  assert.deepEqual(content.made, [], "a content hold is never retried");
  assert.equal(content.r.held.length, 1);
  // Past the window the row is not eligible, so nothing is built or retried.
  const old = await run("build failed: boom", [row12({ id: 1, happened_on: "2026-12-01" })]);
  assert.deepEqual(old.made, []);
});

test("R84 the posting prompt marks every platform a stop kept from posting, in one mark call", () => {
  const prompt = readR82(join(import.meta.dirname, "cron", "clips-post-task.md"), "utf8").replace(/\s+/g, " ");
  assert.match(prompt, /every platform the stop kept from posting/);
  assert.match(prompt, /wrong-account stop before anything was posted marks both/);
  assert.match(prompt, /one `mark` call/);
  const f = (() => { const root = mkdtempSync(join(tmpdir(), "r84m-")); return root; })();
  try {
    const queueFile = join(f, "q.json"), viewsFile = join(f, "v.json");
    writeFileSync(queueFile, JSON.stringify({ slots: [{ date: "2026-12-14", draft: "d", key: "k", format: "tape", status: "queued" }] }));
    const s = markR82("2026-12-14", { tiktok: "failed:wrong account x", instagram: "failed:wrong account x" }, { queueFile, viewsFile });
    assert.equal(s.tiktok, "failed:wrong account x");
    assert.equal(s.instagram, "failed:wrong account x");
  } finally { rmSync(f, { recursive: true, force: true }); }
});

import { showsOf as showsR84 } from "./reel-real/shows.mjs";

test("R84 New Breakage 2: an office name with an abbreviation is not cut at its period", () => {
  const credit = "Video: U.S. District Court for the District of Idaho. Sentencing hearing";
  const footage = [{ id: "f1", officeName: "U.S. District Court for the District of Idaho", rights: "court" }];
  assert.deepEqual(showsR84([], [credit], footage), ["footage and audio released by the court"], "from the material's own office name");
  assert.deepEqual(showsR84([], [credit]), ["footage and audio released by the court"], "and from the text alone");
  // An agency whose name carries an abbreviation stays an agency.
  assert.deepEqual(showsR84([], ["Video: U.S. Marshals Service. Booking video"], [{ id: "f2", officeName: "U.S. Marshals Service", rights: "agency" }]), ["footage and audio released by the investigators"]);
  // A court's name is not matched inside a label.
  assert.deepEqual(showsR84([], ["Video: Idaho State Police. Court hearing outside"], [{ id: "f3", officeName: "Idaho State Police", rights: "agency" }]), ["footage and audio released by the investigators"]);
});

test("R84 OS4: a channel's office is the public name only; the provenance sits in note", () => {
  for (const [url, e] of Object.entries(OFFICIAL_CHANNELS)) {
    assert.doesNotMatch(e.office, /[()]/, `${url}: office "${e.office}" is a name, not a name with a note`);
    if (e.note) assert.match(e.note, /^\(.*\)$/, `${url}: a note is parenthetical`);
    assert.equal(officialChannel(url).office, e.office, "officialChannel gives the name");
  }
  assert.equal(OFFICIAL_CHANNELS["https://www.youtube.com/user/BoulderCounty"].office, "Boulder County, Colorado");
  assert.match(OFFICIAL_CHANNELS["https://www.youtube.com/user/BoulderCounty"].note, /government channel, linked from the District Attorney's page/);
  // What a credit or caption prints for a library clip never carries the note.
  const src = { id: "SRC2", url: "https://youtu.be/y", channel: "BoulderCounty", channelUrl: "https://www.youtube.com/user/BoulderCounty", rights: "agency" };
  const f = libraryFootage(src, { id: "y-1", label: "l", abs: "C:/lib/y-1.mp4", seconds: 9, kind: "bodycam" });
  assert.equal(f.office, "Boulder County, Colorado");
  assert.doesNotMatch(JSON.stringify(f), /government channel/);
});

test("R84 STUDIO.md says makeClip returns busy and exits 4 rather than waiting", () => {
  const studio = readR82(join(import.meta.dirname, "STUDIO.md"), "utf8").replace(/\r?\n/g, " ");
  assert.doesNotMatch(studio, /It waits while a render or an audit runs/);
  assert.match(studio, /It does not wait: while a render or an audit runs it returns busy without starting, the command line exits 4, and the run carries on/);
});

test("materialCentre resolves a document or footage centre to its bytes", () => {
  const sha = "7af58f357069" + "1".repeat(52);
  const src = { documents: [{ id: "doc3", sha256: sha }], footage: [{ id: "clip-x", sha256: "ab12cd34ef56ab78" + "0".repeat(48) }, { id: "nosha" }] };
  assert.equal(materialCentre("doc:doc3", src), `sha:${sha.slice(0, 16)}`);
  assert.equal(sha.slice(0, 16).length, 16);
  assert.equal(materialCentre("doc:doc3:p4", src), `sha:${sha.slice(0, 16)}:p4`);
  assert.equal(materialCentre("footage:clip-x", src), "sha:ab12cd34ef56ab78");
  assert.equal(materialCentre("doc:doc9", src), "doc:doc9");
  assert.equal(materialCentre("footage:nosha", src), "footage:nosha");
  assert.equal(materialCentre("doc:doc3", null), "doc:doc3");
  assert.equal(materialCentre(null, src), null);
});

test("a centre resolved to a file's bytes blocks across a case's episodes; raw centres stay per draft", () => {
  const mk = (draft, caseSlug, centre, format = "clock") => ({ draft, key: `${format}-${draft}`, format, caseSlug, publishDate: "2026-11-01", coverKind: "map", coverStyle: `s${draft}`, path: `${draft}/p`, centre });
  const run = (pool) => live(planSlots(emptyQ(), pool, { today: "2026-12-14" }));
  const A = "sha:aaaaaaaaaaaaaaaa";
  assert.equal(run([mk("d1", "c1", A), mk("d2", "c1", A)]).length, 1, "same file, same case, two episodes: one clip");
  assert.equal(run([mk("d1", "c1", A), mk("d2", "c1", "sha:bbbbbbbbbbbbbbbb")]).length, 2, "different files");
  assert.equal(run([mk("d1", "c1", A), mk("d2", "c2", A)]).length, 2, "different cases");
  assert.equal(run([mk("d1", "c1", "doc:doc1"), mk("d2", "c1", "doc:doc1")]).length, 2, "raw centres are per draft");
});

test("a footage-library centre is case-wide material", () => {
  assert.equal(materialCentre("footage:lib-abc-12", { footage: [] }), "lib:abc-12");
  assert.equal(materialCentre("footage:lib-abc-12", null), "lib:abc-12");
  const mk = (draft, caseSlug, centre) => ({ draft, key: `footage-${draft}`, format: "footage", caseSlug, publishDate: "2026-11-01", coverKind: "map", coverStyle: `s${draft}`, path: `${draft}/p`, centre });
  assert.equal(live(planSlots(emptyQ(), [mk("d1", "c1", "lib:abc-12"), mk("d2", "c1", "lib:abc-12")], { today: "2026-12-14" })).length, 1);
});

test("a queued slot takes the pool's current centre on a replan; a posted slot keeps its own", () => {
  const A = "sha:aaaaaaaaaaaaaaaa";
  const mk = (draft, centre) => ({ draft, key: `clock-${draft}`, format: "clock", caseSlug: "c1", publishDate: "2026-11-01", coverKind: "map", coverStyle: `s${draft}`, path: `${draft}/p`, centre });
  const queued = { slots: [{ date: "2026-12-21", at: "2026-12-21T00:00:00Z", status: "queued", draft: "d1", key: "clock-d1", format: "clock", case: "c1", caseSlug: "c1", centre: "doc:doc3", path: "d1/p" }] };
  const q = planSlots(queued, [mk("d1", A), mk("d2", A)], { today: "2026-12-14" });
  assert.equal(live(q).length, 1, "the second clip of the same file is not added");
  assert.equal(q.slots.find((s) => s.draft === "d1").centre, A, "the queued slot's centre is refreshed");
  const posted = { slots: [{ date: "2026-12-13", status: "posted", draft: "d1", key: "clock-d1", format: "clock", case: "c1", centre: "doc:doc3" }] };
  const q2 = planSlots(posted, [mk("d1", A)], { today: "2026-12-14" });
  assert.equal(q2.slots.find((s) => s.status === "posted").centre, "doc:doc3");
});

test("a line break in spoken text is a hard piece boundary, the same in tts_clone.py and render-fal.mjs", async () => {
  const { chunk } = await import("./render-fal.mjs");
  const { spawnSync } = await import("node:child_process");
  const p74 = "The parole board is not going to retry 1989. It is not going to decide whether Jose Menendez abused his sons. Gascón said he believed it, Hochman called it lies, and Judge Ryan ruled it would not have changed the verdict. None of that is the board's question. The board's question is narrower and harder. Are these two men, today, a danger to the public?";
  const split = p74.replace(" Gascón", "\nGascón").replace(" None of that", "\nNone of that");
  // No line break: the paragraph chunks as it always has (two sentences ride with the status line).
  assert.deepEqual(chunk(p74).map((c) => c.slice(0, 12)), ["The parole b", "None of that"]);
  // A line break either side of a sentence makes it a piece of its own.
  const got = chunk(split);
  assert.equal(got.length, 3);
  assert.ok(got[1].startsWith("Gascón") && got[1].endsWith("verdict."));
  assert.equal(got.join(" "), p74, "no word is lost or moved");
  assert.deepEqual(chunk("One.\n\n  Two."), ["One.", "Two."]);
  // The local clone chunks identically: render-fal.mjs is a transcription of tts_clone.py and must stay one.
  const py = spawnSync("python", ["-I", "-c", "import json,sys,importlib.util as u;s=u.spec_from_file_location('t',sys.argv[1]);m=u.module_from_spec(s);s.loader.exec_module(m);print(json.dumps([m.chunk(t) for t in json.loads(sys.stdin.buffer.read().decode('utf-8'))]))", join(import.meta.dirname, "studio", "tts_clone.py")], { input: JSON.stringify([p74, split, "One.\n\n  Two."]), encoding: "utf8" });
  if (py.status !== 0) { assert.fail(`python could not load tts_clone.py: ${(py.stderr || "").slice(-300)}`); }
  assert.deepEqual(JSON.parse(py.stdout), [chunk(p74), got, chunk("One.\n\n  Two.")]);
});

// ---- the opening rule (reel-real/opening.mjs), 2026-12-22 ---------------------------------------------

test("the opening rule passes a clip that opens on a picture under a line, in either timeline's shape", () => {
  assert.equal(openingWhy(GOOD_OPENING), null);
  assert.equal(openingWhy({ hook: { text: "x", from: 0, to: 3.6 }, shots: [{ type: "footage", kind: "footage", a: 0, dur: 5 }, { type: "map", kind: "aerial", a: 5, dur: 3 }, { type: "end", a: 8, dur: 2 }] }), null);
});

test("the opening rule refuses what lost the viewers", () => {
  const hook = GOOD_OPENING.hook;
  // Petito, 2026-12-17: her face for two seconds, then a page of the report for more than seven.
  assert.match(openingWhy({ hook, shots: [{ kind: "footage", from: 0, to: 2 }, { kind: "doc", from: 2, to: 9.4 }] }), /a document at 2\.0 s/);
  // Every automatic reel up to 2026-12-22 opened on one of these.
  for (const [k, name] of [["doc", /a document at 0\.0 s/], ["map", /a map at 0\.0 s/], ["title", /a title card at 0\.0 s/]]) assert.match(openingWhy({ hook, shots: [{ type: k, a: 0, dur: 2.5 }, { type: "footage", a: 2.5, dur: 9 }] }), name);
  assert.match(openingWhy({ hook, shots: [{ kind: "photo", from: 0, to: 6 }, { kind: "doc", from: 6, to: 13 }] }), /holds a page of text for 7\.0 s/);
  assert.match(openingWhy({ shots: GOOD_OPENING.shots }), /nothing is written on its first frame/);
  assert.match(openingWhy({ hook: { text: "x", from: 1, to: 4 }, shots: GOOD_OPENING.shots }), /has to be up by/);
  assert.match(openingWhy({ hook, shots: [{ id: "old", from: 0, to: 3 }] }), /before the opening rule/);
  assert.match(openingWhy(null), /before the opening rule/);
  assert.match(openingWhyIn(join(tmpdir(), "no-such-clip")), /no timeline/);
});

test("the weekly builder gives its first seconds to the released video when there is one", () => {
  const plan = [{ type: "doc", a: 0, dur: 2.5, item: "l1" }, { type: "map", a: 2.5, dur: 2.5, item: "l1" }, { type: "doc", a: 5, dur: 3, item: "l2" }];
  const out = footageFirst(plan, "fbi1");
  assert.deepEqual(out.map((s) => s.type), ["footage", "footage", "doc"]);
  assert.deepEqual(out.map((s) => [s.a, s.dur, s.item]), plan.map((s) => [s.a, s.dur, s.item]), "the times and lines do not move");
  assert.equal(footageFirst(plan, undefined), plan, "no video, no change: the rule then keeps it out");
  const items = [{ id: "l1", kind: "voice", at: 0.08, dur: 7, cand: { docs: [{ doc: "d1", page: 1, from: 0, to: 4 }], footage: [], places: ["p1"] } }];
  const built = defaultPicture(items, { material: { documents: [{ id: "d1" }], footage: [{ id: "fbi1", kind: "video" }] }, places: [{ id: "p1" }], endAt: 7.3 });
  assert.equal(openingWhy({ hook: GOOD_OPENING.hook, shots: built }), null);
});

test("a clip whose opening breaks the rule is neither planned nor posted", () => {
  const f = postFixture();
  writeOpening(join(f.drafts, "e-ok", "clips", "tape"), { hook: GOOD_OPENING.hook, shots: [{ kind: "doc", from: 0, to: 4 }] });
  assert.ok(!buildPool(f.drafts, { today: "2026-12-14" }).pool.some((c) => c.draft === "e-ok"));
  const r = todaysItems({ slots: [f.slot("2026-12-14", "e-ok", "tape")] }, { today: "2026-12-14", draftsDir: f.drafts });
  assert.equal(r[0].ready, false);
  assert.match(r[0].reason, /a document at 0\.0 s/);
  rmSync(f.root, { recursive: true, force: true });
});

test("postDays keeps clips to the posting days and leaves the rest skipped", () => {
  const pool = [0, 1, 2, 3].map((i) => ({ draft: `d${i}`, key: "moment", format: "moment", caseSlug: `c${i}`, publishDate: "2026-11-01", coverKind: null, coverStyle: null, path: `p${i}`, centre: null }));
  const q = planSlots({ slots: [] }, pool, { today: "2026-12-22", postDays: [2, 5] }); // a Tuesday
  assert.deepEqual(q.slots.filter((s) => s.status === "queued").map((s) => s.date), ["2026-12-22", "2026-12-25", "2026-12-29", "2027-01-01"]);
  assert.equal(q.slots.find((s) => s.date === "2026-12-23").reason, "not a posting day");
});
