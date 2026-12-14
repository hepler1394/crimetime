// What a reel is made of once its sentences are chosen: the cuts, the released recordings that
// play after the sentence that quotes them, and their length. Shared by the weekly reel and the
// short-video formats, so a change to how a line is cut is made once.
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { locate } from "./locate.mjs";
import { tokens } from "../audio-compare.mjs";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");

export const asr = (file, outFile) => {
  const r = spawnSync("python", [join(here, "studio", "asr_words.py"), file, outFile], { encoding: "utf8", windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  if (r.status !== 0) throw new Error(`asr: ${(r.stderr || "").slice(-300)}`);
};

// Where a quoted line is heard in a released recording: from just before its first word to just
// after its last, with the script's own words for the caption.
export function quoteSpan(f, quote) {
  const q = tokens(quote), H = f.heard;
  let best = null;
  for (let i = 0; i < H.length; i++) {
    let k = 0, j = i;
    const got = [];
    while (j < H.length && k < q.length && j - i < q.length + 4) { const t = tokens(H[j].w); if (t.some((x) => q.slice(k).includes(x))) { got.push(j); k = q.indexOf(t.find((x) => q.slice(k).includes(x)), k) + 1; } j++; }
    if (got.length >= Math.max(2, q.length * 0.6) && (!best || got.length > best.length)) best = got;
  }
  if (!best) return null;
  const a = H[best[0]], b = H[best[best.length - 1]];
  const start = Math.max(0, a.s - 0.3), end = Math.min(f.seconds, b.e + 0.45);
  const shown = quote.split(/\s+/);
  const capWords = shown.map((w, i) => ({ w: (i === 0 ? "“" : "") + w + (i === shown.length - 1 ? "”" : ""), t: +((H[best[Math.min(best.length - 1, Math.round((i * (best.length - 1)) / Math.max(1, shown.length - 1)))]].s - start)).toFixed(2) }));
  return { start: +start.toFixed(3), end: +end.toFixed(3), capWords };
}

// Bring along the neighbours a sentence cannot be cut away from.
export function withNeighbours(lines, by) {
  const out = [];
  for (const n of lines) {
    const c = by.get(n);
    if (c.joinPrev != null && !out.includes(c.joinPrev) && !lines.includes(c.joinPrev)) out.push(c.joinPrev);
    if (!out.includes(n)) out.push(n);
    if (c.joinNext != null && !lines.includes(c.joinNext) && !out.includes(c.joinNext)) out.push(c.joinNext);
  }
  return out;
}

// Consecutive sentences become one cut, so a pause is never cut twice.
export async function makeItems({ dir, lines, by, material }) {
  const groups = [];
  for (const n of lines) {
    const c = by.get(n), g = groups[groups.length - 1];
    if (g && g.last.n + 1 === c.n) { g.text += " " + c.text; g.last = c; g.cands.push(c); }
    else groups.push({ text: c.text, last: c, cands: [c] });
  }
  const located = await locate(dir, groups.map((g, k) => ({ id: `line${k + 1}`, text: g.text })));
  const items = [];
  located.forEach((L, k) => {
    const cs = groups[k].cands;
    const cand = { docs: cs.flatMap((c) => c.docs).slice(0, 2), footage: cs.flatMap((c) => c.footage), places: [...new Set(cs.flatMap((c) => c.places))], status: cs.some((c) => c.status) };
    items.push({ ...L, kind: "voice", cand, n: cs.map((c) => c.n) });
    // A released recording the sentence quotes plays right after it.
    const au = cand.footage.find((x) => x.kind === "audio" && x.quote);
    if (au) {
      const f = material.footage.find((x) => x.id === au.id);
      const span = quoteSpan(f, au.quote);
      if (span) items.push({ id: `rec${k + 1}`, kind: "audio", footageId: f.id, quote: au.quote, ...span, doc: cand.docs[0] || null });
    }
  });
  return items;
}

// Seconds, including the end card.
export const lengthOf = (items) => items.reduce((a, it) => a + (it.end - it.start) - 0.1, 0) + 3.9;
