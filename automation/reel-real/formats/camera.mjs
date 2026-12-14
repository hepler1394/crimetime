// Format 8, On camera: Cory tells one detail himself. Each Monday, after the episode publishes, he is
// sent three to five sentences of the script (the strangest detail first, where the accused stands
// last) and a picture of the document the first one comes from. He films himself reading them and
// sends the video back; it becomes a clip with him in the top 55 percent and the document, the line
// highlighted, below.
//
// His reading is checked against the sentences he was given. One ASR pass over the recording is
// aligned to the sentences (never the whole script, never a second guess at what he said): each
// sentence is found in the order he was given them, the last full take of it when he stumbled and
// started over, and everything between sentences (the restart, "um", the breath before the next one)
// is cut out. A name, a number or a negation that is not the script's holds the clip (recording-
// captions.mjs `agree`); every other difference is left to the clip audit, which listens to the
// finished file against the sentences. There is no cloned voice here, so the AI-generated label is off.
//
// How the video reaches this PC is the one piece that is not built. The agent relay carries text only
// ({ agent, to, body }), and Hermes's Telegram gateway caches images, audio and documents but has no
// route that saves a video into studio/oncamera/<episode id>/. Until one exists ROUTE_LANDS stays
// false: `variants` answers "no route for Cory's video yet" and the Monday message is not sent (it
// would ask for a reply nobody receives). A video placed in that folder by hand is still used.
import { existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join, dirname, basename, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { usable, opensCold, byOf, seriesHook, HOOK_LINES } from "../lines.mjs";
import { pronounSubject } from "../select.mjs";
import { standaloneStatus } from "../status.mjs";
import { agree } from "../recording-captions.mjs";
import { tokens } from "../../audio-compare.mjs";

export const NAME = "camera";
export const SECONDS = [20, 42];
export const ROUTE_LANDS = false;
export const NO_ROUTE = "no route for Cory's video yet";
// Three to five sentences, read in about 18 to 33 s at Cory's pace; the end card adds 3.9 s.
export const SENTENCES = [3, 5];
export const WORDS_BETWEEN = [48, 85];
const HERE = dirname(fileURLToPath(import.meta.url));
const AUTO = join(HERE, "..", "..");
export const oncameraDir = (id) => join(AUTO, "studio", "oncamera", id);
const VIDEO = /\.(mp4|mov|m4v|webm)$/i;

/* ------------------------------------------------------------------ what Cory is sent */

const norm = (s) => tokens(String(s)).join(" ");
const strength = (c) => (c.docs[0] ? c.docs[0].score * (1 + 0.25 * c.docs[0].distinctive) : 0);

// The sentence a series part 1 opens on, when the episode has one built: the clip record keeps its
// on-screen hook, which is the first words of that sentence.
function seriesOpener(prep, pool) {
  const h = (prep.ep?.clips || []).find((c) => c.key === "series-1")?.hook;
  const want = norm(String(h || "").replace(/\.\.\.$/, ""));
  return want ? pool.find((c) => norm(c.text).startsWith(want) || norm(c.text).includes(want)) || null : null;
}

/**
 * cameraScript(prep) -> { sentences: Cand[], page: { doc, page, from, to } } | { hold }
 * Three to five sentences to read aloud: the opener first (the series part 1 hook when the episode
 * has one, else the sentence with the strongest document behind it that reads cold), the sentences
 * that follow it in the script, and the status statement last, as the end card would give it. The
 * page is where the opener's document line is.
 */
export function cameraScript(prep) {
  const by = prep.byN?.size ? prep.byN : byOf(prep);
  const st = standaloneStatus(prep.cands, by);
  if (st?.hold) return { hold: st.hold };
  const tail = st ? st.ns.map((n) => by.get(n)).filter(Boolean) : [];
  if (tail.length > 2) return { hold: `the status statement runs ${tail.length} sentences, too many to read in a clip of ${SENTENCES[1]}` };
  const tailSet = new Set(tail.map((c) => c.n));
  const tailWords = tail.reduce((a, c) => a + c.words, 0);
  const pool = usable(prep.cands, byOf(prep)).filter((c) => c.docs?.length && !c.question && !c.status && !c.inQuote && !tailSet.has(c.n) && c.words >= 6 && c.words <= 35 && opensCold(c.text) && !pronounSubject(c.text));
  if (!pool.length) return { hold: "no sentence with a document behind it reads cold enough to open a clip" };
  const first = seriesOpener(prep, pool);
  const ranked = [...(first ? [first] : []), ...pool.filter((c) => c !== first).sort((a, b) => strength(b) - strength(a) || a.n - b.n)];
  const why = [];
  for (const hook of ranked) {
    const out = [hook];
    let words = hook.words + tailWords;
    for (let n = hook.n + 1; out.length < SENTENCES[1] - tail.length; n++) {
      const c = by.get(n);
      if (!c || tailSet.has(n) || c.question || c.words > 40 || words + c.words > WORDS_BETWEEN[1]) break;
      out.push(c); words += c.words;
    }
    const all = [...out, ...tail];
    if (all.length < SENTENCES[0]) { why.push(`from sentence ${hook.n} only ${all.length} sentence(s) can be read in a row`); continue; }
    if (words < WORDS_BETWEEN[0]) { why.push(`from sentence ${hook.n} the reading would be ${words} words`); continue; }
    const d = hook.docs[0];
    return { sentences: all, page: { doc: d.doc, page: d.page, from: d.from, to: d.to } };
  }
  return { hold: `no run of sentences makes a reading of ${WORDS_BETWEEN[0]} to ${WORDS_BETWEEN[1]} words: ${why.slice(0, 3).join("; ")}` };
}

/* --------------------------------------------------------- finding the sentences in his reading */

// Longest common subsequence of two key lists, as index pairs.
function lcs(a, b) {
  const m = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1]);
  const pairs = []; let i = 0, j = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; } else if (m[i + 1][j] >= m[i][j + 1]) i++; else j++; }
  return pairs;
}
const keyOf = (w) => norm(typeof w === "string" ? w : w.w);

