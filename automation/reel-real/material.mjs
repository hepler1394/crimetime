// Finds an episode's own real material: footage, audio and documents released by police,
// prosecutors, courts or another government office, starting from the URLs in its research.md.
// Each page is fetched, checked for a republication restriction, and its links to media and
// PDFs (on an official host, or on a file host that page links to) are downloaded with a
// SHA-256. A page that has gone offline is read from the Wayback Machine, and the files are
// still taken from their original address where it answers.
//
// Nothing here decides what goes in the reel; select.mjs does, from what this returns.
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { existsSync, createReadStream, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join, dirname, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { officialSource, republicationRestriction, kindOf } from "./allowlist.mjs";
import { officialChannel } from "./channels.mjs";
import { recordingRights } from "./recording-rights.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CAP = { document: 60e6, video: 250e6, audio: 60e6, archive: 300e6 };
const MAX_FILES = 16;

export const urlsIn = (text) => [...new Set((String(text).match(/https?:\/\/[^\s<>()"'\]]+/g) || []).map((u) => u.replace(/[.,;:!?*_]+$/, "")))];

// Where a court lists every filing of a case, found from the address of one filing.
const CASE_INDEX = [[/^https:\/\/coi\.isc\.idaho\.gov\/docs\/(CR\d{2}-\d{2}-\d+)\//,(m) => `https://coi.isc.idaho.gov/docs/Cases/${m[1]}.html`]];

const sha256 = (f) => new Promise((res, rej) => { const h = createHash("sha256"); createReadStream(f).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fetch, waiting and asking again after a 429: the Wayback Machine rate-limits a run of
// snapshots (Doomsday Mom's affidavit and indictment, 2026-12-11). A site that refuses an
// automated client (fbi.gov answers 403) is not worked around; its archived copy is used instead.
// Once the Archive has refused this client (a 429 that outlasts the waits; on 2026-12-11 it flagged
// the reel builder as bot traffic), nothing more is asked of it in this run: every later lookup is
// reported as the Archive not answering, and the hold says to run it again later.
let archiveRefused = false;
const isArchive = (u) => /^https?:\/\/([a-z0-9-]+\.)?archive\.org\//i.test(u);

async function fetchHard(url, { timeout = 30000, ...opts } = {}) {
  if (archiveRefused && isArchive(url)) return new Response(null, { status: 429 });
  let r;
  // The Archive can hold a throttled client off for a minute or more after a run of builds.
  for (const wait of [0, 8000, 25000, 70000]) {
    if (wait) await sleep(wait);
    r = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeout) }); // a fresh timeout for each try
    if (r.status !== 429) break;
    try { await r.body?.cancel(); } catch { /* ignore */ }
  }
  if (r.status === 429 && isArchive(url)) archiveRefused = true;
  return r;
}

async function get(url, { timeout = 30000, max = 5e6 } = {}) {
  const r = await fetchHard(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*" }, redirect: "follow", timeout: timeout });
  const ct = r.headers.get("content-type") || "";
  const len = Number(r.headers.get("content-length") || 0);
  if (!r.ok) return { ok: false, status: r.status, ct, url: r.url };
  if (len > max || !/text|html|xml|json/.test(ct)) { try { await r.body?.cancel(); } catch { /* ignore */ } return { ok: true, status: r.status, ct, url: r.url, binary: true, len }; }
  return { ok: true, status: r.status, ct, url: r.url, text: await r.text() };
}

// The archived copy of an official page gone offline: a snapshot named in material-add.json
// ("archived"), else the availability API, else the CDX index (the availability API often answers
// empty for pages it holds; Delphi's court page, 2026-12-09). Returns { missing, offline } when there is
// no copy, so a hold can say the Archive was down rather than claim it holds nothing.
async function wayback(url, hint = null) {
  let answered = false;
  const fetchSnap = async (snapUrl, timestamp) => {
    const raw = snapUrl.replace(/\/web\/(\d+)(id_|if_|im_)?\//, "/web/$1id_/");
    const g = await get(raw);
    // A snapshot of a file (the FBI Vault's at_download/file, 2026-12-11) comes back as the file.
    return g.ok && (g.text || g.binary) ? { ...g, snapshot: snapUrl, timestamp } : null;
  };
  try {
    if (hint && /^https:\/\/web\.archive\.org\/web\/\d+/.test(hint)) { const r = await fetchSnap(hint, /\/web\/(\d+)/.exec(hint)[1]); if (r) return r; }
    const j = await (await fetchHard(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { timeout: 60000 })).json();
    answered = true;
    const snap = j?.archived_snapshots?.closest;
    if (snap?.available) { const r = await fetchSnap(snap.url, snap.timestamp); if (r) return r; }
  } catch { /* try the index */ }
  try {
    const rows = await (await fetchHard(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&filter=statuscode:200&fl=timestamp,original&limit=-3`, { timeout: 30000 })).json();
    answered = true;
    for (const [ts, orig] of rows.slice(1).reverse()) { const r = await fetchSnap(`https://web.archive.org/web/${ts}/${orig}`, ts); if (r) return r; }
  } catch { /* none */ }
  return { missing: true, offline: !answered || archiveRefused };
}

const unwayback = (u) => u.replace(/^https?:\/\/web\.archive\.org\/web\/\d+(id_|if_|im_)?\//, "");
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#0?38;/g, "&").replace(/&quot;/g, '"').replace(/&#x2F;/gi, "/").replace(/&#0?39;|&#x27;|&apos;/gi, "'").replace(/&nbsp;|&#160;/g, " ");
const title = (html) => decode(((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || "").replace(/\s+/g, " ").trim()).slice(0, 160);

// Links on a page with the text around them, so a file can be named by what the page calls it.
export function linksIn(html, base) {
  const out = [];
  const re = /<(a|source|video|audio|iframe|embed)\b[^>]*?\b(href|src|data-src)\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,300}?)(<\/a>|$)?/gi;
  for (let m; (m = re.exec(html));) {
    let u = decode(m[3]).trim();
    if (/^(#|mailto:|tel:|javascript:)/i.test(u)) continue;
    try { u = unwayback(new URL(u, base).href); } catch { continue; }
    const text = decode(String(m[4] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 160);
    out.push({ url: u, text });
  }
  for (const m of html.matchAll(/<meta[^>]+property=["']og:(video|audio)(:url)?["'][^>]+content=["']([^"']+)["']/gi)) out.push({ url: unwayback(new URL(decode(m[3]), base).href), text: "" });
  // Court sites often list their filings as JSON inside the page ({"title": ..., "link": ".pdf"}).
  for (const m of html.matchAll(/["'](https?:\/\/[^"'\s<>]+?\.(?:pdf|mp4|mov|m4v|webm|wav|mp3|m4a|zip))["']/gi)) {
    let u; try { u = unwayback(new URL(decode(m[1]), base).href); } catch { continue; }
    const before = html.slice(Math.max(0, m.index - 400), m.index);
    const t = [...before.matchAll(/"(?:title|name|label)"\s*:\s*"([^"]{2,200})"/g)].pop();
    out.push({ url: u, text: t ? decode(t[1]) : "" });
  }
  const seen = new Set();
  return out.filter((l) => !seen.has(l.url) && seen.add(l.url));
}

// Which filings are worth downloading first: the charging papers and the sworn account of the
// investigation, not the motions and notices around them.
export function filingRank(url, text = "") {
  const s = `${decodeURIComponent(String(url).split("/").pop() || "")} ${text}`.replace(/[+_-]+/g, " ");
  let r = 0;
  if (/probable\s*cause|statement\s+of|affidavit\s+(for|of|in support of)\s+(arrest|probable)|\bPCA\b/i.test(s)) r += 10;
  if (/indictment|criminal\s+complaint|charging|\binformation\b/i.test(s)) r += 8;
  if (/verdict|judgment|sentenc|plea\s+agreement|opinion/i.test(s)) r += 6;
  if (/warrant/i.test(s)) r += 5;
  if (/transcript/i.test(s)) r += 2;
  if (/motion|reply|objection|response|memorandum|notice|stip|minutes|order|request|exhibit\s+list|subpoena|brief/i.test(s)) r -= 6;
  return r;
}

// A Google Drive viewer link becomes its download address.
const directUrl = (u) => {
  const m = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=download&)?id=)([\w-]{20,})/.exec(u);
  return m ? `https://drive.usercontent.google.com/download?id=${m[1]}&export=download&confirm=t` : u;
};

// An official release page printed to PDF as it stands, so its words have a text layer to find and
// highlight. The Wayback Machine's own banner is left out by printing the raw (id_) snapshot.
async function printRelease(url, file, archived = null, html = null) {
  const { PW } = await import("./places.mjs");
  const { chromium } = await import(pathToFileURL(PW).href);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ userAgent: UA, viewport: { width: 1100, height: 1400 } });
    // The page as fetched when the site refuses a headless browser (fbi.gov answers 403), with a
    // <base> so its own styles and images still load.
    let r = null;
    try { r = await page.goto(url, { waitUntil: "load", timeout: 90000 }); } catch (e) { if (!html) throw e; }
    if (!r || !r.ok()) {
      if (!html) throw new Error(`the release page answered ${r ? r.status() : "nothing"}`);
      await page.setContent(/<base\s/i.test(html) ? html : html.replace(/<head([^>]*)>/i, `<head$1><base href="${url}">`), { waitUntil: "load", timeout: 90000 });
    }
    await page.waitForTimeout(1500);
    await page.emulateMedia({ media: "print" });
    await page.pdf({ path: file, format: "Letter", printBackground: false, margin: { top: "0.6in", bottom: "0.6in", left: "0.6in", right: "0.6in" } });
  } finally { await browser.close(); }
  return { bytes: (await stat(file)).size, ct: "application/pdf", archived };
}

// A document is a PDF: a site's bot check answers 200 with an HTML page, and that page was saved as
// "dnarelease.pdf" for BTK (2026-12-15), so the reel was held for a document that was never there.
const looksPdf = (buf) => buf.subarray(0, 1024).includes("%PDF");
const isPdfFile = (f) => { try { return looksPdf(readFileSync(f)); } catch { return false; } };
async function download(url, file, cap, { pdf = false, expectedUrl = null } = {}) {
  const r = await fetchHard(url, { headers: { "User-Agent": UA }, redirect: "follow", timeout: 300000 });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (expectedUrl && r.url !== expectedUrl) { try { await r.body?.cancel(); } catch { /* ignore */ } throw new Error("recording redirected to a different asset URL; review it separately"); }
  const len = Number(r.headers.get("content-length") || 0);
  if (len && len > cap) { try { await r.body?.cancel(); } catch { /* ignore */ } throw new Error(`too large (${(len / 1e6).toFixed(0)} MB)`); }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > cap) throw new Error(`too large (${(buf.length / 1e6).toFixed(0)} MB)`);
  if (pdf && !looksPdf(buf)) throw new Error(`not a PDF (${(r.headers.get("content-type") || "no type").split(";")[0]}; a bot check or an error page)`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, buf);
  return { bytes: buf.length, ct: r.headers.get("content-type") || "", finalUrl: r.url };
}

const probe = (f) => {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", f], { encoding: "utf8", windowsHide: true });
  try { const j = JSON.parse(r.stdout); return { seconds: parseFloat(j.format?.duration) || 0, video: (j.streams || []).find((s) => s.codec_type === "video") || null, audio: !!(j.streams || []).find((s) => s.codec_type === "audio") }; } catch { return { seconds: 0 }; }
};

const slug = (s) => String(s).toLowerCase().replace(/\.[a-z0-9]{2,4}$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "file";

// Documents inside a ZIP (an unsealed-records bundle): only the court filings worth reading on
// screen, by their file names.
const FILING = /affidavit|probable.?cause|indictment|complaint|charging|information|warrant|order|opinion|verdict|judgment|motion|transcript|plea/i;
function unzipFilings(zip, outDir) {
  const py = `import sys,zipfile,os,re,json
z=zipfile.ZipFile(sys.argv[1]);out=[]
for n in z.namelist():
  if n.lower().endswith('.pdf') and re.search(sys.argv[3],n,re.I):
    d=os.path.join(sys.argv[2],re.sub(r'[^A-Za-z0-9.]+','-',os.path.basename(n))[-120:])
    open(d,'wb').write(z.read(n));out.append([n,d])
print(json.dumps(out))`;
  const r = spawnSync("python", ["-I", "-c", py, zip, outDir, FILING.source], { encoding: "utf8", windowsHide: true, maxBuffer: 16e6 });
  if (r.status !== 0) throw new Error((r.stderr || "").slice(-300));
  return JSON.parse(r.stdout.trim().split("\n").pop());
}

// What a document is, from its first page: "Affidavit of Probable Cause", "Criminal Complaint".
const DOC_TITLES = [/probable\s+cause\s+affidavit/i, /affidavit\s+(of|in support of)\s+probable\s+cause/i, /affidavit\s+in\s+support\s+of[^\n]{0,60}warrant/i, /criminal\s+complaint/i, /indictment/i, /criminal\s+information/i, /search\s+warrant/i, /arrest\s+warrant/i, /memorandum\s+(decision|opinion)(\s+and\s+order)?/i, /opinion/i, /order/i, /judgment/i, /verdict/i, /transcript/i];
// A file name made readable for an on-screen credit: "12-19-22 Moscow Homicide Update 23ba7f.pdf"
// becomes "Moscow Homicide Update, December 19, 2022" (no upload hash, no bare number run).
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function tidyTitle(name) {
  let t = String(name).replace(/\.pdf$/i, "").replace(/[-_+]+/g, " ").replace(/\s+/g, " ").trim();
  let date = "";
  const d = /^(\d{1,2}) (\d{1,2}) (\d{2}|\d{4})\b\s*/.exec(t) || /^(\d{2})(\d{2})(\d{2})\b\s*/.exec(t);
  if (d && +d[1] >= 1 && +d[1] <= 12 && +d[2] >= 1 && +d[2] <= 31) { date = `${MONTHS[+d[1] - 1]} ${+d[2]}, ${d[3].length === 2 ? "20" + d[3] : d[3]}`; t = t.slice(d[0].length); }
  t = t.split(" ").filter((w) => !(/^[0-9a-f]{5,}$/i.test(w) && /\d/.test(w) && /[a-f]/i.test(w)) && !/^\d{6,}$/.test(w)).join(" ").trim();
  t = t.replace(/(^|[\s(/"])([a-z])/g, (m, p, c) => p + c.toUpperCase()); // not after an apostrophe ("Woman'S")
  return [t || "Court record", date].filter(Boolean).join(", ");
}

export function documentTitle(firstPageText, fallback) {
  const t = String(firstPageText || "").replace(/\s+/g, " ");
  for (const re of DOC_TITLES) { const m = re.exec(t); if (m) return m[0].replace(/\s+/g, " ").toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Of|In|And|To|For)\b/g, (w) => w.toLowerCase()); }
  return fallback;
}

// A link text or page title that names nothing ("Download", "PDF", "Click here").
const GENERIC = new Set(["download", "view", "open", "file", "pdf", "document", "here", "link", "click here", "read more", "full text", "attachment", "inline"]);
export function genericTitle(text) {
  const t = String(text ?? "").trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/\s+/g, " ").toLowerCase();
  return !t || GENERIC.has(t);
}

// Two URLs that serve the same bytes are one document. Entries of the same kind and sha256 collapse into the
// first; it takes a duplicate's link text or page title when its own is generic. No sha256, never merged.
export function mergeSameFiles(files) {
  const kept = [], by = new Map(), dropped = [];
  for (const f of files) {
    const k = f.sha256 ? `${f.kind}|${f.sha256}` : null;
    const first = k ? by.get(k) : null;
    if (!first) { const e = { ...f }; kept.push(e); if (k) by.set(k, e); continue; }
    for (const field of ["linkText", "pageTitle"]) if (genericTitle(first[field]) && !genericTitle(f[field])) first[field] = f[field];
    dropped.push({ what: f.url, why: `the same file as ${first.url}` });
  }
  return { files: kept, dropped };
}

// A clip of the footage library as the formats see it. It is footage to the weekly reel; clipKind and the
// three flags are what the clip records about itself (footage.mjs), so a format can refuse a clip on them.
// The flags are passed as recorded, never made false: a clip cut before kinds were recorded has no clipKind
// and no flags, so it is not taken for a recording and has not been checked. The office credited is the one
// channels.mjs records for the channel (read from the office's own page), else the channel's own name.
const officeOfChannel = (src) => { const o = src.channelUrl ? officialChannel(src.channelUrl) : null; return o?.ok ? o.office : src.channel; };
export const libraryFootage = (src, c) => ({ id: `lib-${c.id}`, kind: "video", url: src.url, via: src.channelUrl || null, office: officeOfChannel(src), linkText: c.label, file: c.abs, external: true, seconds: c.seconds, library: true, hasAudio: true,
  rights: src.rights, clipKind: c.kind || null, distress: c.distress, child: c.child, uncharged: c.uncharged,
  // The clip's mp4 is the picture only; its sound is the .wav beside it. sourceId groups the clips of one upload.
  audioFile: c.audioAbs || null, sourceId: src.id || null });

/**
 * discover({ draftDir, research, extra, library, say }) -> material
 *   extra: [{url, via?, note?}] added by hand in reel-real/material-add.json, held to the same rules
 *   library: footage-library sources for the case (automation/studio/footage/<case>/sources.json)
 */
export async function discover({ draftDir, research, extra = [], library = null, say = console.log }) {
  const REEL = join(draftDir, "reel-real");
  const SRC = join(REEL, "src");
  await mkdir(SRC, { recursive: true });
  const cacheFile = join(REEL, "material-cache.json");
  const cache = existsSync(cacheFile) ? JSON.parse(await readFile(cacheFile, "utf8")) : {};
  const refused = [], notUsed = [], pages = [], cands = [];
  const seeds = [...urlsIn(research).map((url) => ({ url })), ...extra];
  // A court's index page for a case whose filings the research cites one by one.
  for (const s of [...seeds]) for (const [re, page] of CASE_INDEX) { const m = re.exec(s.url); if (m && !seeds.some((x) => x.url === page(m))) seeds.push({ url: page(m) }); }
  const refusedHosts = new Map();
  const releasePages = new Map();
  const restrictedRecordings = new Set();
  const readRelease = async (url) => {
    if (!releasePages.has(url)) releasePages.set(url, await get(url));
    return releasePages.get(url);
  };
  const reviewedRecording = async (c) => {
    const seed = extra.find((s) => s.url === c.url);
    const result = await recordingRights(c, { seed, readPage: readRelease, mediaLinks: linksIn });
    if (result.decision === "refuse") { restrictedRecordings.add(c.url); refused.push({ url: c.url, host: officialSource(c.url, c.via).host, why: result.why }); }
    else if (result.decision !== "clear") notUsed.push({ what: c.url, why: result.why });
    return result.decision === "clear" ? { ...c, rightsEvidence: result.evidence, via: result.evidence.pageUrl, page: result.evidence.pageUrl } : null;
  };
  // Check before queueing any known recording, even a direct seed or binary/archived result.
  // This also prevents a second discovery path or a cached file from bypassing review.
  const queueCandidate = async (c) => {
    if (c.kind === "video" || c.kind === "audio") {
      const reviewed = await reviewedRecording(c);
      if (reviewed) cands.push(reviewed);
    } else cands.push(c);
  };

  for (const s of seeds) {
    const off = officialSource(s.url, s.via);
    if (!off.ok) { if (!refusedHosts.has(off.host)) refusedHosts.set(off.host, { url: s.url, host: off.host, why: off.reason }); continue; }
    const k = kindOf(s.url);
    if (k || /\.zip($|\?)/i.test(s.url)) { await queueCandidate({ url: s.url, kind: k || "archive", via: s.via || null, page: s.via || null, linkText: s.note || "", office: off.office, archivedHint: s.archived || null }); continue; }
    let pg;
    try { pg = await readRelease(s.url); } catch (e) { pg = { ok: false, status: e.name === "TimeoutError" ? "timeout" : e.message }; }
    if (pg.ok && pg.binary) {
      const k2 = kindOf(s.url, pg.ct);
      if (k2) await queueCandidate({ url: s.url, kind: k2, via: null, page: null, linkText: s.note || "", office: off.office });
      continue;
    }
    let archived = null;
    let archiveDown = false;
    if (!pg.ok || !pg.text) { const w = await wayback(s.url, s.archived); if (w && !w.missing) { archived = w; pg = w; } else archiveDown = !!w?.offline; }
    // The live address refuses or is gone and the archive holds the file itself, not a page.
    if (archived?.binary) {
      const k2 = kindOf(s.url, archived.ct);
      if (k2) { await queueCandidate({ url: s.url, kind: k2, via: s.via || null, page: s.via || null, linkText: s.note || "", office: off.office, archivedHint: archived.snapshot }); continue; }
      notUsed.push({ what: s.url, why: `the archived copy is not a document or media file (${archived.ct})` }); continue;
    }
    if (!pg.ok || !pg.text) { notUsed.push({ what: s.url, why: `page did not load (${pg.status}) and ${archiveDown ? "the Internet Archive did not answer; run it again later" : "has no archived copy"}` }); continue; }
    const restriction = republicationRestriction(pg.text);
    const pageRec = { url: s.url, title: title(pg.text), office: off.office, archived: archived ? archived.snapshot : null, restriction };
    pages.push(pageRec);
    if (restriction) {
      refused.push({ url: s.url, host: off.host, why: `the page restricts reuse: "${restriction}"` });
      for (const l of linksIn(pg.text, archived ? s.url : pg.url || s.url)) {
        if (["video", "audio"].includes(kindOf(l.url))) restrictedRecordings.add(l.url);
      }
      continue;
    }
    // An agency's own release page, named in material-add.json with "asDocument": printed as it
    // stands (the archived copy when the live page is gone) and used like any filing. Only pages
    // chosen by hand: a research page is an index, not the record.
    if (s.asDocument) cands.push({ url: s.url, kind: "release", via: null, page: s.url, pageTitle: pageRec.title, linkText: s.note || pageRec.title, office: off.office, html: archived ? null : pg.text, printUrl: archived ? archived.snapshot.replace(/\/web\/(\d+)(id_|if_|im_)?\//, "/web/$1id_/") : s.url, archived: archived ? archived.snapshot : null });
    for (const l of linksIn(pg.text, archived ? s.url : pg.url || s.url)) {
      const kind = kindOf(l.url) || (/\.zip($|\?)/i.test(l.url) ? "archive" : null) || (/drive\.google\.com\/file\/d\//.test(l.url) && /pdf|affidavit|complaint|video|audio|zip|records/i.test(l.text) ? "drive" : null);
      if (!kind) continue;
      const lo = officialSource(l.url, s.url);
      if (!lo.ok) { if (!refusedHosts.has(lo.host)) refusedHosts.set(lo.host, { url: l.url, host: lo.host, why: lo.reason }); continue; }
      await queueCandidate({ url: l.url, kind, via: s.url, page: s.url, pageTitle: pageRec.title, linkText: l.text, office: lo.office });
    }
    await sleep(400);
  }
  for (const r of refusedHosts.values()) refused.push(r);

  // Download, newest first in the page's order, documents and media both, within the caps.
  const seen = new Set();
  const files = [];
  // Media first; then documents by how much they are the record of the case, at most six.
  const docs = cands.filter((c) => c.kind === "document" || c.kind === "drive" || c.kind === "archive" || c.kind === "release").map((c) => ({ ...c, rank: c.kind === "archive" ? 7 : c.kind === "release" ? 6 : filingRank(c.url, c.linkText) }));
  const docOrder = docs.sort((a, b) => b.rank - a.rank).filter((c, i) => (docs.length > 8 ? c.rank > 0 : true) && i < 6);
  for (const c of docs.filter((x) => !docOrder.includes(x)).slice(0, 5)) notUsed.push({ what: c.url, why: `one of ${docs.length} filings; ranked below the charging papers and sworn statements` });
  const order = [...cands.filter((c) => c.kind === "video" || c.kind === "audio"), ...docOrder];
  for (const c of order) {
    if (restrictedRecordings.has(c.url) && (c.kind === "video" || c.kind === "audio")) {
      notUsed.push({ what: c.url, why: "another discovered source page restricts this exact recording" }); continue;
    }
    if (seen.has(c.url) || files.length >= MAX_FILES) continue;
    seen.add(c.url);
    const dl = directUrl(c.url);
    const name = slug(decodeURIComponent(new URL(c.url).pathname.split("/").pop() || c.linkText || "file"));
    let entry = cache[c.url];
    try {
      if ((c.kind === "video" || c.kind === "audio") && entry && (JSON.stringify(entry.rightsEvidence) !== JSON.stringify(c.rightsEvidence) || entry.finalUrl !== dl)) {
        notUsed.push({ what: c.url, why: "cached recording has no matching reviewed reuse evidence; inspect or refresh it explicitly" }); continue;
      }
      if (!entry || !existsSync(join(SRC, entry.file)) || (c.kind === "document" && !isPdfFile(join(SRC, entry.file)))) {
        const ext = c.kind === "document" || c.kind === "release" ? ".pdf" : (extname(new URL(c.url).pathname).toLowerCase() || (c.kind === "archive" ? ".zip" : c.kind === "drive" ? ".bin" : ""));
        const file = `${name}-${createHash("sha1").update(c.url).digest("hex").slice(0, 6)}${ext}`;
        let got;
        if (c.kind === "release") got = await printRelease(c.printUrl, join(SRC, file), c.archived, c.html);
        else try { got = await download(dl, join(SRC, file), CAP[c.kind === "drive" ? "archive" : c.kind] || 60e6, { pdf: c.kind === "document", expectedUrl: c.rightsEvidence ? dl : null }); }
        catch (e) {
          // Do not silently switch a cleared recording to archived bytes. Review that asset separately.
          if (c.kind === "video" || c.kind === "audio") throw e;
          // The address is gone; the Wayback Machine may hold the file itself.
          // A snapshot named in material-add.json first: the lookup only reads HTML.
          const snap = (c.archivedHint && /^https?:\/\/web\.archive\.org\/web\/\d+/.test(c.archivedHint) ? c.archivedHint : null) || (await wayback(c.url).catch(() => null))?.snapshot;
          if (!snap) throw e;
          got = await download(snap.replace(/\/web\/(\d+)(id_|if_|im_)?\//, "/web/$1id_/"), join(SRC, file), CAP[c.kind] || 60e6, { pdf: c.kind === "document" });
          got.archived = snap;
        }
        entry = { file, bytes: got.bytes, ct: got.ct, archived: got.archived || null, fetched: new Date().toISOString(), sha256: await sha256(join(SRC, file)) };
        if (c.rightsEvidence) {
          if (got.finalUrl !== dl) { notUsed.push({ what: c.url, why: "recording redirected to a different asset URL; review it separately" }); continue; }
          entry.rightsEvidence = c.rightsEvidence;
          entry.finalUrl = got.finalUrl;
        }
        cache[c.url] = entry;
        await writeFile(cacheFile, JSON.stringify(cache, null, 1));
      }
    } catch (e) { notUsed.push({ what: c.url, why: `download failed: ${e.message}${archiveRefused ? "; the Internet Archive is refusing this client for now, so its copy could not be read; run it again later" : ""}` }); continue; }
    let kind = c.kind === "release" ? "document" : c.kind;
    if (kind === "drive") kind = /pdf/.test(entry.ct) ? "document" : /zip/.test(entry.ct) ? "archive" : /video/.test(entry.ct) ? "video" : /audio/.test(entry.ct) ? "audio" : null;
    // A file host may disclose its media type only after retrieval. It is never eligible as
    // recording footage merely because the document path accepted it.
    if (kind === "video" || kind === "audio") {
      if (!c.rightsEvidence) { notUsed.push({ what: c.url, why: "recording discovered in a generic file-host response; review exact media and reuse basis before selecting" }); continue; }
    }
    if (!kind) { notUsed.push({ what: c.url, why: `not a document or media file (${entry.ct})` }); continue; }
    if (kind === "archive") {
      try {
        const inner = unzipFilings(join(SRC, entry.file), SRC);
        for (const [n, d] of inner) files.push({ ...c, kind: "document", file: d.split(/[\\/]/).pop(), inArchive: n, archiveSha256: entry.sha256, sha256: await sha256(d), bytes: (await stat(d)).size, archived: entry.archived });
        if (!inner.length) notUsed.push({ what: c.url, why: "an archive with no court filings in it by name" });
      } catch (e) { notUsed.push({ what: c.url, why: `could not open the archive: ${e.message}` }); }
      continue;
    }
    files.push({ ...c, kind, file: entry.file, sha256: entry.sha256, bytes: entry.bytes, archived: entry.archived });
  }

  { const m = mergeSameFiles(files); files.splice(0, files.length, ...m.files); notUsed.push(...m.dropped); }

  // Documents: words with their boxes on the page. A scan without a text layer cannot be
  // highlighted, so it is not used.
  const documents = [], footage = [];
  for (const f of files.filter((x) => x.kind === "document")) {
    const out = join(REEL, "work", "docs", f.sha256.slice(0, 12));
    if (!existsSync(join(out, "words.json"))) {
      const r = spawnSync("python", ["-I", join(here, "docs.py"), "extract", join(SRC, f.file), out, "60"], { encoding: "utf8", windowsHide: true, maxBuffer: 64e6 });
      if (r.status !== 0) { notUsed.push({ what: f.url, why: `could not read the PDF: ${(r.stderr || "").slice(-200)}` }); continue; }
    }
    const w = JSON.parse(await readFile(join(out, "words.json"), "utf8"));
    if (!w.text) { notUsed.push({ what: f.url, why: "a scan with no text layer, so the narrated words cannot be found on it" }); continue; }
    const first = (w.words["1"]?.words || []).map((x) => x[4]).join(" ");
    const fileName = tidyTitle(String(f.file || "").replace(/[-_ ][0-9a-f]{6}(?=\.[^.]*$|$)/i, "").replace(/\.[a-z0-9]{2,4}$/i, ""));
    const fallback = tidyTitle(f.linkText || f.file);
    let title = f.printUrl ? tidyTitle(f.pageTitle || f.linkText || fallback) : documentTitle(first, fallback);
    if (genericTitle(title)) title = [f.pageTitle, f.linkText, fileName].filter((t) => t && !genericTitle(t)).map(tidyTitle).find((t) => !genericTitle(t));
    documents.push({ ...f, id: `doc${documents.length + 1}`, dir: out, pages: w.pages, title: title || "Document" });
  }
  for (const f of files.filter((x) => x.kind === "video" || x.kind === "audio")) {
    const p = probe(join(SRC, f.file));
    if (f.kind === "video" && !p.video) f.kind = p.audio ? "audio" : f.kind;
    if (!(p.seconds >= 0.8)) { notUsed.push({ what: f.url, why: "could not be played" }); continue; }
    footage.push({ ...f, id: `${f.kind}${footage.length + 1}`, seconds: +p.seconds.toFixed(2), width: p.video?.width || null, height: p.video?.height || null, hasAudio: !!p.audio });
  }
  // The footage library: clips a person already cut and labelled from an agency or court source.
  for (const src of library?.sources || []) {
    if (!["agency", "court"].includes(src.rights)) { if (src.rights) notUsed.push({ what: src.url, why: `footage library tier "${src.rights}"; only agency and court footage goes in this reel` }); continue; }
    for (const c of src.clips || []) {
      if (!c.file || !existsSync(c.abs)) continue;
      footage.push({ ...libraryFootage(src, c), sha256: await sha256(c.abs) });
    }
  }
  return { documents, footage, pages, refused, notUsed };
}
