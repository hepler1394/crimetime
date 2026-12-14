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

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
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
