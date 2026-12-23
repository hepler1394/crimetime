#!/usr/bin/env node
// Podcast studio: find the sentences a repetition cut left pointing at nothing.
//
//   node automation/script-orphans.mjs <draft-id> [--json]     report only, changes nothing
//
// 2026-12-22: episode-revise.mjs --repeats cut the sentence that introduced Teresa Halbach from her own
// episode, and the script went on "she was there to photograph a minivan" with nobody named. The same cut
// left "another juror" with no first juror, "that settlement money" with no settlement, and "November 14 of
// that year" after the wrong year. The fact gate cannot see it (every claim is still in the notes) and the
// audio audit cannot either (the clone said exactly what the script says).
//
// So every paragraph a cut touched is read against what comes before it. One that points at a person, thing
// or year the listener has not been given is put right from its own original wording, or put back whole.
import { readFile } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chat, loadConfig } from "./llm.mjs";

const GAPS = `- "he", "she", "they" or "that team" when the person meant was not named in this paragraph or the paragraph just before it, or would be taken for somebody else;
- "that settlement", "that ruling", "another juror", "the petition" when no such thing has been mentioned yet;
- "that year", "three days later", "following that decision" when what was said last makes it the wrong year or the wrong decision.
Do not report style, repetition, missing detail, or anything that was introduced earlier and is clear from it.`;
const said = (p, words) => String(p).toLowerCase().includes(String(words).toLowerCase().replace(/[.,]$/, ""));
const parse = (t) => { const m = String(t).match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : {}; } catch { return {}; } };

/** Paragraph pi read cold, after the script before it: -> [{ words, missing }], empty when it stands. */
export async function orphansIn(script, pi, cfg) {
  const before = script.slice(0, pi).filter(Boolean).join("\n\n");
  const { text } = await chat(
    `You check a spoken podcast script for sentences that point at something the listener was never given. You get everything said so far, then one paragraph. Report only a real gap a first-time listener would trip on:
${GAPS} Most paragraphs have nothing wrong.
Reply with JSON only: {"orphans":[{"words":"<the exact words>","missing":"<who or what the listener was not given>"}]}`,
    `SAID SO FAR:\n${before || "(nothing; this is the opening)"}\n\nPARAGRAPH TO CHECK:\n${script[pi]}`,
    { ...cfg, jsonMode: true, role: "checker" });
  const list = parse(text).orphans;
  return (Array.isArray(list) ? list : []).filter((o) => o?.words && said(script[pi], o.words));
}

/** The whole script in one call, for a scan: -> [{ pi, words, missing }]. */
export async function scanOrphans(script, cfg) {
  const { text } = await chat(
    `You read a spoken podcast script from the start, as a first-time listener. Report only a real gap a listener would trip on:
${GAPS} A good script has none.
Reply with JSON only: {"orphans":[{"paragraph":<number>,"words":"<the exact words>","missing":"<who or what the listener was not given>"}]}`,
    script.map((p, i) => `[${i}] ${p}`).join("\n\n"), { ...cfg, jsonMode: true, role: "checker" });
  const list = parse(text).orphans;
  if (!Array.isArray(list)) throw new Error("the checker gave no list");
  return list.filter((o) => o?.words && script[o.paragraph] != null && said(script[o.paragraph], o.words)).map((o) => ({ pi: +o.paragraph, words: o.words, missing: o.missing }));
}

/**
 * mendOrphans({ script, originals, cfg, say }): originals maps paragraph index -> its text before the cut.
 * Changes script in place; -> [{ pi, how: "mended" | "restored", orphans }].
 */
export async function mendOrphans({ script, originals, cfg, say = () => {} }) {
  const fixed = [];
  for (const pi of Object.keys(originals).map(Number).sort((a, b) => a - b)) {
    const original = originals[pi];
    if (!String(script[pi] || "").trim() || script[pi] === original) continue;
    const orphans = await orphansIn(script, pi, cfg);
    if (!orphans.length) {
      // The cut can break the paragraph after it instead ("he used that settlement money", 2026-12-21).
      const after = pi + 1 < script.length && originals[pi + 1] === undefined ? await orphansIn(script, pi + 1, cfg) : [];
      if (!after.length) continue;
      fixed.push({ pi, how: "restored", orphans: after, cut: script[pi] });
      script[pi] = original;
      say(`  paragraph ${pi}: restored for the one after it (${after.map((o) => `"${o.words}"`).join(", ")})`);
      continue;
    }
    const { text } = await chat(
      `A paragraph of a podcast script was shortened and now points at something the listener was not given. Put the missing name, thing or date back, using only words and facts from the ORIGINAL paragraph. Change nothing else. Reply with JSON only: {"paragraph":"<text>"}`,
      `ORIGINAL:\n${original}\n\nSHORTENED:\n${script[pi]}\n\nWHAT IS MISSING:\n${orphans.map((o) => `- "${o.words}": ${o.missing}`).join("\n")}`,
      { ...cfg, jsonMode: true, role: "writer" });
    const next = String(parse(text).paragraph || "").replace(/\s+/g, " ").trim();
    const cut = script[pi];
    let how = "restored";
    if (next && next.length <= original.length) {
      script[pi] = next;
      if (!(await orphansIn(script, pi, cfg)).length) how = "mended";
    }
    if (how === "restored") script[pi] = original;
    say(`  paragraph ${pi}: ${how} (${orphans.map((o) => `"${o.words}"`).join(", ")})`);
    fixed.push({ pi, how, orphans, cut });
  }
  return fixed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) { console.log("usage: script-orphans.mjs <draft-id> [--json]"); process.exit(2); }
  const ep = JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), "studio", "drafts", id, "episode.json"), "utf8"));
  const found = await scanOrphans(ep.script, await loadConfig());
  if (!args.includes("--json")) for (const o of found) console.log(`P${o.pi}: "${o.words}" (${o.missing})`);
  console.log(args.includes("--json") ? JSON.stringify({ ok: true, id, paragraphs: ep.script.length, found }) : `${id}: ${found.length} place(s) in ${ep.script.length} paragraphs point at something not introduced.`);
}