/**
 * locateReading(sentences, heard) -> { spans: [{ n, text, i, j }] } | { hold }
 * sentences: [{ n, text }] in the order he was given them; heard: one ASR pass, [{ w, s, e }].
 * Each sentence is looked for after the one before it: the window of the transcript that shares the
 * most of its words, the latest such window when he read it more than once, so a restart is left
 * behind. i and j are the first and last transcript word of the sentence. A sentence that is not
 * there, or whose name, number or negation is not the script's, holds the clip.
 */
export function locateReading(sentences, heard) {
  const H = heard.map(keyOf);
  const spans = [];
  let cursor = 0;
  for (const S of sentences) {
    const words = String(S.text).split(/\s+/).filter(Boolean);
    const E = words.map(keyOf);
    // The first window that shares the most words; then, if he read the sentence again within a
    // sentence's length of it (a restart), the latest take that is as good.
    let best = null;
    for (let s = cursor; s < H.length; s++) {
      const pairs = lcs(E, H.slice(s, s + Math.ceil(E.length * 1.5) + 2));
      if (pairs.length && (!best || pairs.length > best.pairs.length || (pairs.length === best.pairs.length && s < best.s + E.length))) best = { s, pairs };
    }
    const need = Math.max(1, Math.ceil(E.length * 0.6));
    if (!best || best.pairs.length < need) return { hold: `sentence ${S.n} ("${S.text.slice(0, 60)}") is not in the recording: ${best ? best.pairs.length : 0} of its ${E.length} words were heard` };
    const [i0, j0] = best.pairs[0], [i1, j1] = best.pairs[best.pairs.length - 1];
    const i = Math.max(cursor, best.s + j0 - i0), j = Math.min(H.length - 1, best.s + j1 + (E.length - 1 - i1));
    const verdict = agree(words, heard.slice(i, j + 1));
    if (!verdict.ok) return { hold: `Cory's reading of sentence ${S.n} is not the script's: ${verdict.why}` };
    spans.push({ n: S.n, text: S.text, i, j });
    cursor = j + 1;
  }
  return { spans };
}

// The quietest moment of a file between two times, so a cut never lands on a word.
function quietest(levels, file, a, b) {
  if (!(b > a)) return a;
  const L = levels(file, a, b);
  if (!L.length) return (a + b) / 2;
  return L.reduce((m, x) => (x.db < m.db ? x : m)).t;
}

/**
 * Cut points for each located sentence: in the pause before its first word and after its last, at
 * the quietest moment of that pause. -> [{ n, text, start, end, words }] with the words' times
 * relative to the cut, as build.mjs wants them.
 */
