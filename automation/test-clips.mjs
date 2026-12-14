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
