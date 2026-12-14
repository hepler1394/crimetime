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
import { captionRecording } from "../recording-captions.mjs";
import { join } from "node:path";

export const NAME = "tape";
const SECONDS = [20, 52];
// The least a recording runs, and the most of one a tape plays (the clip is 52 s with its end card).
export const MIN_REC = 10;
export const MAX_REC = 30;
// The recording's share of the clip's speech (narration and recording, the end card not counted).
export const TAPE_SHARE = 0.6;
const TIERS = ["agency", "court"];
const LONGEST_LINE = 40;
const TRANSCRIBED = "Captions transcribed from the recording";

const MONTH = "(January|February|March|April|May|June|July|August|September|October|November|December)";
const DAY_DATE = new RegExp(`\\b${MONTH} \\d{1,2}, \\d{4}\\b`);
const MONTH_DATE = new RegExp(`\\b${MONTH} \\d{4}\\b`);
// The date a clip's own label gives ("Sacramento County DA, April 25, 2018"), or null; never guessed.
const dateOf = (label) => (DAY_DATE.exec(label || "") || MONTH_DATE.exec(label || ""))?.[0] || null;

const keyOf = (id) => `tape-${String(id).toLowerCase().replace(/^lib-/, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")}`;
const fileOf = (prep, f) => (f.external ? f.file : join(prep.REEL || "", "src", f.file));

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
    const flags = [f.distress && "distress", f.child && "a child", f.uncharged && "someone never charged"].filter(Boolean);
    if (flags.length) { no(`flagged for ${flags.join(" and ")}; a recording of that kind is never played`); continue; }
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
  const bits = [...refused.map((r) => `${r.id}: ${r.why}`), ...failed.map((r) => `${r.id}: its captions failed (${r.why})`)];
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
function closing(prep, by, okSet, f, opener) {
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
function opening(prep, by, okSet, f, status) {
  const taken = new Set(status);
  const asVideo = { ...f, kind: "video" };
  const roots = prep.cands.filter((c) => (c.joinPrev == null || !by.has(c.joinPrev)) && !c.inQuote && c.words >= 6 && !c.question && !c.status && opensCold(c.text) && !pronounSubject(c.text));
  const ok = roots.map((c) => ({ c, ch: chainOf(c.n, by) })).filter(({ ch }) => ch.every((n) => okSet.has(n) && !taken.has(n)) && wordsIn(ch, by) <= LONGEST_LINE);
  ok.sort((a, b) => (matchFootage(b.c.text, asVideo)?.score || 0) - (matchFootage(a.c.text, asVideo)?.score || 0) || (b.c.material ? 1 : 0) - (a.c.material ? 1 : 0) || a.c.n - b.c.n);
  return ok[0]?.ch || null;
}

const lenOf = (it) => it.end - it.start;

export default {
  name: NAME, seconds: SECONDS, aerialMax: 0, clone: true,

  variants: async (prep, ctx = {}) => {
    const listen = ctx.captionRecording || captionRecording;
    const { eligible, refused } = recordingsIn(prep?.material);
    const out = [], failed = [];
    for (const r of eligible) {
      const caption = await listen(fileOf(prep, r.f), r.start, r.end, { transcript: r.f.transcript || null });
      if (caption?.ok) out.push({ key: keyOf(r.f.id), footageId: r.f.id, start: r.start, end: r.end, caption });
      else failed.push({ id: r.f.id, why: caption?.why || "no captions" });
    }
    if (!out.length) return { none: sayNone(refused, failed) };
    // What was left out, and why, for a person reading the list.
    out.excluded = [...refused, ...failed.map((x) => ({ id: x.id, why: `its captions failed: ${x.why}` }))];
    return out;
  },

  plan: async (prep, variant, ctx = {}) => {
    const mk = ctx.makeItems || makeItems;
    const { material, dir } = prep;
    const f = (material?.footage || []).find((x) => x.id === variant.footageId);
    const now = f ? recordingsIn({ footage: [f] }) : null;
    if (!now?.eligible.length) return { hold: f ? `the recording ${f.id} is no longer one a tape may play: ${now.refused[0]?.why || "it is not a recording"}` : `the recording ${variant.footageId} is no longer in the episode's material` };
    const rec = now.eligible[0];
    const caption = variant.caption?.ok ? variant.caption : await (ctx.captionRecording || captionRecording)(fileOf(prep, f), rec.start, rec.end, { transcript: f.transcript || null });
    if (!caption?.ok) return { hold: `the recording's captions failed: ${caption?.why || "none were made"}` };

    const by = byOf(prep);
    const okSet = new Set(usable(prep.cands, by).map((c) => c.n));
    const st = standaloneStatus(prep.cands, by);
    const statusChain = st && !st.hold ? st.ns.flatMap((n) => chainOf(n, by)) : [];
    const open = opening(prep, by, okSet, f, statusChain);
    if (!open) return { hold: "no sentence of the script can open the tape: each one needs a line before it, or opens on a pronoun, or is not one that stands alone" };
    const close = closing(prep, by, okSet, f, open);

    // The narration is cut one sentence at a time, so the recording can sit between them.
    const cut = async (lines, id) => {
      const voiced = (await mk({ dir, lines, by, material })).filter((it) => it.kind === "voice");
      return voiced.length === 1 ? { ...voiced[0], id } : null;
    };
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
    return {
      items, hookText: seriesHook(opener.text), hookLines: HOOK_LINES, centre: `footage:${f.id}`,
      ...(twoPass ? { captionExtra: "The words of the recording are transcribed from it, not an agency transcript; where two listens disagreed they read [inaudible]." } : {}),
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
