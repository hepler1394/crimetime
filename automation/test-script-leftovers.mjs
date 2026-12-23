// The leftovers check (script-leftovers.mjs): what two reads of a script have to agree on before a run comes out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { agreed } from "./script-leftovers.mjs";
const script = Array.from({ length: 30 }, (_, i) => `Paragraph ${i}.`);
const run = (from, to, more = {}) => ({ from, to, toldAt: [2, 3], onlyHere: [], why: "retold", ...more });

test("only the paragraphs both reads name come out", () => {
  assert.deepEqual(agreed([run(12, 18)], [run(14, 20)], script).map((r) => [r.from, r.to]), [[14, 18]]);
  assert.deepEqual(agreed([run(12, 14)], [run(16, 18)], script), []);
});
test("a fact either read says is told only there is kept", () => {
  assert.deepEqual(agreed([run(12, 15, { onlyHere: ["the indictment"] })], [run(12, 15)], script)[0].onlyHere, ["the indictment"]);
});
test("a run has to point back at an earlier telling, and be more than one paragraph", () => {
  assert.deepEqual(agreed([run(12, 15, { toldAt: [20] })], [run(12, 15, { toldAt: [20] })], script), []);
  assert.deepEqual(agreed([run(12, 12)], [run(12, 12)], script), []);
  assert.deepEqual(agreed([run(12, 13)], [run(13, 14)], script), []);
});
test("the opening and numbers outside the script are never a run", () => {
  assert.deepEqual(agreed([run(0, 3)], [run(0, 3)], script), []);
  assert.deepEqual(agreed([run(25, 40)], [run(25, 40)], script), []);
});
test("a paragraph the cut already emptied does not split a run", () => {
  const s = [...script]; s[14] = "";
  assert.deepEqual(agreed([run(12, 16)], [run(12, 16)], s).map((r) => [r.from, r.to]), [[12, 16]]);
});
test("two runs stay two", () => {
  assert.deepEqual(agreed([run(8, 10), run(20, 22)], [run(8, 10), run(20, 22)], script).map((r) => [r.from, r.to]), [[8, 10], [20, 22]]);
});
