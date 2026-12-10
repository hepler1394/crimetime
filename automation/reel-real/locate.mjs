// Finds each narration line in the audited voice track (voice.wav) by the audit's own word
// timings (audit-words.json), and cuts inside the pauses either side: on the voice itself, not
// on the transcriber's word times, which put a soft onset late ("Investigators" heard 0.24 s
// after it begins, Delphi). Where a pause is never truly quiet (a breath), the cut goes at its
// quietest point. Never a cut through sound.
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tokens } from "../audio-compare.mjs";
import { spoken } from "../pronounce.mjs";

const lcs = (a, b) => {
  const m = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1]);
  const pairs = []; let i = 0, j = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; } else if (m[i + 1][j] >= m[i][j + 1]) i++; else j++; }
  return pairs;
};

// 10 ms levels of a file between two times.
export function levels(file, a, b) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-ss", a.toFixed(3), "-t", (b - a).toFixed(3), "-i", file, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 64e6, windowsHide: true });
  const s = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 2));
  const out = [];
  for (let i = 0; i + 160 <= s.length; i += 160) { let q = 0; for (let j = i; j < i + 160; j++) q += s[j] * s[j]; out.push({ t: a + i / 16000, db: 10 * Math.log10(q / 160 / 1073741824 + 1e-12) }); }
  return out;
}

// lines: [{ id, text }] with text word for word from the script. Returns them with start, end,
// words (relative to the cut), matched share and the pauses either side.
// A word's sound skeleton, so the transcriber's spelling of a name ("Brian" for Bryan, a
// respelled surname) still lines up: consonants only, soft c as s, z as s, c and q as k.
const key = (w) => (/^[a-z]{3,}$/.test(w) ? w.replace(/x/g, "ks").replace(/c(?=[eiy])/g, "s").replace(/z/g, "s").replace(/[cq]/g, "k").replace(/ph/g, "f").replace(/[aeiouyhw]/g, "").replace(/(.)\1+/g, "$1") || w : w);

