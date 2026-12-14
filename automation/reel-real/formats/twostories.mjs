// Format 4, Two stories: one thing somebody said, and what the record shows, one over the other. The
// top half is where the statement is on record: the document page that carries it, or released
// footage the material locates for that sentence (a released interview, a press conference, body
// camera). The bottom half is the document line that carries the record. Each half is labelled and
// carries its own credit. The statement is heard first, then the line the script gives the
// record, then where the accused stands.
//
// Fair to the accused: when nobody is convicted, the record's side is heard only when the script
// itself attributes it ("investigators said", "prosecutors allege"), never as the narrator's own
// finding. A conviction that was later vacated, overturned or ended in a new trial does not count.
import { standsAlone, pronounSubject } from "../select.mjs";
import { makeItems, lengthOf } from "../items.mjs";
import { statusLine, standaloneStatus, endStatusFor } from "../status.mjs";
import { usable, opensCold, chainOf, seriesHook, HOOK_LINES, byOf } from "../lines.mjs";
import { dropOrphans } from "./series.mjs";
import { ATTRIBUTED } from "../cover.mjs";

export const NAME = "twostories";
const SECONDS = [30, 52];
const WINDOW = 8;

const STATEMENT = /\b(told (police|investigators|detectives|officers|reporters)|said (he|she|they)|claimed|insisted|denied|maintained)\b/i;
const RECORD = /\b(but|however|records?|data|showed|found|evidence|in fact|actually)\b/i;
// A conviction is a completed verdict (R45): past tense or present perfect ("was convicted", "has been found
// guilty", "pleaded guilty", "was sentenced"), in a clause with no negation, condition or future. Anything else
// is not read as a conviction, so the record's sentence must be attributed.
// "convicts" and "sentences" count only with the person after them ("the court sentences him to", "the jury
// convicts the defendant"): "court sentences are public" is the noun, and "the judge convicts only when" is a
// rule, not a verdict (ledger 200).
export const CONVICTED = /\b((was|were|has been|have been|had been|been)\s+(\w+\s+)?(convicted|found guilty|sentenced)|(pleaded|pled)\s+guilty|entered a guilty plea|found\s+(\w+\s+)?guilty|finds\s+\w+\s+guilty|(jury|jurors|judge|court)\s+(convicted|sentenced)|(jury|jurors|judge|court)\s+(convicts|sentences)\s+(him|her|them|the\s+(defendant|accused)|\w+\s+(to|of|on)\b))\b/i;
export const NOT_A_VERDICT = /\b(not|never|no|yet to|if|unless|could|would|may|might|will|faces?|facing|seeks?|seeking)\b/i;
const convictedIn = (t) => CONVICTED.test(t) && !NOT_A_VERDICT.test(t);
const UNDONE = /\b(vacated|overturned|reversed|set aside|withdrawn|withdrew|acquit\w*|mistrial|new trial|not guilty)\b/i;
const CONTRAST = /^(but|however|in fact)\b,?\s*/i;

const docKey = (d) => `${d.doc}:${d.page}`;

const videoOf = (c) => (c.footage || []).find((f) => f.kind === "video");

/** The sentences that report what somebody said and have something to show: a document, or released footage. */
export const statementSides = (cands) => (cands || []).filter((c) => STATEMENT.test(c.text) && (c.docs?.length || videoOf(c)));

// What shows each side of a pair, or null. A statement on a document needs the record on a different page;
// a statement on footage takes any document line of the record's sentence.
function shownBy(said, shows) {
  if (!shows.docs?.length) return null;
  if (said.docs?.length) {
    const bottom = shows.docs.find((d) => docKey(d) !== docKey(said.docs[0]));
    if (bottom) return { top: { kind: "doc", ...said.docs[0] }, bottom };
  }
  const v = videoOf(said);
  return v ? { top: { kind: "footage", id: v.id }, bottom: shows.docs[0] } : null;
}

/** Each statement with a later sentence, within eight, whose document line reads as the record (see shownBy). */
export function pairs(cands) {
  const out = [];
  for (const said of statementSides(cands)) {
    for (const shows of cands) {
      if (shows.n <= said.n || shows.n > said.n + WINDOW || !RECORD.test(shows.text)) continue;
      const by = shownBy(said, shows);
      if (by) out.push({ said, shows, ...by });
    }
  }
  return out;
}

