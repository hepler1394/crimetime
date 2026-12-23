#!/usr/bin/env node
// Podcast studio: find what is left of a scene the repetition cut took most of.
//
//   node automation/script-leftovers.mjs <draft-id> [--json]     report only, changes nothing
//
// 2026-12-23: the live Maura Murray episode told her last weekend in full, then half an hour of script later
// told it again as six stranded lines: "The case file shows no documentation of any field sobriety tests being
// conducted. We still do not know exactly who made that call or what was said. That night at 11:30, Fred called
// his daughter." The cut works a sentence at a time, so it deletes the lines that repeat and keeps the ones that
// do not, and a retold scene comes out as debris. script-orphans.mjs reads one paragraph against what came
// before it, and each of these passes on its own: everything in them had been introduced, forty paragraphs ago.
//
// The answer is to take the whole run out, which costs no recording when it happens before voicing. Two
// separate reads have to call it leftover. If something is told only there, one plain paragraph with those facts
// takes its place (the fact gate reads it afterwards like any other). If what is left would not stand without
// the run, nothing is changed and the run is reported.
import { readFile } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chat, loadConfig } from "./llm.mjs";
import { orphansIn } from "./script-orphans.mjs";

const parse = (t) => { const m = String(t).match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch { return null; } };
const ASK = `You read a spoken podcast script from the start, as a first-time listener. An automatic pass cut repeated passages out of it, and sometimes left debris: a run of two or more paragraphs in a row that is what remains of a SECOND telling of something the script already told in full earlier. Such a run is short disconnected sentences, often out of time order, that go back over events already covered and no longer make a scene of their own.
Report only runs like that. Do not report a one-line callback, a recap that adds a new fact or a new angle, a section that stands on its own, or anything about style.
For each run give the first and last paragraph number of the whole run, the paragraph numbers where the same events were told in full earlier, and any fact that is told ONLY inside the run.
A good script has none. Reply with JSON only: {"runs":[{"from":<n>,"to":<n>,"toldAt":[<n>],"onlyHere":["<fact>"],"why":"<one sentence>"}]}`;

/** What two reads agree on: paragraphs both put in a run, joined up again. -> [{ from, to, onlyHere, why }] */
export function agreed(a, b, script) {
  const ok = (r) => Number.isInteger(r?.from) && Number.isInteger(r?.to) && r.from > 0 && r.to > r.from && r.to < script.length
    && (r.toldAt || []).some((n) => n < r.from);
  const holding = (runs, i) => runs.filter(ok).filter((r) => i >= r.from && i <= r.to);
  const out = [];
  script.forEach((p, i) => {
    if (!String(p || "").trim()) return;
    const x = holding(a, i), y = holding(b, i);
    if (!x.length || !y.length) return;
    const last = out[out.length - 1];
    const joined = last && !script.slice(last.to + 1, i).some((q) => String(q || "").trim());
    const run = joined ? last : { from: i, to: i, onlyHere: [], why: x[0].why || "" };
    run.to = i;
    for (const r of [...x, ...y]) for (const f of r.onlyHere || []) if (!run.onlyHere.includes(f)) run.onlyHere.push(f);
    if (!joined) out.push(run);
  });
  return out.filter((r) => r.to > r.from);
}

/** Two separate reads of the whole script. */
export async function leftoversIn(script, cfg) {
  const text = script.map((p, i) => (String(p || "").trim() ? `[${i}] ${p}` : "")).filter(Boolean).join("\n\n");
  const reads = [];
  for (let k = 0; k < 2; k++) {
    const runs = parse((await chat(ASK, text, { ...cfg, jsonMode: true, role: "checker" })).text)?.runs;
    if (!Array.isArray(runs)) throw new Error("the checker gave no list");
    if (!runs.length) return [];
    reads.push(runs);
  }
  return agreed(reads[0], reads[1], script);
}

/** One paragraph with the facts told only in the run, for a listener who has heard `before`. "" when it cannot be done. */
async function onlyFacts(script, run, cfg) {
  const { text } = await chat(
    `You edit the script of a spoken true crime podcast. A run of leftover paragraphs is coming out. These facts are told only there, so write ONE short paragraph, two to four plain spoken sentences, that gives them and nothing else. Name every person in full and give the year where it helps, because the listener last heard of them a while ago. Use only facts found in the run or in what was said before it. Never write "as I mentioned" or "you already know". If the facts are too small to matter to a listener, return an empty string. Reply with JSON only: {"paragraph":"<text>"}`,
    `SAID BEFORE:\n${script.slice(0, run.from).filter(Boolean).join("\n\n")}\n\nTHE RUN COMING OUT:\n${script.slice(run.from, run.to + 1).filter(Boolean).join("\n\n")}\n\nTOLD ONLY THERE:\n${run.onlyHere.map((x) => `- ${x}`).join("\n")}`,
    { ...cfg, jsonMode: true, role: "writer" });
  const p = parse(text)?.paragraph;
  if (p == null) throw new Error("the writer gave no paragraph");
  return String(p).replace(/\s+/g, " ").trim();
}

/** Takes every run out, changing script in place (an emptied paragraph is ""). -> [{ from, to, dropped, kept, why }] */
export async function dropLeftovers({ script, cfg, say = () => {} }) {
  const done = [];
  for (const run of await leftoversIn(script, cfg)) {
    const span = `paragraphs ${run.from}-${run.to}`;
    const kept = run.onlyHere.length ? await onlyFacts(script, run, cfg) : "";
    const without = script.map((p, i) => (i === run.from ? kept : i > run.from && i <= run.to ? "" : p));
    const next = without.findIndex((p, i) => i > run.to && String(p || "").trim());
    const gap = [...(kept ? await orphansIn(without, run.from, cfg) : []), ...(next > -1 ? await orphansIn(without, next, cfg) : [])];
    if (gap.length) {
      say(`  ${span}: leftovers of an earlier scene, but the script does not stand without them (${gap.map((o) => `"${o.words}"`).join(", ")}). Left in.`);
      done.push({ ...run, dropped: false });
      continue;
    }
    for (let i = run.from; i <= run.to; i++) script[i] = without[i];
    say(`  ${span}: what was left of a scene told earlier; taken out.${kept ? ` In its place: "${kept}"` : ""}`);
    done.push({ ...run, dropped: true, kept });
  }
  return done;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) { console.log("usage: script-leftovers.mjs <draft-id> [--json]"); process.exit(2); }
  const ep = JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), "studio", "drafts", id, "episode.json"), "utf8"));
  const script = [...ep.script];
  const runs = await dropLeftovers({ script, cfg: await loadConfig(), say: args.includes("--json") ? undefined : console.log });
  console.log(args.includes("--json") ? JSON.stringify({ ok: true, id, paragraphs: ep.script.length, runs })
    : `${id}: ${runs.length} run(s) of leftovers in ${ep.script.length} paragraphs, ${runs.filter((r) => r.dropped).length} that could come out. Nothing was changed.`);
}