export async function locate(draftDir, lines) {
  const voice = join(draftDir, "voice.wav");
  const heard = JSON.parse(await readFile(join(draftDir, "audit-words.json"), "utf8")).words;
  const toks = []; heard.forEach((h, wi) => tokens(h.w).forEach((t) => toks.push({ t: key(t), wi })));
  const out = [];
  for (const L of lines) {
    const exp = tokens(spoken(L.text)).map(key);
    let best = null;
    for (let s = 0; s < toks.length; s++) {
      if (toks[s].t !== exp[0] && toks[s].t !== exp[1] && toks[s].t !== exp[2]) continue;
      const win = toks.slice(s, s + Math.ceil(exp.length * 1.4) + 2);
      const pairs = lcs(exp, win.map((x) => x.t));
      if (!best || pairs.length > best.pairs.length) best = { s, pairs, win };
    }
    if (!best || best.pairs.length < Math.max(2, exp.length * 0.6)) throw new Error(`"${L.text.slice(0, 60)}" was not found in the voice track (best ${best ? best.pairs.length : 0} of ${exp.length} words)`);
    const { pairs, win } = best;
    // A common word also matches its twin in the sentence before or after; drop stranded ends,
    // then re-attach script words sitting right before the run.
    const stranded = (a, b) => (b[1] - a[1]) - (b[0] - a[0]) > 2;
    while (pairs.length > 2 && stranded(pairs[0], pairs[1])) pairs.shift();
    while (pairs.length > 2 && stranded(pairs[pairs.length - 2], pairs[pairs.length - 1])) pairs.pop();
    while (pairs[0][0] > 0 && pairs[0][1] > 0 && win[pairs[0][1] - 1].t === exp[pairs[0][0] - 1]) pairs.unshift([pairs[0][0] - 1, pairs[0][1] - 1]);
    // Script words after the last match that were heard right after it (a last word heard oddly).
    let first = win[pairs[0][1]].wi, last = win[pairs[pairs.length - 1][1]].wi;
    // Script words after the last match: the sentence runs on to its own end (a full stop, or a
    // pause), never cut where the transcriber's spelling stopped matching ("4:25" heard ",025").
    const ends = (w) => /[.?!]["”']?$/.test(w);
    const missingTail = exp.length - 1 - pairs[pairs.length - 1][0];
    for (let k = 0; missingTail > 0 && k < missingTail + 2 && last < heard.length - 1 && !ends(heard[last].w) && heard[last + 1].s - heard[last].e < 0.2; k++) last++;
    const missingHead = pairs[0][0];
    for (let k = 0; missingHead > 0 && k < missingHead + 2 && first > 0 && !ends(heard[first - 1].w) && heard[first].s - heard[first - 1].e < 0.2; k++) first--;
    const w0 = heard[first], w1 = heard[last];
    const prevEnd = first > 0 ? heard[first - 1].e : 0, nextStart = last < heard.length - 1 ? heard[last + 1].s : w1.e + 1;
    const prof = levels(voice, Math.max(0, prevEnd - 0.1), nextStart + 0.1);
    const quiet = (a, b) => prof.filter((p) => p.t >= a && p.t < b).every((p) => p.db < -45);
    let onset = w0.s;
    for (let tt = w0.s; tt > prevEnd; tt -= 0.01) { onset = tt; if (quiet(tt - 0.06, tt)) break; }
    let offset = w1.e;
    for (let tt = w1.e; tt < nextStart; tt += 0.01) { offset = tt; if (quiet(tt, tt + 0.08)) break; }
    let start = Math.max(prevEnd + 0.03, onset - 0.08);
    // As much air after the last word as the pause allows: the piece fades out and overlaps the
    // next only inside it, never over the last syllable (Kohberger "1:56", 2026-12-09).
    let end = Math.min(nextStart - 0.03, offset + 0.14);
    const at = (t) => (prof.find((p) => p.t >= t) || prof[prof.length - 1]).db;
    if (at(start) > -45) {
      const pool = prof.filter((p) => p.t >= prevEnd + 0.02 && p.t <= w0.s - 0.1);
      if (pool.length) { const floor = Math.min(...pool.map((p) => p.db)); start = pool.filter((p) => p.db <= floor + 3).pop().t; }
    }
    if (at(end - 0.03) > -45) {
      const pool = prof.filter((p) => p.t >= w1.e + 0.06 && p.t <= nextStart - 0.02);
      if (pool.length) { const floor = Math.min(...pool.map((p) => p.db)); end = pool.find((p) => p.db <= floor + 3).t + 0.01; }
    }
    // How loud the voice is where it is cut: a line the clone ran into its neighbour with no
    // pause cannot be cut clean, and the reel audit would hold it (CLIPPED, SEAM).
    const loudest = (a, b) => Math.max(...prof.filter((p) => p.t >= a && p.t <= b).map((p) => p.db), -90);
    const startDb = loudest(start - 0.005, start + 0.03), endDb = loudest(end - 0.03, end + 0.005);
    // The air either side of the words, inside the cut: the build fades and overlaps within it.
    const loud = prof.filter((p) => p.t >= start && p.t <= end && p.db > -38);
    const headAir = loud.length ? Math.max(0, loud[0].t - start) : 0, tailAir = loud.length ? Math.max(0, end - loud[loud.length - 1].t - 0.01) : 0;
    // The reel audit hears a join as sound above -33 dB or above the speech level less 10 dB; a cut
    // is tight on the same terms, with a dB to spare.
    const voiced = prof.filter((p) => p.t >= w0.s && p.t <= w1.e && p.db > -45).map((p) => p.db).sort((x, y) => x - y);
    const speech = voiced.length ? voiced[Math.floor(voiced.length / 2)] : -26;
    const limit = Math.min(-36, speech - 11);
    const tight = [startDb > limit ? `starts on sound (${startDb.toFixed(0)} dB, ${(w0.s - prevEnd).toFixed(2)} s after the word before)` : "", endDb > limit ? `ends on sound (${endDb.toFixed(0)} dB, ${(nextStart - w1.e).toFixed(2)} s before the next word)` : ""].filter(Boolean).concat(headAir < 0.07 ? [`no room before the first word (${headAir.toFixed(2)} s of air)`] : [], tailAir < 0.03 ? [`no room after the last word (${tailAir.toFixed(2)} s of air)`] : []).join("; ");
    const words = heard.slice(first, last + 1).map((h) => ({ w: h.w, s: +(h.s - start).toFixed(2), e: +(h.e - start).toFixed(2), p: h.p }));
    out.push({ ...L, matched: +(pairs.length / exp.length).toFixed(2), start: +start.toFixed(3), end: +end.toFixed(3), dur: +(end - start).toFixed(2),
      gapBefore: +(w0.s - prevEnd).toFixed(2), gapAfter: +(nextStart - w1.e).toFixed(2), startDb: +startDb.toFixed(1), endDb: +endDb.toFixed(1), headAir: +headAir.toFixed(3), tailAir: +tailAir.toFixed(3), tight: tight || null, tightStart: startDb > limit || headAir < 0.07, tightEnd: endDb > limit || tailAir < 0.03, heardText: words.map((w) => w.w).join(" "), words });
  }
  return out;
}
