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

test("the format registry names every format, and each stub says it is not built (series, clock and twostories are built)", async () => {
  assert.deepEqual(Object.keys(FORMATS).sort(), ["camera", "clock", "episode", "file", "footage", "series", "tape", "twostories", "update"]);
  for (const [name, f] of Object.entries(FORMATS)) {
    assert.equal(f.name, name);
    assert.ok(Array.isArray(f.seconds) && f.seconds[0] < f.seconds[1], name);
    assert.equal(typeof f.aerialMax, "number");
    assert.equal(typeof f.clone, "boolean");
    if (name !== "episode" && name !== "series" && name !== "clock" && name !== "twostories") assert.deepEqual(await f.variants({}), { none: "not built yet" });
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
    const k = kick[e.slug];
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
