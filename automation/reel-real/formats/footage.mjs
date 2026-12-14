// Format 2, The footage: released video with its own sound (body camera, dash camera, an interview
// room, a court stream, a press conference), played as itself, full frame, in three or four pieces of
// 4 to 12 s with what is said burned in as captions and the agency's credit. One sentence of the
// script is heard before the first piece (who, where, when) and one after the last (where the case
// stands, else the line that follows). There is never narration over people talking: the items are
// the hook, the pieces one after another, the closing line.
//
// Priority: body camera, dash camera, an interview room, a court stream; a press conference only
// when the source holds nothing else. A source is one upload in the footage library (its clips share
// a sourceId) and is eligible with two or more clips at agency or court tier.
//
// A real person's words are captioned from the recording (recording-captions.mjs, listened to once
// and kept: tape.mjs captionsFor). A clip that is flagged, or was never checked, for distress, a
// child or someone never charged is not used (R67, the same gate as the tape). Faces are not decided
// here: every footage take is blurred unless its item says "keep" (shots.mjs facesBlurred, R66), and
// nothing in this file says it.
import { TIERS, flagsWhy, dateOf, captionsFor, opening, closing, cutLine, TRANSCRIBED, TRANSCRIBED_NOTE, WORDS_NOTE } from "./tape.mjs";
import { usable, chainOf, seriesHook, HOOK_LINES, byOf } from "../lines.mjs";
import { standaloneStatus } from "../status.mjs";
import { makeItems, lengthOf } from "../items.mjs";

export const NAME = "footage";
const SECONDS = [30, 60];
// Best first. "recording" is the tape's kind, not video of anyone.
export const RANK = ["bodycam", "dashcam", "interview", "court", "press"];
export const MIN_PIECE = 4;
export const MAX_PIECE = 12;
export const MIN_PIECES = 3;
export const MAX_PIECES = 4;
// A gap between two words' starts that is a pause; a longer clip is cut only in one. (Word times are starts.)
export const PAUSE = 0.7;
// A piece with fewer words than this has nothing said in it to caption.
export const MIN_WORDS = 3;

