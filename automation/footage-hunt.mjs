#!/usr/bin/env node
// The footage hunt: for one published episode, find what each agency its research names has
// itself released about the case, and cut the moments the short-video formats can use.
//
//   node automation/footage-hunt.mjs <episode-id> [--plan]
//
// Only channels recorded in reel-real/channels.mjs are touched (each one is linked from an
// official site). --plan lists what it would add, from yt-dlp's metadata alone; it downloads
// nothing and writes nothing. Without --plan, each upload whose title names the case is first
// confirmed by a model: it reads the matched titles of a channel and says which are about the case
// (a title that shares only a first name or a common word with it is not), and nothing is added
// before that answer; if it fails, nothing from that channel is added. --plan asks the model too,
// so it shows what a real hunt would add. Each confirmed upload is added to the footage library at
// the channel's tier (metadata and captions only), a model reads the captions and proposes 4 to 40
// second sections (its prompt names the case and asks for nothing when the video is about another),
// picks marked distress, child or uncharged are dropped, and each remaining section is cut: the only
// step that downloads, and only that section. Faces in every clip default to blur; this script never
// sets keep.
//
// Exit 0 when it ran, 2 when it could not (no such episode, nothing to do is still 0).

import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OFFICIAL_CHANNELS, officialChannel } from "./reel-real/channels.mjs";
import { KINDS, clipSeconds, addSource, cutClip, flagOf } from "./footage.mjs";
import { canonicalSlug } from "./case-canon.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const DRAFTS = join(here, "studio", "drafts");
const MIN_S = 4, MAX_S = 40;

// What the cutter makes of a pick: footage.mjs cuts at most MAX_CLIP_S from its start (clipSeconds), so a longer
// pick is clamped to that here. The flags hold for the whole section, so they hold for the part kept.
export const clampPick = (p) => ({ ...p, out: p.in + clipSeconds(p.in, p.out) });

// A pick the formats may cut: a section of 4 to 40 seconds of a known kind (cut to its first MAX_CLIP_S), never one that
// carries a victim's or a family's distress, a child, or someone who was never charged.
export function keepPick(p) {
  if (!p || typeof p !== "object") return false;
  // A pick is cut only when all three flags were answered and none is set; a missing one is not a no.
  if (p.distress !== false || p.child !== false || p.uncharged !== false) return false;
  const a = Number(p.in), b = Number(p.out);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0) return false;
  const len = b - a;
  if (len < MIN_S || len > MAX_S) return false;
  return KINDS.includes(p.kind);
}

// The model's answer to picks, flags kept so keepPick can drop them. Anything unreadable is [].
export function parsePicks(text) {
  const s = String(text || "");
  const m = /\{[\s\S]*\}/.exec(s);
  if (!m) return [];
  let j;
  try { j = JSON.parse(m[0]); } catch { return []; }
  if (!Array.isArray(j?.picks)) return [];
  return j.picks.filter((p) => p && typeof p === "object").map((p) => ({
    in: Number(p.in), out: Number(p.out), kind: String(p.kind || ""), why: String(p.why || ""),
    distress: flagOf(p.distress), child: flagOf(p.child), uncharged: flagOf(p.uncharged),
  }));
}

