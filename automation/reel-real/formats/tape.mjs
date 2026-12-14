// Format 1, The tape: a recording an agency or a court released, played as itself over a dark
// screen with a large waveform and its own words captioned as they are spoken. One sentence of the
// script comes before it (who, where, when) and one after (where the case stands, else the line
// that follows). The recording is at least 60 percent of the speech in the clip; when it is not,
// the opening sentence goes first.
//
// Nothing is rewritten and nothing is added: the narration is sentences of the script and the
// middle is the recording as released. Its words are captioned from the recording
// (recording-captions.mjs: the agency's transcript, or two listens that must agree), a piece
// whose captions fail is not used, and an address or a telephone number in it is covered on
// screen and muted in the sound.
//
// What is never a tape (Claude's call, the anti-goals): a recording flagged distress (a victim or
// a victim's family in distress), child (any recording of a child) or uncharged (it names or
// accuses someone never charged), a library clip that is not a recording, and anything at a tier
// other than agency or court.
import { pronounSubject, matchFootage } from "../select.mjs";
import { makeItems } from "../items.mjs";
import { standaloneStatus } from "../status.mjs";
import { usable, opensCold, chainOf, seriesHook, HOOK_LINES, byOf } from "../lines.mjs";
import { captionRecording, CAPTIONER_VERSION } from "../recording-captions.mjs";
import { busyWith } from "../idle.mjs";
import { join, dirname } from "node:path";
import { statSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

export const NAME = "tape";
const SECONDS = [20, 52];
// The least a recording runs, and the most of one a tape plays (the clip is 52 s with its end card).
export const MIN_REC = 10;
export const MAX_REC = 30;
// The recording's share of the clip's speech (narration and recording, the end card not counted).
export const TAPE_SHARE = 0.6;
export const TIERS = ["agency", "court"];
const LONGEST_LINE = 40;
export const TRANSCRIBED = "Captions transcribed from the recording";
// The caption's line on whose words are heard (episode-clip.mjs captionText), for the tape and the footage.
export const WORDS_NOTE = " The narration is from the episode; the recordings are heard as released.";
export const TRANSCRIBED_NOTE = "The words of the recording are transcribed from it, not an agency transcript; where two listens disagreed they read [inaudible].";

const MONTH = "(January|February|March|April|May|June|July|August|September|October|November|December)";
const DAY_DATE = new RegExp(`\\b${MONTH} \\d{1,2}, \\d{4}\\b`);
const MONTH_DATE = new RegExp(`\\b${MONTH} \\d{4}\\b`);
// The date a clip's own label gives ("Sacramento County DA, April 25, 2018"), or null; never guessed.
export const dateOf = (label) => (DAY_DATE.exec(label || "") || MONTH_DATE.exec(label || ""))?.[0] || null;

const keyOf = (id) => `tape-${String(id).toLowerCase().replace(/^lib-/, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")}`;
// What is listened to: a library clip's mp4 holds the picture only (footage.mjs cuts it with no sound), its
// sound is the .wav beside it (audioFile); material audio is its own file.
export const fileOf = (prep, f) => f.audioFile || (f.external ? f.file : join(prep.REEL || "", "src", f.file));

/**
 * Why a recording or a clip may not be played, from the three flags it carries, or null when it may.
 * Fails closed (R67): it is played only when all three were recorded, each false. Shared by every
 * format that plays a real person's words.
 */
export function flagsWhy(f) {
  const flags = [f.distress === true && "distress", f.child === true && "a child", f.uncharged === true && "someone never charged"].filter(Boolean);
  if (flags.length) return `flagged for ${flags.join(" and ")}; a recording of that kind is never played`;
  if (f.distress !== false || f.child !== false || f.uncharged !== false) return "not checked for distress, a child or an uncharged person";
  return null;
}

/** The recording's part of the speech: seconds of recording over seconds of recording and narration. */
export const shareOf = (rec, voices) => rec / (rec + voices.reduce((a, b) => a + b, 0));

/**
 * recordingsIn(material) -> { eligible, refused }
 * Which of an episode's footage is a recording a tape may play, before anything is listened to.
 * A library clip must say it is a recording (a clip cut before kinds were recorded does not), at
 * agency or court tier; audio from the episode's own material is at that tier by the allowlist
 * (reel-real/allowlist.mjs). Either runs 10 s or more, and carries none of the flags. A long
 * piece of material audio is cut at the last word that ends within 30 s, and needs its word times
 * for that. eligible: [{ f, start, end, label, office, date }]; refused: [{ id, why }].
 */
export function recordingsIn(material) {
  const eligible = [], refused = [];
  for (const f of material?.footage || []) {
    const isLib = !!f.library;
    if (!isLib && f.kind !== "audio") continue;
    const no = (why) => refused.push({ id: f.id, why });
    if (isLib && f.clipKind !== "recording") { no(f.clipKind ? `a ${f.clipKind} clip, not a recording` : "not marked as a recording in the library"); continue; }
    if (isLib && !TIERS.includes(f.rights)) { no(`the library tier is "${f.rights || "none"}"; only agency and court recordings are played`); continue; }
    const unfit = flagsWhy(f);
    if (unfit) { no(unfit); continue; }
    if (!(f.seconds >= MIN_REC)) { no(`runs ${f.seconds ?? "?"} s; a tape needs a recording of ${MIN_REC} s or more`); continue; }
    let end = f.seconds;
    if (end > MAX_REC) {
      const heard = (f.heard || []).filter((w) => w.e <= MAX_REC);
      if (isLib || !heard.length) { no(`longer than ${MAX_REC} s and ${isLib ? "a library clip is played whole" : "its word times are not known, so there is no word to cut it at"}`); continue; }
      end = +heard[heard.length - 1].e.toFixed(2);
      if (end < MIN_REC) { no(`its first ${MAX_REC} s hold under ${MIN_REC} s of speech`); continue; }
    }
    const office = f.officeName || f.office || "";
    const date = dateOf(f.linkText);
    eligible.push({ f, start: 0, end, office, date, label: `Released recording: ${office}${date ? `, ${date}` : ""}` });
  }
  return { eligible, refused };
}

const sayNone = (refused, failed) => {
  const bits = [...refused.map((r) => `${r.id}: ${r.why}`), ...failed.map((r) => (r.pending ? `${r.id}: ${r.why}` : `${r.id}: its captions failed (${r.why})`))];
  return bits.length ? `no recording can be a tape: ${bits.join("; ")}` : "no released recording of an agency or a court in the library or the episode's material";
};

// The sentence for the tape's recording to follow, and the one that follows it. A chain is the sentence
// with every sentence it is cut together with.
const wordsIn = (ch, by) => ch.reduce((a, n) => a + (by.get(n)?.words || 0), 0);

// The first sentence of a closing chain stands alone after a recording: it opens on no pronoun.
const closes = (ch, by, okSet, taken) => ch.length && ch.every((n) => okSet.has(n) && by.has(n) && !taken.has(n)) && !pronounSubject(by.get(ch[0]).text) && !by.get(ch[0]).question && wordsIn(ch, by) <= LONGEST_LINE;

/**
 * The closing sentence: where the accused stands when the script's status stands alone; else the
 * sentence after the one that quotes the recording; else the sentence after the opening one.
 */
export function closing(prep, by, okSet, f, opener) {
  const taken = new Set(opener);
  const st = standaloneStatus(prep.cands, by);
  if (st && !st.hold) {
    const ch = st.ns.flatMap((n) => chainOf(n, by)).filter((n, i, a) => a.indexOf(n) === i);
    if (closes(ch, by, okSet, taken)) return ch;
  }
  const after = (n) => { const last = chainOf(n, by).slice(-1)[0]; return by.has(last + 1) ? chainOf(last + 1, by) : []; };
  const quoting = prep.cands.find((c) => (c.footage || []).some((x) => x.id === f.id && x.quote));
  for (const from of [quoting && quoting.n, opener[opener.length - 1]]) {
    if (from == null) continue;
    const ch = after(from);
    if (closes(ch, by, okSet, taken) && !by.get(ch[0]).status) return ch;
  }
  return [];
}

/**
 * The opening sentence: one that reads cold, names its subject and can be cut alone, best by how
 * well it matches the recording's label (who, where, when), then one that carries material, then
 * the earliest. null when no sentence qualifies.
 */
export function opening(prep, by, okSet, f, status) {
  const taken = new Set(status);
  const asVideo = { ...f, kind: "video" };
  const roots = prep.cands.filter((c) => (c.joinPrev == null || !by.has(c.joinPrev)) && !c.inQuote && c.words >= 6 && !c.question && !c.status && opensCold(c.text) && !pronounSubject(c.text));
  const ok = roots.map((c) => ({ c, ch: chainOf(c.n, by) })).filter(({ ch }) => ch.every((n) => okSet.has(n) && !taken.has(n)) && wordsIn(ch, by) <= LONGEST_LINE);
  ok.sort((a, b) => (matchFootage(b.c.text, asVideo)?.score || 0) - (matchFootage(a.c.text, asVideo)?.score || 0) || (b.c.material ? 1 : 0) - (a.c.material ? 1 : 0) || a.c.n - b.c.n);
  return ok[0]?.ch || null;
}

const lenOf = (it) => it.end - it.start;

/** One narration line cut from the voice as a single piece (so a recording can sit between lines), or null. */
export async function cutLine(mk, { dir, by, material }, lines, id) {
  const voiced = (await mk({ dir, lines, by, material })).filter((it) => it.kind === "voice");
  return voiced.length === 1 ? { ...voiced[0], id } : null;
}

/* ---------------------------------------------------------------- captions, listened to once */

// A recording is transcribed once: the result is kept beside the clip (the library's clips/ folder is
// gitignored) or, for the episode's own material, in the draft's work folder. The key is everything the
// result depends on: the file's path, size and mtime, the span, the agency transcript, and the version of the
// captioner's muting rules (a kept result made under older rules is listened to again).
export function cacheKey(file, start, end, transcript = null, version = CAPTIONER_VERSION) {
  const s = statSync(file);
  return JSON.stringify({ file, size: s.size, mtime: s.mtimeMs, start, end, transcript: transcript || null, captioner: version });
}
const cachePath = (prep, f, file) => (f.library ? `${file}.captions.json` : join(prep.REEL || "", "work", `captions-${String(f.id).replace(/[^A-Za-z0-9-]+/g, "-")}.json`));
// Kept: a result, or a content verdict (captionRecording marks it `verdict`). A crashed pass, a failed cut, a
// busy PC or a missing model are about this PC now, not about the recording, and are never kept.
const keepable = (r) => !!r && (r.ok === true || r.verdict === true);

/**
 * The captions of an eligible recording: the kept ones when the file is unchanged; else, only when
 * nothing else is running (ctx.busy, idle.mjs's busyWith), a fresh transcription, kept. While busy
 * with no kept result: { pending: true, why }. ctx.captionRecording and ctx.busy are for tests.
 */
export async function captionsFor(prep, r, ctx = {}) {
  const f = r.f, file = fileOf(prep, f), transcript = f.transcript || null;
  let key = null;
  try { key = cacheKey(file, r.start, r.end, transcript); } catch { /* no such file: the listener says so */ }
  const path = cachePath(prep, f, file);
  if (key) { try { const c = JSON.parse(readFileSync(path, "utf8")); if (c.key === key && c.result) return c.result; } catch { /* none kept */ } }
  const busy = (ctx.busy || busyWith)();
  if (busy) return { ok: false, pending: true, words: [], mute: [], why: `captions pending: ${busy}` };
  const res = await (ctx.captionRecording || captionRecording)(file, r.start, r.end, { transcript });
  if (key && keepable(res)) { try { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify({ key, result: res })); } catch { /* the next run listens again */ } }
  return res;
}