const slug = (s) => String(s).toLowerCase().replace(/^lib-/, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
const sourceOf = (f) => f.sourceId || f.url || f.id;

/**
 * clipsIn(material) -> { sources: Map(sourceId -> [{ f, rank, order }]), refused: [{ id, why }] }
 * The library clips a footage clip may play: video the library says is bodycam, dashcam, interview,
 * court or press, at agency or court tier, 4 s or more, with a sound file, and all three flags recorded
 * false. A source's press conferences are left out when it holds anything else.
 */
export function clipsIn(material) {
  const refused = [], eligible = [];
  for (const f of material?.footage || []) {
    if (!f.library || f.kind !== "video") continue;
    const no = (why) => refused.push({ id: f.id, why });
    if (!RANK.includes(f.clipKind)) { no(f.clipKind ? `a ${f.clipKind} clip; the footage format plays ${RANK.join(", ")}` : "not marked with a kind in the library"); continue; }
    if (!TIERS.includes(f.rights)) { no(`the library tier is "${f.rights || "none"}"; only agency and court footage is played`); continue; }
    const unfit = flagsWhy(f);
    if (unfit) { no(unfit); continue; }
    if (!(f.seconds >= MIN_PIECE)) { no(`runs ${f.seconds ?? "?"} s; a piece is ${MIN_PIECE} s or more`); continue; }
    if (!f.audioFile) { no("the library holds no sound file for this clip"); continue; }
    eligible.push({ f, rank: RANK.indexOf(f.clipKind), order: eligible.length });
  }
  const sources = new Map();
  for (const r of eligible) { const k = sourceOf(r.f); sources.set(k, [...(sources.get(k) || []), r]); }
  for (const [k, rs] of sources) {
    if (rs.some((r) => r.f.clipKind !== "press") && rs.some((r) => r.f.clipKind === "press")) {
      for (const r of rs.filter((x) => x.f.clipKind === "press")) refused.push({ id: r.f.id, why: "a press conference is played only when the source holds nothing else" });
      sources.set(k, rs.filter((r) => r.f.clipKind !== "press"));
    }
  }
  return { sources, refused };
}

/**
 * piecesOf(caption, seconds) -> [{ start, end, words, mute }]
 * A clip of 12 s or less is one piece. A longer one is cut at pauses (a gap of PAUSE between two words'
 * starts, never inside a span that is muted), each piece 4 to 12 s, taking the longest that fits. What is
 * said past the last cut that fits is not used. Words and mute spans are on the piece's own clock.
 */
export function piecesOf(caption, seconds) {
  const W = caption?.words || [], M = caption?.mute || [];
  const inMute = (k, at) => M.some((s) => (s.i != null && k > s.i && k <= s.j) || (at >= s.from && at <= s.to));
  const cuts = [];
  for (let k = 1; k < W.length; k++) {
    const at = +(W[k].t - 0.1).toFixed(2);
    if (W[k].t - W[k - 1].t >= PAUSE && at > W[k - 1].t && !inMute(k, at)) cuts.push(at);
  }
  const out = [];
  let a = 0;
  while (seconds - a >= MIN_PIECE) {
    let b = seconds - a <= MAX_PIECE ? seconds : cuts.filter((c) => c - a >= MIN_PIECE && c - a <= MAX_PIECE).pop();
    if (b == null) break;
    const words = W.filter((w) => w.t >= a && w.t < b).map((w) => ({ w: w.w, t: +(w.t - a).toFixed(2) }));
    const mute = M.filter((s) => s.to > a && s.from < b).map((s) => ({ ...s, from: Math.max(0, +(s.from - a).toFixed(3)), to: Math.min(+(b - a).toFixed(3), +(s.to - a).toFixed(3)) }));
    if (words.length >= MIN_WORDS) out.push({ start: +a.toFixed(2), end: +b.toFixed(2), words, mute });
    a = b;
  }
  return out;
}

export default {
  name: NAME, seconds: SECONDS, aerialMax: 0, clone: true,
  // Most of what is heard is a real person on a released recording, not the episode's words.
  wordsNote: WORDS_NOTE,

  variants: async (prep, ctx = {}) => {
    const { sources, refused } = clipsIn(prep?.material);
    const out = [], excluded = [...refused];
    for (const [sourceId, rs] of sources) {
      if (rs.length < 2) { excluded.push({ id: rs[0].f.id, why: `its source has ${rs.length} eligible clip; a footage clip needs 2 or more` }); continue; }
      const pieces = [];
      for (const r of rs) {
        const caption = await captionsFor(prep, { f: r.f, start: 0, end: r.f.seconds }, ctx);
        if (!caption?.ok) { excluded.push({ id: r.f.id, why: caption?.pending ? caption.why : `its captions failed: ${caption?.why || "none were made"}` }); continue; }
        const got = piecesOf(caption, r.f.seconds);
        if (!got.length) excluded.push({ id: r.f.id, why: `no ${MIN_PIECE} to ${MAX_PIECE} s piece with speech in it, cut at a pause` });
        for (const p of got) pieces.push({ ...p, footageId: r.f.id, kind: r.f.clipKind, rank: r.rank, order: r.order, source: caption.source });
      }
      if (pieces.length < MIN_PIECES) { excluded.push({ id: sourceId, why: `${pieces.length} usable piece${pieces.length === 1 ? "" : "s"}; a footage clip needs ${MIN_PIECES}` }); continue; }
      out.push({ key: `footage-${slug(sourceId)}`, sourceId, pieces });
    }
    if (!out.length) {
      const bits = excluded.map((x) => `${x.id}: ${x.why}`);
      return { none: bits.length ? `no source can be a footage clip: ${bits.join("; ")}` : "no released video of an agency or a court in the footage library" };
    }
    out.excluded = excluded;
    return out;
  },

  plan: async (prep, variant, ctx = {}) => {
    const mk = ctx.makeItems || makeItems;
    const { material, dir } = prep;
    const { sources } = clipsIn(material);
    const live = new Map([...sources.values()].flat().map((r) => [r.f.id, r]));
    const gone = (variant.pieces || []).find((p) => !live.has(p.footageId));
    if (gone) return { hold: `the clip ${gone.footageId} is no longer one a footage clip may play` };
    // Best first by kind, then library order.
    const ranked = [...variant.pieces].sort((a, b) => a.rank - b.rank || a.order - b.order || a.start - b.start);
    const head = live.get(ranked[0].footageId).f;

    const by = byOf(prep);
    const okSet = new Set(usable(prep.cands, by).map((c) => c.n));
    const st = standaloneStatus(prep.cands, by);
    const statusChain = st && !st.hold ? st.ns.flatMap((n) => chainOf(n, by)) : [];
    const open = opening(prep, by, okSet, head, statusChain);
    if (!open) return { hold: "no sentence of the script can open the footage: each one needs a line before it, or opens on a pronoun, or is not one that stands alone" };
    const close = closing(prep, by, okSet, head, open);
    const opener = await cutLine(mk, { dir, by, material }, open, "line1");
    if (!opener) return { hold: "the opening sentence could not be cut from the voice as one piece" };
    const closer = close.length ? await cutLine(mk, { dir, by, material }, close, "line2") : null;
    if (close.length && !closer) return { hold: "the closing sentence could not be cut from the voice as one piece" };

    // The best pieces that fit the format's length with the two sentences, then back in the order they happened.
    const asItem = (p, i) => ({ id: `rec${i + 1}`, kind: "audio", start: p.start, end: p.end });
    const voices = [opener, closer].filter(Boolean);
    const chosen = [];
    for (const p of ranked) {
      if (chosen.length === MAX_PIECES) break;
      if (lengthOf([...voices, ...[...chosen, p].map(asItem)]) <= SECONDS[1]) chosen.push(p);
    }
    if (chosen.length < MIN_PIECES) return { hold: `${chosen.length} piece${chosen.length === 1 ? "" : "s"} fit in ${SECONDS[1]} s beside the opening and closing sentences; a footage clip has ${MIN_PIECES} or ${MAX_PIECES}` };
    chosen.sort((a, b) => a.order - b.order || a.start - b.start);

    const recs = chosen.map((p, i) => {
      const f = live.get(p.footageId).f;
      const office = f.officeName || f.office || "";
      const date = dateOf(f.linkText);
      return { id: `rec${i + 1}`, kind: "audio", footageId: f.id, start: p.start, end: p.end, quote: p.words.map((w) => w.w).join(" ").slice(0, 200),
        capWords: p.words, mute: p.mute || [], label: `Released video: ${office}${date ? `, ${date}` : ""}`, doc: null, onVideo: true, pieceKind: p.kind };
    });
    const items = [opener, ...recs, ...(closer ? [closer] : [])];
    const twoPass = chosen.some((p) => p.source === "transcription");
    return {
      items, hookText: seriesHook(opener.text), hookLines: HOOK_LINES, centre: `footage:${recs[0].footageId}`, coverKinds: ["footage"],
      ...(twoPass ? { captionExtra: TRANSCRIBED_NOTE } : {}),
      picture: pictureFor(recs),
      overlay: overlayFor(chosen),
    };
  },
};

// The picture is the footage itself. A piece is one shot of its own frames from its own start (srcAt), so
// what is seen is the moment that is heard (review I6): never a take from elsewhere in the clip, never slowed
// or pushed in. The opening sentence is heard over takes of the first piece's footage and the closing one over
// takes of the last piece's, a shot to about every three seconds (a take is three seconds long).
function pictureFor(recs) {
  const first = recs[0].footageId, last = recs[recs.length - 1].footageId;
  return (items, { endAt }) => {
    const shots = [];
    items.forEach((it, k) => {
      const a = k === 0 ? 0 : it.at, b = k < items.length - 1 ? items[k + 1].at : endAt;
      if (it.kind === "audio") { shots.push({ type: "footage", id: it.footageId, a: +a.toFixed(3), dur: +(b - a).toFixed(3), srcAt: +(it.start + (a - it.at)).toFixed(3), item: it.id }); return; }
      const id = k === 0 ? first : last;
      const n = Math.max(1, Math.ceil((b - a) / 3.0));
      for (let i = 0; i < n; i++) shots.push({ type: "footage", id, a: +(a + ((b - a) * i) / n).toFixed(3), dur: +((b - a) / n).toFixed(3), item: it.id });
    });
    return shots;
  };
}

// A piece whose captions two listens made says so on screen while it plays.
function overlayFor(chosen) {
  return (items) => {
    const labels = items.filter((it) => it.kind === "audio").flatMap((it, i) => (chosen[i]?.source === "transcription" ? [{ a: it.at, b: +(it.at + it.dur).toFixed(3), text: TRANSCRIBED }] : []));
    return labels.length ? { labels } : {};
  };
}
