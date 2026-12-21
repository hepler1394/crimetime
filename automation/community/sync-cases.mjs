#!/usr/bin/env node
// Pushes the case list into Supabase (cts_cases): every entry in cases.json,
// plus a case for each published episode that no existing case covers. Upsert by slug,
// so hand edits made in the studio or the database are kept (only the fields
// below are written, and summary/status only when empty), except that status and
// years in case-facts.json always win.
//
//   node automation/community/sync-cases.mjs [--json]
// Env from automation/.env.community (local) or the process (CI/Vercel).

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadEnv } from "./env.mjs";
import { sb } from "./lib.js";

const here = dirname(fileURLToPath(import.meta.url));
const AUTO = join(here, "..");
await loadEnv();
const asJson = process.argv.includes("--json");
const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return fb; } };

const { cases = [] } = await readJson(join(AUTO, "cases.json"), {});
const eps = (await readJson(join(AUTO, "episodes.json"), { episodes: [] })).episodes || [];
const existing = Object.fromEntries((await sb("cts_cases?select=slug,summary,status,episode_slug,image")).map((c) => [c.slug, c]));

const rows = [];
for (const c of cases) {
  const ex = existing[c.slug] || {};
  // An episode about this case? Match by caseSlug recorded at publish time, else by title.
  const ep = eps.find((e) => e.caseSlug === c.slug) || eps.find((e) => e.title.toLowerCase().includes(c.title.toLowerCase().replace(/^the /, "")));
  rows.push({
    slug: c.slug, title: c.title, angle: c.angle || "", years: c.year || "",
    // `angle` is the brief the drafter writes from; `summary` is what the public reads. A
    // brief that is really an instruction ("DO NOT RETELL THE MURDERS. Chapter 1 and ONLY
    // chapter 1...") went onto the Moscow case page as its description, so a case whose
    // brief is not fit to print carries its own summary in cases.json, and that wins.
    summary: c.summary || ex.summary || c.angle || "",
    status: ex.status || (/present/.test(c.year || "") ? "open" : "closed"),
    episode_slug: ex.episode_slug || ep?.slug || "",
    image: ex.image || ep?.image || "",
    sources: [],
  });
}
// Episodes with no backlog entry become cases of their own.
//
// Only those. Until 2026-11-21 an episode drafted from a backlog case still got a second
// row here whenever its title did not contain the case's (the "The Murdaugh Family
// Murders" episode and the "Alex Murdaugh" case), and the site ended up with 44 case pages
// for about 22 cases. An episode that names the case it was drafted from (caseSlug, written
// by episode-publish.mjs) is linked above when that case has no episode yet; when the case
// already has one, there is nothing to write, because the generators read caseSlug
// (case-canon.mjs) and put the episode on that case's page. Either way no row is made.
// Rows that earlier runs made are still written below, so nothing already in the database
// changes or goes stale; no row is ever deleted here.
for (const e of eps) {
  if (rows.some((r) => r.episode_slug === e.slug)) continue;
  if (e.caseSlug && (rows.some((r) => r.slug === e.caseSlug) || existing[e.caseSlug])) continue;
  const slug = e.caseSlug || e.slug.replace(/^crimetimesnacks-/, "").replace(/-part-\d+$/, "");
  if (rows.some((r) => r.slug === slug)) continue;
  const ex = existing[slug] || {};
  rows.push({ slug, title: e.title.replace(/^CrimeTimeSnacks:\s*/i, "").replace(/\s*\|.*$/, "").trim(), angle: "", years: (e.date || "").slice(0, 4), summary: ex.summary || e.description || "", status: ex.status || "open", episode_slug: e.slug, image: ex.image || e.image || "", sources: [] });
}
// Status and years that have been checked (case-facts.json) win over everything above: the
// episode's publish year, the "present" guess, and whatever status the first sync wrote.
const facts = (await readJson(join(here, "case-facts.json"), { cases: {} })).cases || {};
for (const r of rows) {
  const f = facts[r.slug];
  if (f?.status) r.status = f.status;
  if (f?.years) r.years = f.years;
  if (f?.summary) r.summary = f.summary;
}
await sb("cts_cases?on_conflict=slug", { method: "POST", body: rows, prefer: "resolution=merge-duplicates,return=minimal" });
const msg = `Synced ${rows.length} cases to Supabase (${rows.filter((r) => r.episode_slug).length} linked to episodes).`;
console.log(asJson ? JSON.stringify({ ok: true, cases: rows.length, message: msg }) : msg);