// The sentence that closes the clip, as the viewer meets it: the status statement (R20, R26, R27),
// else the end card's text, else (when no statement can stand alone, so the clip is held anyway) the
// script's own last status sentence, read conservatively.
function closingStatus(cands, byN) {
  const ss = standaloneStatus(cands, byN);
  if (ss && !ss.hold) return { text: ss.text, last: ss.ns[ss.ns.length - 1] };
  const end = endStatusFor([], cands, byN);
  if (typeof end === "string") return { text: end, last: statusLine(cands)?.n };
  const s = statusLine(cands);
  return s ? { text: s.text, last: s.n } : null;
}

/**
 * fairEnough(pair, cands, byN?) -> null | reason
 * null when the clip's closing status says somebody was convicted (and does not take it back); else
 * the record's sentence must itself be attributed to someone.
 */
export function fairEnough(pair, cands, byN = null) {
  const by = new Map((cands || []).map((c) => [c.n, c]));
  const st = closingStatus(cands, byN);
  const after = st?.last != null ? (by.get(st.last + 1) || byN?.get(st.last + 1))?.text || "" : "";
  const convicted = !!st && convictedIn(st.text) && !UNDONE.test(st.text) && !UNDONE.test(after);
  if (convicted) return null;
  if (ATTRIBUTED.test(pair.shows.text)) return null;
  const why = st && convictedIn(st.text) ? "the conviction was undone (vacated, overturned or sent back for a new trial)" : "nobody is convicted";
  return `${why}, and the record's sentence ("${pair.shows.text.slice(0, 70)}") is not attributed to anyone, so the clip would state it as fact.`;
}

/**
 * clipPairs(cands, by) -> pairs whose two spoken lines obey the clip line rules (R19, R23, R24, R40):
 * the said line stands alone, opens cold and names its speaker; the record line may open on But,
 * However or In fact, but not on a bare pronoun unless it is the said line's script successor or join chain.
 */
export function clipPairs(cands, by) {
  const ok = new Set(usable(cands, by).map((c) => c.n));
  return pairs(cands).filter(({ said, shows }) => {
    if (!chainOf(said.n, by).every((n) => ok.has(n)) || pronounSubject(said.text) || !opensCold(said.text)) return false;
    const chain = chainOf(shows.n, by), heard = chainOf(said.n, by);
    if (!chain.every((n) => standsAlone(by.get(n).text, { joined: true }))) return false;
    const lead = CONTRAST.test(shows.text), rest = shows.text.replace(CONTRAST, "").trim();
    if (!opensCold(lead ? rest : shows.text)) return false;
    if (pronounSubject(rest) && chain[0] !== heard[heard.length - 1] + 1 && !chain.includes(said.n)) return false;
    return !chain.some((n) => heard.includes(n));
  });
}

const keyOf = ({ said, shows }) => `twostories-${said.n}-${shows.n}`;
const strength = ({ said, shows }) => (said.docs[0]?.score || videoOf(said)?.score || 0) + (shows.docs[0]?.score || 0);

// The pairs this episode can use, fair and speakable, best first. { none } with the reason when there are none.
function usablePairs(prep) {
  const by = byOf(prep);
  const all = pairs(prep.cands);
  if (!all.length) return { none: "no sentence reports what somebody said and has a document page or released footage to show it, followed within eight sentences by one whose document line reads as the record (a statement on a document needs a different page)" };
  const speakable = clipPairs(prep.cands, by);
  if (!speakable.length) return { none: "none of the statement and record pairs can be spoken: the statement must name who said it and each line must stand alone" };
  const reasons = [], fair = [];
  for (const p of speakable) { const r = fairEnough(p, prep.cands, prep.byN); if (r) reasons.push(r); else fair.push(p); }
  if (!fair.length) return { none: reasons[0] };
  return fair.sort((a, b) => strength(b) - strength(a));
}