export function cutReading(spans, heard, file, levels) {
  return spans.map((sp, k) => {
    const first = heard[sp.i], last = heard[sp.j];
    const prevEnd = k ? heard[spans[k - 1].j].e : 0, nextStart = k + 1 < spans.length ? heard[spans[k + 1].i].s : last.e + 0.6;
    const start = +Math.max(0, quietest(levels, file, Math.max(prevEnd + 0.02, first.s - 0.45), first.s - 0.05)).toFixed(3);
    const end = +quietest(levels, file, last.e + 0.05, Math.min(nextStart - 0.03, last.e + 0.5)).toFixed(3);
    const words = heard.slice(sp.i, sp.j + 1).map((w) => ({ ...w, s: +(w.s - start).toFixed(2), e: +(w.e - start).toFixed(2) }));
    return { n: sp.n, text: sp.text, start, end: Math.max(end, +(last.e + 0.05).toFixed(3)), words };
  });
}

/* ------------------------------------------------------------------------- the format */

const slug = (f) => basename(f, extname(f)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "video";

export function videosOf(dir) {
  try { return readdirSync(dir).filter((f) => VIDEO.test(f) && statSync(join(dir, f)).size > 0).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).map((f) => join(dir, f)); } catch { return []; }
}

// What Cory was sent, when he was sent it: the sentences he read are the sentences checked, even if the
// script has been touched since.
const sentPath = (dir) => join(dir, "script.json");
function readSent(dir) { try { return JSON.parse(readFileSync(sentPath(dir), "utf8")); } catch { return null; } }

// The sentences the recording is checked against, as Cands from the episode: what he was sent, else what he would be.
function scriptFor(prep, dir) {
  const sent = readSent(dir);
  if (!sent) return cameraScript(prep);
  const by = prep.byN?.size ? prep.byN : byOf(prep);
  const sentences = [];
  for (const s of sent.sentences) {
    const c = by.get(s.n);
    if (!c || norm(c.text) !== norm(s.text)) return { hold: `sentence ${s.n} of the script was changed after it was sent to Cory; the recording was read from the old text` };
    sentences.push(c);
  }
  return { sentences, page: sent.page };
}

const bottomFor = (c, page) => {
  const here = (c.docs || []).find((d) => d.doc === page.doc && d.page === page.page);
  const r = here ? [here.from, here.to] : [page.from, page.to];
  // A sentence the page does not bear out is shown with the page, nothing highlighted.
  return here ? { type: "doc", doc: page.doc, page: page.page, hl: [r], range: r } : { type: "doc", doc: page.doc, page: page.page, hl: [], wide: true, range: r };
};

const defaultAsr = async (file, outFile) => {
  const { asr } = await import("../items.mjs");
  if (!existsSync(outFile)) { await mkdir(dirname(outFile), { recursive: true }); asr(file, outFile); }
  return JSON.parse(await readFile(outFile, "utf8")).words;
};

export default {
  name: NAME, seconds: SECONDS, aerialMax: 0, clone: false,
  // The words are Cory's own, not the episode's voice track.
  narrationSource: "the on-camera recording of Cory reading sentences of the script",
  wordsNote: " The words are Cory's, read from the episode's script.",

  variants: async (prep, ctx = {}) => {
    const dir = ctx.cameraDir || (prep?.id ? oncameraDir(prep.id) : null);
    const files = dir ? videosOf(dir) : [];
    if (!files.length) return { none: ROUTE_LANDS ? "Cory has not sent a video for this episode" : NO_ROUTE };
    return files.map((file) => ({ key: `camera-${slug(file)}`, file }));
  },

  plan: async (prep, variant, ctx = {}) => {
    const dir = ctx.cameraDir || oncameraDir(prep.id);
    const script = scriptFor(prep, dir);
    if (script.hold) return { hold: script.hold };
    const { sentences, page } = script;
    const file = variant.file;
    const doc = prep.material?.documents?.find((d) => d.id === page.doc);
    if (!doc && !ctx.dry) return { hold: `the page the reading is shown over (${page.doc}) is not in the episode's material` };
    const cand = (c) => ({ docs: (c.docs || []).slice(0, 2), footage: [], places: [], status: !!c.status });
    const mk = (cuts) => cuts.map((c, k) => {
      const orig = sentences.find((s) => s.n === c.n);
      return { id: `cam${k + 1}`, kind: "camera", src: file, start: c.start, end: c.end, text: c.text, words: c.words, cand: cand(orig), n: [c.n], bottom: bottomFor(orig, page) };
    });
    let items;
    if (ctx.dry) {
      // A plan alone does not listen: each sentence at a reading pace.
      let t = 0;
      items = mk(sentences.map((c) => { const start = t; t += c.words / 2.6 + 0.5; return { n: c.n, text: c.text, start: +start.toFixed(2), end: +(t - 0.4).toFixed(2), words: [] }; }));
    } else {
      const work = join(prep.dir, "clips", variant.key, "work");
      let heard;
      try { heard = await (ctx.asr || defaultAsr)(file, join(work, "camera-asr.json")); } catch (e) { return { hold: `Cory's recording could not be transcribed: ${e.message}` }; }
      const located = locateReading(sentences, heard);
      if (located.hold) return { hold: located.hold };
      const levels = ctx.levels || (await import("../locate.mjs")).levels;
      items = mk(cutReading(located.spans, heard, file, levels));
    }
    const hookText = seriesHook(items[0].text);
    return { items, hookText, hookLines: HOOK_LINES, coverKinds: ["camera"], centre: `doc:${page.doc}` };
  },
};

