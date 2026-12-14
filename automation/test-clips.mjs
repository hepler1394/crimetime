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

const statusCands = [{ n: 3, text: "Something else.", status: false }, { n: 40, text: "He has pleaded not guilty.", status: true }];

test("endStatusFor returns the status sentence when no item carries it", () => {
  assert.equal(endStatusFor([{ kind: "voice", n: [3] }], statusCands), "He has pleaded not guilty.");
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

test("the format registry names every format, and each stub says it is not built", async () => {
  assert.deepEqual(Object.keys(FORMATS).sort(), ["camera", "clock", "episode", "file", "footage", "series", "tape", "twostories", "update"]);
  for (const [name, f] of Object.entries(FORMATS)) {
    assert.equal(f.name, name);
    assert.ok(Array.isArray(f.seconds) && f.seconds[0] < f.seconds[1], name);
    assert.equal(typeof f.aerialMax, "number");
    assert.equal(typeof f.clone, "boolean");
    if (name !== "episode") assert.deepEqual(await f.variants({}), { none: "not built yet" });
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