/* ------------------------------------------------------------------ the cover's line */

const SKIP = /^\[[^\]]*\]$/; // [inaudible], [address removed], [number removed]
const SENTENCE_END = /[.?!]["\u201d]?$/;
/**
 * The recording's most striking line for the cover: the longest run of 4 to 12 words in the agreed
 * captions with no [inaudible] and no removed span (a longer clean run gives its first sentence end
 * within 12 words, else its first 12). { text, t0, t1 } with times from the start of the recording,
 * or null when no run qualifies.
 */
export function strikingLine(words) {
  const runs = [];
  let cur = [];
  for (const w of words || []) { if (SKIP.test(String(w.w).trim())) { runs.push(cur); cur = []; } else cur.push(w); }
  runs.push(cur);
  let best = null;
  for (const run of runs) {
    if (run.length < 4) continue;
    let take = Math.min(run.length, 12);
    if (run.length > 12) for (let e = 11; e >= 3; e--) if (SENTENCE_END.test(String(run[e].w))) { take = e + 1; break; }
    if (!best || take > best.length) best = run.slice(0, take);
  }
  if (!best) return null;
  return { text: best.map((w) => w.w).join(" ").replace(/[,;:\u2014]$/, ""), t0: best[0].t, t1: best[best.length - 1].t };
}

export default {
  name: NAME, seconds: SECONDS, aerialMax: 0, clone: true,
  // Most of what is heard is a real person on a released recording, not the episode's words.
  wordsNote: WORDS_NOTE,

  variants: async (prep, ctx = {}) => {
    const listen = ctx.captionRecording || captionRecording;
    const { eligible, refused } = recordingsIn(prep?.material);
    const out = [], failed = [];
    for (const r of eligible) {
      const caption = await captionsFor(prep, r, { ...ctx, captionRecording: listen });
      if (caption?.ok) out.push({ key: keyOf(r.f.id), footageId: r.f.id, start: r.start, end: r.end, caption });
      else failed.push({ id: r.f.id, why: caption?.why || "no captions", pending: !!caption?.pending });
    }
    if (!out.length) return { none: sayNone(refused, failed) };
    // What was left out, and why, for a person reading the list.
    out.excluded = [...refused, ...failed.map((x) => ({ id: x.id, why: x.pending ? x.why : `its captions failed: ${x.why}` }))];
    return out;
  },

  plan: async (prep, variant, ctx = {}) => {
    const mk = ctx.makeItems || makeItems;
    const { material, dir } = prep;
    const f = (material?.footage || []).find((x) => x.id === variant.footageId);
    const now = f ? recordingsIn({ footage: [f] }) : null;
    if (!now?.eligible.length) return { hold: f ? `the recording ${f.id} is no longer one a tape may play: ${now.refused[0]?.why || "it is not a recording"}` : `the recording ${variant.footageId} is no longer in the episode's material` };
    const rec = now.eligible[0];
    const caption = variant.caption?.ok ? variant.caption : await captionsFor(prep, rec, ctx);
    if (!caption?.ok) return { hold: caption?.pending ? caption.why : `the recording's captions failed: ${caption?.why || "none were made"}` };

    const by = byOf(prep);
    const okSet = new Set(usable(prep.cands, by).map((c) => c.n));
    const st = standaloneStatus(prep.cands, by);
    const statusChain = st && !st.hold ? st.ns.flatMap((n) => chainOf(n, by)) : [];
    const open = opening(prep, by, okSet, f, statusChain);
    if (!open) return { hold: "no sentence of the script can open the tape: each one needs a line before it, or opens on a pronoun, or is not one that stands alone" };
    const close = closing(prep, by, okSet, f, open);

    const cut = (lines, id) => cutLine(mk, { dir, by, material }, lines, id);
    const opener = await cut(open, "line1");
    if (!opener) return { hold: "the opening sentence could not be cut from the voice as one piece" };
    const closer = close.length ? await cut(close, "line2") : null;
    if (close.length && !closer) return { hold: "the closing sentence could not be cut from the voice as one piece" };

    const recItem = { id: "rec1", kind: "audio", footageId: f.id, start: rec.start, end: rec.end, quote: caption.words.map((w) => w.w).join(" ").slice(0, 200), capWords: caption.words, mute: caption.mute || [], label: rec.label, doc: null };
    const recSecs = lenOf(recItem);
    let voices = [opener, closer].filter(Boolean);
    let items = [opener, recItem, ...(closer ? [closer] : [])];
    // The opening sentence is dropped first; its words stay the on-screen hook.
    if (shareOf(recSecs, voices.map(lenOf)) < TAPE_SHARE) {
      voices = [closer].filter(Boolean);
      items = [recItem, ...voices];
      const share = shareOf(recSecs, voices.map(lenOf));
      if (share < TAPE_SHARE) return { hold: `the recording is ${Math.floor(share * 100)} percent of the clip, with the opening sentence dropped; a tape is at least ${TAPE_SHARE * 100} percent recording` };
    }

    const twoPass = caption.source === "transcription";
    // The cover: the waveform frame, a line the recording says in quotation marks (it may: the recording
    // says it), and the office. With no clean line, the waveform frame and its label.
    const line = strikingLine(caption.words);
    return {
      items, hookText: seriesHook(opener.text), hookLines: HOOK_LINES, centre: `footage:${f.id}`,
      coverKinds: [], coverHook: line ? `\u201c${line.text}\u201d` : `${rec.office}${rec.date ? `, ${rec.date}` : ""}`,
      coverFrame: coverFrameFor(line, `Audio: ${rec.office}`),
      ...(twoPass ? { captionExtra: TRANSCRIBED_NOTE } : {}),
      picture: pictureFor(),
      overlay: overlayFor(twoPass),
    };
  },
};

// The picture: near-black with grain under every piece, the waveform and captions on top.
function pictureFor() {
  return (items, { endAt }) => items.map((it, k) => {
    const a = k === 0 ? 0 : it.at, b = k < items.length - 1 ? items[k + 1].at : endAt;
    return { type: "dark", a: +a.toFixed(3), dur: +(b - a).toFixed(3), item: it.id };
  });
}

// A large waveform over the recording, and, when two listens made its captions, the line that says so.
function overlayFor(twoPass) {
  return (items) => {
    const rec = items.find((it) => it.kind === "audio");
    return { bigWave: true, ...(twoPass && rec ? { labels: [{ a: rec.at, b: +(rec.at + rec.dur).toFixed(3), text: TRANSCRIBED }] } : {}) };
  };
}

// The moment of the finished clip the cover is made from: the waveform with the line's captions up, and not
// while the hook is still on screen. Its printed words are the line, which the recording itself says.
function coverFrameFor(line, credit) {
  return (items) => {
    const rec = items.find((it) => it.kind === "audio");
    const mid = line ? (line.t0 + line.t1) / 2 : rec.dur / 2;
    let at = rec.at + mid;
    if (at < 3.8 && rec.at + rec.dur - 0.3 > 3.8) at = 3.8;
    return { at: +Math.min(at, rec.at + rec.dur - 0.2).toFixed(2), ...(line ? { printed: line.text } : {}), credit };
  };
}
