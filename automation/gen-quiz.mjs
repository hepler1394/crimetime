#!/usr/bin/env node
// AI quiz writer. Generates one new 5-question true-crime quiz in Cory's voice
// (see voice.md) and adds it to quizzes.json, then rebuilds quiz.html.
// Local LM Studio first, cloud fallback — no keys in code (see llm.mjs).
//
// The quiz is written from a source and checked against it (quiz-check.mjs): the research
// notes for the topic, the post, the episode transcript. A question whose names, numbers or
// years the source does not carry, or whose year the source ties to a different event, is
// dropped; a quiz left with fewer than three questions, or with no source at all, is held in
// automation/studio/quiz-held/ and Cory is told. A hold exits 0: the content run and the feed
// sync carry on without a new quiz. Added 2026-12-08 after a question put the Sheppard trial
// in 1955, the year of Kirk's affidavit.
//
// Usage:
//   node automation/gen-quiz.mjs                 (topic picked from recent posts/episodes)
//   node automation/gen-quiz.mjs "The Delphi case"

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { chat, loadConfig } from "./llm.mjs";
import { checkQuiz } from "./quiz-check.mjs";
import { notifyCory } from "./notify-cory.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const stripFence = (s) => s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();

async function loadVoice() {
  try { return await readFile(join(__dirname, "voice.md"), "utf8"); } catch { return ""; }
}

async function pickTopic() {
  const arg = process.argv.slice(2).filter((a) => !a.startsWith("--"))[0];
  if (arg) return arg;
  // Prefer a case the site already covers: newest episode or blog post not yet quizzed.
  try {
    const [quizzes, episodes, blog] = await Promise.all([
      readFile(join(__dirname, "quizzes.json"), "utf8").then(JSON.parse),
      readFile(join(__dirname, "episodes.json"), "utf8").then(JSON.parse).catch(() => ({ episodes: [] })),
      readFile(join(__dirname, "blog.json"), "utf8").then(JSON.parse).catch(() => ({ posts: [] })),
    ]);
    const quizzed = new Set(quizzes.quizzes.map((q) => q.sourceTopic).filter(Boolean));
    // One quiz per CASE, not per title. Matching on the exact title let every new JonBenet
    // episode or post spawn another JonBenet quiz: by 2026-09-24 the page had three of them,
    // two on Watts, two on Menendez, two on Delphi. A candidate that shares a distinctive
    // word with an existing quiz's title or topic is treated as already covered.
    const GENERIC = new Set("the a an and of in on at to for with from case file files facts fact what you really know just evidence murders murder brothers family killer killing crime true iq history forensics caught technology infamous unsolved cold quiz part update years interrogation disappearance stabbing apartment beach names appeal plea parole thirty".split(" "));
    const keys = (s) => new Set(String(s || "").toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !GENERIC.has(w) && !/^\d+$/.test(w)));
    const covered = quizzes.quizzes.map((q) => new Set([...keys(q.title), ...keys(q.sourceTopic)]));
    const alreadyCovered = (title) => { const k = keys(title); return covered.some((c) => [...k].some((w) => c.has(w))); };
    const candidates = [
      ...episodes.episodes.map((e) => e.title),
      ...blog.posts.map((p) => p.title),
    ];
    for (const c of candidates) if (!quizzed.has(c) && !alreadyCovered(c)) return c;
    console.log("Every case on the site already has a quiz. Nothing to write.");
    process.exit(0);
  } catch { /* fall through */ }
  return "Famous forensic breakthroughs in true crime history";
}

// Everything the site already holds about the topic: research notes filed under the topic's,
// the post's or the case's slug (written by episode-research.mjs, on the studio PC only), the
// post itself, and the episode's transcript and description.
async function loadSource(topic) {
  const json = (f) => readFile(join(__dirname, f), "utf8").then(JSON.parse).catch(() => null);
  const text = (f) => readFile(join(__dirname, f), "utf8").catch(() => "");
  const [blog, episodes] = await Promise.all([json("blog.json"), json("episodes.json")]);
  const post = (blog?.posts || []).find((p) => p.title === topic);
  const episode = (episodes?.episodes || []).find((e) => e.title === topic);
  const slugs = [...new Set([slugify(topic), post?.slug, post?.caseSlug, episode?.slug, episode?.caseSlug].filter(Boolean))];
  const parts = [];
  for (const s of slugs) parts.push(await text(join("studio", "research", s, "research.md")));
  if (post) parts.push((post.body || []).filter((b) => !b.startsWith("## ")).join("\n"));
  if (episode) {
    parts.push(episode.description || "");
    const t = await json(join("transcripts", `${episode.slug}.json`));
    parts.push((t?.segments || []).map((s) => s.text).join(" "));
  }
  return parts.filter((p) => p.trim()).join("\n\n");
}

