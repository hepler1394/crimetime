// Format 3, Minute by minute: one night told as a clock over the document page that records each
// time. The hook sentence, then each time the document records in turn: the script's own sentence
// that states that time when one qualifies (it carries the same minutes, it can be cut clean, it
// stands alone, and a line that opens on a pronoun follows the line that names the person), else a
// silent beat over the page that shortens as the night speeds up. The status closes it when the
// script's status stands alone.
//
// Nothing is rewritten and nothing is added: a beat is a sentence of the script or a silence.
// "Supported by the document" means the narration and the page agree on the time; the episode's own
// fact gate already carries the claim.
import { standsAlone, pronounSubject } from "../select.mjs";
import { makeItems } from "../items.mjs";
import { statusLine, standaloneStatus } from "../status.mjs";
import { chainOf, usable, opensCold, seriesHook, HOOK_LINES, byOf } from "../lines.mjs";
import { timeline, timesIn } from "../times.mjs";

export const NAME = "clock";
const SECONDS = [30, 52];

// A silent beat: 2.2 s, 0.15 s shorter for each beat after the first, never under 1.2 s.
export const beatDur = (k) => Math.max(1.2, +(2.2 - 0.15 * k).toFixed(2));

// The window of the night the clock tells: the most beats within six hours, a beat the script has its own
// sentence for counting three times over one it does not; else all of them. The six hours run on past
// midnight (ledger 136): 10:40 p.m., 11:15 p.m., 12:20 a.m. and 1:05 a.m. are one night, told in that order.
// Returns copies of the beats in the order the night went, each with `night`: its minutes counted from the
// first beat's midnight, so a time after midnight is over 1440 (overlay.html shows min modulo the day).
const WINDOW = 360;
const DAY = 1440;
const after = (x, start) => (((x - start) % DAY) + DAY) % DAY;
const fromStart = (beats, start) => beats.map((x) => ({ ...x, night: start + after(x.minutes, start) })).sort((a, b) => a.night - b.night);
export function nightOf(beats, spoken = () => false) {
  let best = [], top = 0, start = null;
  for (const b of beats) {
    const within = beats.filter((x) => after(x.minutes, b.minutes) <= WINDOW);
    const score = within.reduce((a, x) => a + (spoken(x) ? 3 : 1), 0);
    if (score > top) { top = score; best = within; start = b.minutes; }
  }
  if (best.length >= 4) return fromStart(best, start);
  // No six hours hold four: every beat, from the one after the longest quiet stretch of the day.
  const ms = [...new Set(beats.map((x) => x.minutes))].sort((a, b) => a - b);
  let gap = -1, first = ms[0] ?? 0;
  ms.forEach((m, i) => { const next = i + 1 < ms.length ? ms[i + 1] : ms[0] + DAY; if (next - m > gap) { gap = next - m; first = next % DAY; } });
  return fromStart(beats, first);
}

// The beats the clock shows, in the order the night went: every beat that has a sentence to voice, and
// only as many silent ones as there are voiced, none outside the span the voiced ones cover (a clock of
// silent beats is a slideshow of a page). Fewer than four and every beat of the night stays.
export function chooseBeats(beats, spoken) {
  const night = nightOf(beats, spoken);
  const voiced = night.filter(spoken);
  if (!voiced.length) return night;
  const lo = voiced[0].night, hi = voiced[voiced.length - 1].night;
  let room = voiced.length;
  const kept = night.filter((b) => spoken(b) || (b.night > lo && b.night < hi && room-- > 0));
  return kept.length >= 4 ? kept : night;
}