const picks = new WeakMap();
// One pair, the one the model chooses when there are several; the model's answer is checked against the usable list.
async function choose(prep, list, { chat, loadConfig, say = () => {} } = {}) {
  if (list.length === 1) return list[0];
  const sig = list.map(keyOf).join(",");
  const hit = picks.get(prep);
  if (hit?.sig === sig) return hit.pair;
  let pair = list[0];
  try {
    if (!chat || !loadConfig) { const llm = await import("../../llm.mjs"); chat = chat || llm.chat; loadConfig = loadConfig || llm.loadConfig; }
    const system = "You choose one pair for a short true-crime clip that sets what somebody said beside what the record shows. Pick the pair where the contrast is clearest and most concrete (names, times, numbers), fair to the accused. Reply with one JSON object only: {\"pick\": <index>}";
    const user = `Episode: ${prep.ep.title}\n\n` + list.map((p, i) => `[${i}] SAID: ${p.said.text}\n    RECORD: ${p.shows.text}`).join("\n");
    const { text } = await chat(system, user, { ...(await loadConfig()), jsonMode: true, timeoutMs: 120000 });
    const j = JSON.parse(String(text).replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
    if (Number.isInteger(Number(j.pick)) && list[Number(j.pick)]) pair = list[Number(j.pick)];
    else say(`  model pick ${JSON.stringify(j.pick)} is not one of the ${list.length} pairs; taking the strongest`);
  } catch (e) { say(`  model pick failed (${e.message}); taking the strongest`); }
  picks.set(prep, { sig, pair });
  return pair;
}

export default {
  name: NAME, seconds: SECONDS, aerialMax: 0, clone: true,

  variants: async (prep, ctx) => {
    if (!prep?.cands?.length) return { none: "the episode has no sentences" };
    const list = usablePairs(prep);
    if (!Array.isArray(list)) return list;
    const pair = await choose(prep, list, ctx);
    return [{ key: keyOf(pair), said: pair.said.n, shows: pair.shows.n }];
  },

  plan: async (prep, variant, { makeItems: mk = makeItems } = {}) => {
    const { material, dir } = prep;
    const by = byOf(prep);
    const list = usablePairs(prep);
    if (!Array.isArray(list)) return { hold: list.none };
    const pair = list.find((p) => keyOf(p) === variant.key);
    if (!pair) return { hold: `the pair ${variant.key} no longer passes the pairs and fairness checks` };
    const { said, shows } = pair;

    // The clip closes on the status statement; it is narrated when it stands alone, else the clip is held.
    const ss = standaloneStatus(prep.cands, by);
    if (ss?.hold) return { hold: ss.hold };
    const statusLines = ss ? ss.ns.flatMap((n) => chainOf(n, by)).filter((n, i, a) => a.indexOf(n) === i) : [];
    const head = chainOf(said.n, by), show = chainOf(shows.n, by);
    if ([...head, ...show].some((n) => statusLines.includes(n))) return { hold: "the statement or the record line is part of the status sentence" };

    // Between the two, and after the record, whatever stands alone, in script order, until the clip is long enough.
    const ok = new Set(usable(prep.cands, by).map((c) => c.n));
    const first = head[0], last = show[show.length - 1];
    const fill = (from, to) => prep.cands.filter((c) => c.n > from && c.n < to && ok.has(c.n) && !c.question && c.words <= 40 && !statusLines.includes(c.n) && !head.includes(c.n) && !show.includes(c.n)).map((c) => c.n);
    const between = fill(head[head.length - 1], show[0]);
    const after = fill(last, last + 1 + WINDOW);
    const compose = (extra) => {
      const mid = [...head, ...between, ...show, ...extra].filter((n, i, a) => a.indexOf(n) === i).sort((a, b) => a - b);
      return dropOrphans([...mid, ...statusLines], by, new Set([...head, ...statusLines]));
    };
    let used = 0, lines = compose([]), items = await mk({ dir, lines, by, material });
    while (lengthOf(items) < SECONDS[0] + 3 && used < after.length) { used++; lines = compose(after.slice(0, used)); items = await mk({ dir, lines, by, material }); }
    if (lengthOf(items) > SECONDS[1] - 1 && used) { used = 0; lines = compose([]); items = await mk({ dir, lines, by, material }); }
    const voiced = items.filter((it) => it.kind === "voice");
    const hear = (n) => voiced.find((it) => (it.n || []).includes(n));
    if (!hear(first) || !hear(shows.n)) return { hold: "the statement and the record line could not both be cut from the voice" };
    if (!opensCold(items[0].text)) return { hold: `the clip would open on "${items[0].text.slice(0, 60)}", which needs a line before it` };

    // The two pictures: where the statement is on record, over the document line that carries the record.
    const shot = (d) => (d.kind === "footage" ? { type: "footage", id: d.id } : { type: "doc", doc: d.doc, page: d.page, hl: [[d.from, d.to]], range: [d.from, d.to] });
    const { top, bottom } = pair;
    const firstId = items[0].id;
    return {
      items, hookText: seriesHook(items[0].text), hookLines: HOOK_LINES, coverKinds: ["document"],
      centre: top.kind === "doc" ? `doc:${top.doc}:p${top.page}` : `footage:${top.id}`,
      picture: (its, { endAt }) => [{ type: "split", a: 0, dur: +endAt.toFixed(3), top: shot(top), bottom: shot(bottom), item: firstId }],
      overlay: (its, { endAt }) => ({ split: { a: 0, b: endAt, top: "What was said", bottom: "What the record shows" } }),
    };
  },
};