const topic = await pickTopic();
const voice = await loadVoice();
const source = (await loadSource(topic)).slice(0, 90000);
const today = new Date().toLocaleDateString("en-CA");
async function hold(why, quiz, held = []) {
  const dir = join(__dirname, "studio", "quiz-held");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${today}-${slugify(quiz?.title || topic)}.json`);
  await writeFile(file, JSON.stringify({ topic, why, held, quiz }, null, 2) + "\n", "utf8");
  console.log(`Held: ${why}. Nothing published. Saved to ${file}.`);
  for (const h of held) console.log(`  - ${h.q}\n      ${h.reasons.join("; ")}`);
  await notifyCory(`CrimeTimeSnacks quiz: held "${quiz?.title || topic}" (${why}). Not published. Saved at ${file}.`);
  process.exit(0);
}
if (!source.trim()) await hold("no source to check against", null);

const SYSTEM = `You write true-crime quizzes for CrimeTimeSnacks. Follow this voice guide exactly:

${voice}

CRITICAL quiz rules:
- 5 questions. Use ONLY facts in the SOURCE. Every name, date and number in a question, its correct answer and its explanation must appear in the SOURCE, and a year must be the year the SOURCE gives for that exact event: the year of a trial is not the year of an affidavit filed after it. If the SOURCE does not say it, leave it out. Do not add anything you remember about the case.
- If a case detail is disputed, DO NOT use it — pick a safer fact. An expert's opinion is that expert's opinion, never proof.
- Respect victims. No gore. Presumption of innocence for anyone not convicted.
- 4 options per question, exactly one correct. Wrong answers plausible but clearly wrong to someone who knows the case.
- "explain" teaches one detail most people miss, in Cory's voice.
Output ONLY valid minified JSON, no markdown:
{"title": string (punchy, max 40 chars), "tag": string (2-3 words, e.g. "Episode Case" or "Detective Skills"), "description": string (max 140 chars, Cory's voice), "questions": [{"q": string, "options": [string,string,string,string], "answer": number (0-3 index), "explain": string}]}`;

console.log(`Quiz topic: ${topic}`);
const cfg = await loadConfig();
const { text, provider } = await chat(SYSTEM, `Write the quiz about: ${topic}\n\nSOURCE\n${source}`, cfg);
console.log(`Generated via: ${provider}`);

let obj;
try {
  obj = JSON.parse(stripFence(text));
} catch {
  console.error("Model did not return valid JSON:\n" + text.slice(0, 400));
  process.exit(1);
}
if (!obj.title || !Array.isArray(obj.questions) || obj.questions.length < 3) {
  console.error("Generated quiz missing title/questions.");
  process.exit(1);
}
const bad = obj.questions.find(
  (q) => !q.q || !Array.isArray(q.options) || q.options.length !== 4 || typeof q.answer !== "number" || q.answer < 0 || q.answer > 3
);
if (bad) { console.error("Malformed question — aborting."); process.exit(1); }

const verdict = checkQuiz(obj, source);
if (!verdict.ok) await hold(verdict.why, obj, verdict.held);
if (verdict.held.length) {
  console.log(`Dropped ${verdict.held.length} question(s) the source does not support:`);
  for (const h of verdict.held) console.log(`  - ${h.q}\n      ${h.reasons.join("; ")}`);
  obj.questions = verdict.kept;
}

const path = join(__dirname, "quizzes.json");
const data = JSON.parse(await readFile(path, "utf8"));
const slug = slugify(obj.title);
if (data.quizzes.some((q) => q.slug === slug)) {
  console.error(`Quiz "${slug}" already exists. Skipping.`);
  process.exit(0);
}
data.quizzes.unshift({
  slug,
  title: obj.title.trim(),
  tag: (obj.tag || "Case Quiz").trim(),
  description: (obj.description || "").trim(),
  created: new Date().toISOString().slice(0, 10),
  sourceTopic: topic,
  questions: obj.questions,
});
data.meta = data.meta || {};
data.meta.updated = new Date().toISOString();
await writeFile(path, JSON.stringify(data, null, 2) + "\n", "utf8");
console.log(`Added quiz: ${obj.title} (${slug})`);
try {
  const { logImprovement } = await import("./ledger.mjs");
  await logImprovement(`Published new quiz: "${obj.title}" (${obj.questions.length} questions)`);
} catch { /* ledger optional */ }

const r = spawnSync(process.execPath, [join(__dirname, "build-quiz.mjs")], { stdio: "inherit", cwd: ROOT });
process.exit(r.status ?? 0);