export function clockText(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

const keyOf = (doc) => `clock-${String(doc.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")}`;
const secsOf = (words) => words / 2.5 + 0.3;
const seconds = (items) => items.reduce((a, it) => a + (it.kind === "beat" ? it.dur : it.end - it.start) - 0.1, 0) + 3.9;

// The words of the page on the same printed line as a time: what the camera frames.
function lineOf(words, from, to) {
  const mid = (w) => (w[1] + w[3]) / 2, tall = (w) => Math.max(1, w[3] - w[1]);
  const same = (i) => Math.abs(mid(words[i]) - mid(words[from])) < tall(words[from]) * 0.6;
  let a = from, b = to;
  while (a > 0 && same(a - 1) && from - a < 14) a--;
  while (b < words.length - 1 && same(b + 1) && b - to < 14) b++;
  return [a, b];
}

/**
 * The beats of an item and where in it each one is heard: the share of the item's length at which the
 * beat's sentence starts and ends, by the characters of the sentences it is cut from.
 */
function spansOf(item, beatsAt, by) {
  const ns = item.n || [], lens = ns.map((n) => by.get(n).text.length + 1);
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  const cum = lens.reduce((acc, l) => (acc.push(acc[acc.length - 1] + l), acc), [0]);
  const idx = beatsAt.map((x) => ns.indexOf(x.n));
  return beatsAt.map((x, j) => ({ ...x.beat, f0: cum[idx[j]] / total, f1: cum[j + 1 < idx.length ? idx[j + 1] : idx[j] + 1] / total }));
}

export default {
  name: NAME, seconds: SECONDS, aerialMax: 1, clone: true,

  variants: async (prep) => {
    const tl = timeline(prep?.material?.documents);
    if (!tl) return { none: "no document in the episode's material records four distinct times" };
    return [{ key: keyOf(tl.doc), doc: tl.doc.id }];
  },

  plan: async (prep, variant, { makeItems: mk = makeItems } = {}) => {
    const { material, dir } = prep;
    const doc = (material.documents || []).find((d) => d.id === variant.doc);
    const tl = doc ? timeline([doc]) : null;
    if (!tl) return { hold: "the document no longer records four distinct times" };
    const by = byOf(prep);
    const inCands = new Set(prep.cands.map((c) => c.n));
    const okSet = new Set(usable(prep.cands, by).map((c) => c.n));

    // What is never a beat or the hook: any status sentence, with what it is cut together with, and the
    // statement standaloneStatus gives. The status is narrated only as that statement (R31).
    const ss = standaloneStatus(prep.cands, by);
    const used = new Set();
    for (const c of prep.cands) if (c.status) for (const n of chainOf(c.n, by)) used.add(n);
    const last = statusLine(prep.cands);
    if (last) for (const n of chainOf(last.n, by)) used.add(n);
    const statusLines = ss && !ss.hold ? ss.ns.flatMap((n) => chainOf(n, by)).filter((n, i, a) => a.indexOf(n) === i) : [];
    // The statement is cut together with the sentences the voice runs it into. When the first of them opens on a
    // pronoun that nothing in the clip names (the line before it in the clip is not its script predecessor, and
    // the status follows a beat), the clip does not narrate it: the end card carries the statement in the script's words.
    const statusRoot = statusLines.length ? by.get(statusLines[0]) : null;
    const statusLeansOn = statusRoot && pronounSubject(statusRoot.text) ? statusRoot.n - 1 : null;
    for (const n of statusLines) used.add(n);

    const free = (chain) => chain.every((n) => inCands.has(n) && okSet.has(n) && !used.has(n));
    const statesAny = (chain, mins) => chain.some((n) => timesIn(by.get(n).text).some((m) => mins.has(m)));
    const wordsIn = (chain) => chain.reduce((a, n) => a + (by.get(n).words || 0), 0);

    // The hook: the first sentence that opens cold and names its subject, and states none of the beats' times.
    const all = new Set(tl.beats.map((b) => b.minutes));
    const roots = prep.cands.filter((c) => (c.joinPrev == null || !by.has(c.joinPrev)) && !c.inQuote && c.words >= 6 && !c.question && opensCold(c.text) && !pronounSubject(c.text));
    const hookOk = (c) => { const ch = chainOf(c.n, by); return free(ch) && !statesAny(ch, all) && wordsIn(ch) <= 28; };
    const hookC = roots.find((c) => c.material && hookOk(c)) || roots.find(hookOk);
    if (!hookC) return { hold: "no sentence of the script can open the clock: each one needs a line before it, or states a time of the night itself" };
    const hookChain = chainOf(hookC.n, by);
    for (const n of hookChain) used.add(n);

    // The night in the order it happened (a document lists its times as the report was written, not as the night went).
    const spoken = (b) => prep.cands.some((c) => timesIn(c.text).includes(b.minutes) && !pronounSubject(c.text) && !c.joinPrev && free(chainOf(c.n, by)) && wordsIn(chainOf(c.n, by)) <= 40 && standsAlone(c.text));
    const night = chooseBeats(tl.beats, spoken);
    const take = night.length;
    // When the night is longer than the clip, the beats with a sentence to voice stay and the silent ones go first.
    const ranked = [...night.filter(spoken), ...night.filter((b) => !spoken(b))];
    const statusEst = statusLines.length ? secsOf(wordsIn(statusLines)) : 0;

    const attempt = async (count) => {
      const chosen = night.filter((b) => ranked.indexOf(b) < count);
      const plan = [];            // { beat, chain | null }
      const taken = new Set(hookChain);
      let prevLast = hookChain[hookChain.length - 1];
      let est = 3.9 + secsOf(wordsIn(hookChain));
      chosen.forEach((beat, k) => {
        const hit = prep.cands.filter((c) => !taken.has(c.n) && timesIn(c.text).includes(beat.minutes))
          .map((c) => chainOf(c.n, by))
          .find((ch) => ch.every((n) => !taken.has(n)) && free(ch) && wordsIn(ch) <= 40 && standsAlone(by.get(ch[0]).text) &&
            (!pronounSubject(by.get(ch[0]).text) || prevLast === ch[0] - 1));
        if (hit) { for (const n of hit) taken.add(n); prevLast = hit[hit.length - 1]; est += secsOf(wordsIn(hit)); plan.push({ beat, chain: hit }); }
        else { prevLast = null; est += beatDur(k); plan.push({ beat, chain: null }); }
      });
      const tail = statusLines.length && (statusLeansOn == null || prevLast === statusLeansOn) ? statusLines : [];
      return { plan, tail, est: est + (tail.length ? statusEst : 0) };
    };

    // Beats are added in document order until the estimate reaches the format's length; the real cut lengths then decide.
    let pick = 4;
    for (let n = 4; n <= take; n++) { const { est } = await attempt(n); if (est > SECONDS[1] - 6 && n > 4) break; pick = n; }
    let built = null;
    for (let count = pick; count >= 4; count--) {
      const { plan, tail } = await attempt(count);
      const lines = [...hookChain, ...plan.flatMap((p) => p.chain || []), ...tail];
      const cut = (await mk({ dir, lines, by, material })).filter((it) => it.kind === "voice");
      const itemOf = new Map();
      for (const it of cut) for (const n of it.n || []) itemOf.set(n, it);
      const out = [], emitted = new Set(), mine = new Map();
      const emit = (it) => { if (!emitted.has(it)) { emitted.add(it); out.push(it); } };
      emit(itemOf.get(hookChain[0]));
      plan.forEach((p, k) => {
        if (p.chain) {
          const it = itemOf.get(p.chain[0]);
          emit(it);
          if (!mine.has(it)) mine.set(it, []);
          mine.get(it).push({ n: p.chain[0], beat: p.beat });
        } else {
          const b = { id: `beat${k + 1}`, kind: "beat", dur: beatDur(k), cand: { docs: [], footage: [], places: [], status: false }, beats: [{ ...p.beat, f0: 0, f1: 1 }] };
          out.push(b);
        }
      });
      for (const it of cut) emit(it);
      for (const [it, at] of mine) it.beats = spansOf(it, at, by);
      built = out;
      if (seconds(out) <= SECONDS[1] || count === 4) break;
    }
    const items = built;
    const voiced = items.filter((it) => it.kind === "voice");
    if (!voiced.length) return { hold: "no sentence could be cut for the clock" };
    return { items, hookText: seriesHook(items[0].text), hookLines: HOOK_LINES, coverKinds: ["document"], centre: `doc:${doc.id}`, picture: pictureFor(doc), overlay: overlayFor(doc) };
  },
};

// Where each beat is on screen and heard: [{ a, b, beat, item }] on the clip's clock, in order.
function entriesOf(items) {
  const out = [];
  for (const it of items) for (const b of it.beats || []) out.push({ a: +(it.at + b.f0 * it.dur).toFixed(3), b: +(it.at + b.f1 * it.dur).toFixed(3), beat: b, item: it.id });
  return out;
}

// The picture: the first line over the document's title page, then each beat's page with its time
// highlighted and the camera on its line, and the title page again once the last beat is done.
function pictureFor(doc) {
  return (items, { endAt }) => {
    const es = entriesOf(items);
    const shots = [];
    const push = (a, b, shot, item) => { if (b - a > 0.02) shots.push({ ...shot, a: +a.toFixed(3), dur: +(b - a).toFixed(3), item }); };
    const title = { type: "title", doc: doc.id };
    push(0, es[0].a, title, items[0].id);
    es.forEach((e, i) => {
      const words = doc.wordsByPage[String(e.beat.page)].words;
      const shot = { type: "doc", doc: doc.id, page: e.beat.page, hl: [[e.beat.from, e.beat.to]], range: lineOf(words, e.beat.from, e.beat.to) };
      const next = es[i + 1];
      if (next) push(e.a, next.a, shot, e.item);
      else if (endAt - e.b > 1.5) { push(e.a, e.b, shot, e.item); push(e.b, endAt, title, items[items.length - 1].id); }
      else push(e.a, endAt, shot, e.item);
    });
    return shots;
  };
}

// The readout: large, top third, showing each beat's time and counting forward to it from the one before.
function overlayFor() {
  return (items) => {
    const es = entriesOf(items);
    // min and from are the night's minutes (past 1440 after midnight), so the count runs forward over midnight.
    const m = (beat) => beat.night ?? beat.minutes;
    return { clockBig: true, clock: es.map((e, i) => ({ a: e.a, b: e.b, text: clockText(e.beat.minutes), min: m(e.beat), from: i ? m(es[i - 1].beat) : null })) };
  };
}