// Accepted channels whose agency the research names. An entry matches on its `match` phrases, or
// its office name when it has none.
export function channelsFor(research, table = OFFICIAL_CHANNELS) {
  const text = String(research || "").toLowerCase().replace(/[\u2019']s\b/g, "").replace(/\s+/g, " ");
  if (!text) return [];
  const out = [];
  for (const [url, e] of Object.entries(table)) {
    if (!officialChannel(url, table).ok) continue;
    const names = (e.match && e.match.length ? e.match : [e.office]).map((n) => String(n).toLowerCase());
    if (names.some((n) => text.includes(n))) out.push({ url, office: e.office, rights: /court/i.test(e.office) ? "court" : "agency" });
  }
  return out;
}

const STOP = new Set(["the", "and", "murder", "murders", "case", "killer", "disappearance", "family", "years", "trial", "appeal", "appeals", "update", "with", "from", "that", "this", "what", "story", "night", "death", "killing", "facts", "file", "files", "thirty", "plea", "deal", "parole", "bridge", "guy", "touch", "floppy", "disk", "ciphers"]);
const words = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
// The words that name the case, for matching an upload's title. A word that is also in the
// agency's own name is left out ("idaho" on the Idaho State Police channel names nothing); if that
// leaves nothing, the case's own words stand.
export function caseTerms(sources, officeName = "") {
  const all = [...new Set(sources.flatMap(words))].filter((w) => !STOP.has(w));
  const own = new Set(words(officeName));
  const kept = all.filter((w) => !own.has(w));
  return kept.length ? kept : all;
}
// An agency channel sometimes re-posts an interview it gave a network. That video is the network's.
const NEWS_TITLE = /\b(newsmax|fox( news| carolina)?|cnn|msnbc|nbc|abc news|cbs|newsnation|good morning america|today show|dateline|48 hours|nancy grace|court tv|law ?(&|and) ?crime|interview with)\b/i;
export const isNewsTitle = (title) => NEWS_TITLE.test(String(title || ""));
export const titleNamesCase = (title, terms) => terms.some((t) => new RegExp(`\\b${t.replace(/[^a-z0-9]/g, "")}\\b`, "i").test(String(title || "")));




/* ---------------------------------------------------------------- real dependencies */
const YTDLP = ["D:/Dev/GitHub/Glasswing/resources/bin/yt-dlp.exe", "yt-dlp"].find((p) => p === "yt-dlp" || existsSync(p));

// A channel's uploads from yt-dlp's flat listing: titles and ids, no video, no captions. Killed after five
// minutes, so one channel that hangs is an error on that channel, not a hunt that never ends. spawn is for tests.
export const LIST_TIMEOUT_MS = 5 * 60 * 1000;
export function listUploads(channelUrl, spawn = spawnSync) {
  const url = channelUrl.replace(/\/+$/, "") + "/videos";
  const r = spawn(YTDLP, ["--flat-playlist", "--skip-download", "--no-warnings", "--playlist-end", "300", "-J", url], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: LIST_TIMEOUT_MS, killSignal: "SIGKILL" });
  if (r.error?.code === "ETIMEDOUT") throw new Error(`listing ${channelUrl} timed out after ${LIST_TIMEOUT_MS / 60000} minutes`);
  if (r.status !== 0) throw new Error(`could not list ${channelUrl}: ${(r.stderr || r.stdout || "").trim().slice(-200)}`);
  return (JSON.parse(r.stdout).entries || []).filter((e) => e?.id && e.title).map((e) => ({ id: e.id, title: e.title, url: e.url || `https://www.youtube.com/watch?v=${e.id}`, seconds: e.duration || 0 }));
}

const readCues = (caseSlug, id) => {
  const f = join(here, "studio", "footage", caseSlug, "sources", `${id}.cues.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : [];
};

// The case as the model is told it: the episode title, and the case title when it is a real name rather than a slug.
export function caseLabelOf(ep) {
  const t = String(ep?.title || "").trim(), c = String(ep?.caseTitle || "").trim();
  return c && c !== t && !/^[a-z0-9]+(-[a-z0-9]+)+$/.test(c) ? `${t} (${c})` : t;
}

const ABOUT_SYSTEM = `You are given a true-crime case and the titles of uploads from an official agency's channel. Return ONLY a JSON object: {"about":["id", ...]} listing the uploads whose title shows they are about this case: its victims, the accused, the investigation or the court case. An upload about another case, or one that shares only a first name, a place or a common word with the case, is not about it. When unsure, leave it out.`;

export function aboutPrompt(caseLabel, uploads) {
  return { system: ABOUT_SYSTEM, user: `CASE: ${caseLabel}\n\n${uploads.map((u) => `${u.id}  ${u.title}`).join("\n")}` };
}

// The ids the model confirmed, only ones that were asked about. Text that is not an {"about": [...]} object throws, so the hunt fails closed.
export function parseAbout(text, uploads) {
  const m = /\{[\s\S]*\}/.exec(String(text || ""));
  if (!m) throw new Error("the model's answer had no JSON object");
  let j;
  try { j = JSON.parse(m[0]); } catch { throw new Error("the model's answer was not valid JSON"); }
  if (!Array.isArray(j?.about)) throw new Error("the model's answer had no about list");
  const known = new Set(uploads.map((u) => u.id));
  return [...new Set(j.about.map(String))].filter((id) => known.has(id));
}

async function modelAbout(caseLabel, uploads) {
  const { chat, loadConfig } = await import("./llm.mjs");
  const cfg = await loadConfig();
  const { system, user } = aboutPrompt(caseLabel, uploads);
  const r = await chat(system, user, { ...cfg, jsonMode: true, role: "checker" });
  return parseAbout(r.text, uploads);
}

const PICK_SYSTEM = `You choose short sections of an agency's own released video for a true-crime short. You get the case, the video's title and its captions with times in seconds. Return ONLY a JSON object: {"picks":[{"in":seconds,"out":seconds,"kind":"bodycam|dashcam|interview|recording|court|press","why":"one plain sentence","distress":boolean,"child":boolean,"uncharged":boolean}]}. Each section is 4 to 40 seconds, starts and ends on a pause between sentences, and is something the agency said or showed about the case named in CASE. Set distress true when a victim or a victim's family is in distress (a 911 call, a scene of grief), child true when a child is heard or seen, uncharged true when the section names or accuses someone who was never charged. Never invent a time that is not in the captions. Return {"picks":[]} when the video is about anything else, or when nothing qualifies.`;

export function pickPrompt(title, cues, caseLabel) {
  const lines = cues.map((c) => `[${Math.round(c.t)}] ${c.text}`).join("\n").slice(0, 60000);
  return { system: PICK_SYSTEM, user: `CASE: ${caseLabel}\n\nTITLE: ${title}\n\nCAPTIONS:\n${lines}` };
}

async function modelPicks(title, cues, caseLabel) {
  const { chat, loadConfig } = await import("./llm.mjs");
  const cfg = await loadConfig();
  const { system, user } = pickPrompt(title, cues, caseLabel);
  const r = await chat(system, user, { ...cfg, jsonMode: true, role: "checker" });
  return parsePicks(r.text);
}

const realDeps = () => ({
  readEpisode: (id) => {
    const dir = join(DRAFTS, id);
    if (!existsSync(join(dir, "research.md"))) throw new Error(`no research.md for ${id}`);
    const ep = existsSync(join(dir, "episode.json")) ? JSON.parse(readFileSync(join(dir, "episode.json"), "utf8")) : {};
    return { research: readFileSync(join(dir, "research.md"), "utf8"), title: ep.title || "", caseTitle: ep.caseTitle || "", caseSlug: ep.caseSlug || "", slug: ep.slug || "" };
  },
  listUploads, addSource, cutClip, readCues, picks: modelPicks, aboutCase: modelAbout,
});

/* ----------------------------------------------------------------------- the hunt */
// plan: list and report only. Returns { episode, caseSlug, terms, channels: [{ url, office, terms, uploads, error? }], added, cut, dropped }.
export async function huntEpisode(episodeId, { plan = false, say = console.log, deps = realDeps(), table = OFFICIAL_CHANNELS } = {}) {
  const ep = deps.readEpisode(episodeId);
  const caseSlug = canonicalSlug(ep.caseSlug || ep.slug);
  const sources = [ep.title, ep.caseTitle, ep.caseSlug];
  const result = { episode: episodeId, caseSlug, terms: caseTerms(sources), channels: [], added: [], cut: [], dropped: [], notAbout: [] };
  const caseLabel = caseLabelOf(ep);
  const channels = channelsFor(ep.research, table);
  say(`${episodeId}: case ${caseSlug}; ${channels.length} accepted channel${channels.length === 1 ? "" : "s"} for the agencies its research names.`);
  for (const ch of channels) {
    if (!officialChannel(ch.url, table).ok) continue; // never touch a channel nobody recorded
    const terms = caseTerms(sources, ch.office);
    const entry = { url: ch.url, office: ch.office, terms, uploads: [] };
    result.channels.push(entry);
    let uploads;
    try { uploads = deps.listUploads(ch.url); } catch (e) { entry.error = e.message; say(`  ${ch.office}: ${e.message}`); continue; }
    const matched = uploads.filter((u) => titleNamesCase(u.title, terms) && !isNewsTitle(u.title));
    // A title that merely contains a case word is not enough: the model confirms before anything is added. Fail closed.
    let confirmed = [];
    if (matched.length) {
      try { confirmed = new Set(await deps.aboutCase(caseLabel, matched.map((u) => ({ id: u.id, title: u.title })))); }
      catch (e) { entry.error = e.message; say(`  ${ch.office}: could not confirm the uploads are about the case, nothing added (${e.message})`); continue; }
    }
    entry.uploads = matched.filter((u) => confirmed.has?.(u.id));
    say(`  ${ch.office} (${ch.url}): ${uploads.length} uploads, ${matched.length} name the case (${terms.join(", ")}), ${entry.uploads.length} about it`);
    for (const u of matched) if (!confirmed.has?.(u.id)) { say(`    ${u.id}  not about the case: ${u.title}`); result.notAbout.push({ id: u.id, title: u.title, channel: ch.url }); }
    for (const u of entry.uploads) say(`    ${u.id}  ${u.title}${u.seconds ? `  (${Math.round(u.seconds / 60)} min)` : ""}`);
    if (plan) continue;
    for (const u of entry.uploads) {
      try {
        const added = await deps.addSource({ url: u.url, case: caseSlug, rights: ch.rights, note: `${ch.office}, found by the footage hunt for ${episodeId}` });
        result.added.push(added.id);
        const picks = await deps.picks(u.title, deps.readCues(caseSlug, added.id), caseLabel);
        for (const p of picks) {
          if (!keepPick(p)) { result.dropped.push({ id: added.id, pick: p }); continue; }
          const q = clampPick(p);
          const c = await deps.cutClip({ id: added.id, case: caseSlug, in: q.in, out: q.out, label: `${ch.office}, ${u.title}`.slice(0, 120), kind: p.kind, faces: "blur", distress: p.distress, child: p.child, uncharged: p.uncharged });
          result.cut.push(c.id);
        }
      } catch (e) { say(`    ${u.id}: ${e.message}`); }
    }
  }
  if (plan) say("Plan only: nothing was added, downloaded or cut.");
  else say(`${result.added.length} added, ${result.cut.length} cut, ${result.dropped.length} picks dropped.`);
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) { console.error("usage: node automation/footage-hunt.mjs <episode-id> [--plan]"); process.exit(2); }
  if (!YTDLP) { console.error("yt-dlp not found."); process.exit(2); }
  try { await huntEpisode(id, { plan: args.includes("--plan") }); }
  catch (e) { console.error(`footage hunt: ${e.message}`); process.exit(2); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