/* --------------------------------------------------------------------- the Monday message */

const caption = (prep, script) => {
  const d = prep.material?.documents?.find((x) => x.id === script.page.doc);
  return `${d?.title || "The document"}, page ${script.page.page}${d?.officeName ? `. ${d.officeName}` : ""}`;
};
const publicUrl = (prep, script) => {
  const d = prep.material?.documents?.find((x) => x.id === script.page.doc);
  const u = d?.url || d?.via || "";
  return u && /\.pdf($|\?)/i.test(u) ? `${u}#page=${script.page.page}` : u;
};

/**
 * askCory(id, deps) -> { sent, why? }
 * The Monday message for a published episode: the sentences, then the page they come from. Never
 * throws; sends nothing while ROUTE_LANDS is false (no way to receive the reply), when this episode
 * was already asked, or when no reading can be made of its script. What was sent is saved beside
 * where his video will land (script.json), and that is what his reading is checked against.
 */
export async function askCory(id, { route = ROUTE_LANDS, prepare = null, notify = null, notifyPhoto = null, pageImage = null, dir = oncameraDir(id), say = console.log } = {}) {
  try {
    if (!route) { say(`camera: not asking Cory for a video of ${id}: ${NO_ROUTE}.`); return { sent: false, why: NO_ROUTE }; }
    if (existsSync(sentPath(dir))) { say(`camera: Cory was already asked about ${id}.`); return { sent: false, why: "already asked" }; }
    const prep = await (prepare || (await import("../prepare.mjs")).prepareEpisode)(id, { say });
    const script = cameraScript(prep);
    if (script.hold) { say(`camera: nothing to ask Cory about ${id}: ${script.hold}`); return { sent: false, why: script.hold }; }
    const send = notify || (await import("../../notify-cory.mjs")).notifyCory;
    const text = [`CrimeTimeSnacks, on camera: "${prep.ep.title}" is out. Film yourself reading these ${script.sentences.length} sentences, vertical, in one take, and send the video back as a reply. Read them word for word: a changed name, number or not holds the clip, and a restart or a pause between sentences is cut.`, "",
      ...script.sentences.map((c, k) => `${k + 1}. ${c.text}`), "", `The page they come from: ${caption(prep, script)}.`].join("\n");
    if (!(await send(text))) return { sent: false, why: "the message did not send" };
    await mkdir(dir, { recursive: true });
    await writeFile(sentPath(dir), JSON.stringify({ id, sentAt: new Date().toISOString(), page: script.page, sentences: script.sentences.map((c) => ({ n: c.n, text: c.text })) }, null, 2));
    try {
      const img = await (pageImage || defaultPageImage)(prep, script.page);
      const photo = notifyPhoto || (await import("../../notify-cory.mjs")).notifyCoryPhoto;
      await photo(img, caption(prep, script), { url: publicUrl(prep, script) });
    } catch (e) { say(`camera: the page did not send (${e.message}).`); }
    return { sent: true };
  } catch (e) { say(`camera: ${e.message}`); return { sent: false, why: e.message }; }
}

// The page as a picture, identifiers covered, from the same renderer the clip's shots use.
async function defaultPageImage(prep, page) {
  const { makeShotCtx } = await import("../shots.mjs");
  const work = join(prep.REEL, "work");
  await mkdir(work, { recursive: true });
  const ctx = makeShotCtx({ material: prep.material, work, srcRoot: prep.REEL, items: [] });
  return ctx.pageImg(ctx.dById.get(page.doc), page.page, true);
}
