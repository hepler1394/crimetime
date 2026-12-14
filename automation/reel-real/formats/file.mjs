// Format 5, The file, opened: an older case's released file (the FBI Vault, the National Archives),
// shown whole page after page with a turn between pages, while the script's own sentences that the
// file bears out are heard. The hook is heard over the cover sheet; each sentence the file carries
// is heard as its page comes up, with the words it matches highlighted; the pages between are the
// ones with the most to look at (redaction bars, stamps, handwriting), in file order, two to three
// seconds each. The status closes it.
//
// Nothing is rewritten and nothing is added: every voiced line is a sentence of the script, and
// every page is a page of the released file. A file counts only when the episode's own research
// names it (R43), so the clip shows the file the script was written from.
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { pronounSubject } from "../select.mjs";
import { makeItems, lengthOf } from "../items.mjs";
import { standaloneStatus } from "../status.mjs";
import { usable, opensCold, chainOf, seriesHook, HOOK_LINES, byOf } from "../lines.mjs";
import { dropOrphans } from "./series.mjs";

export const NAME = "file";
const SECONDS = [30, 52];
const HERE = dirname(fileURLToPath(import.meta.url));
// The hosts whose files this format shows, and the least a file must run to be worth turning through.
export const ARCHIVE_HOSTS = ["vault.fbi.gov", "archives.gov", "catalog.archives.gov"];
export const MIN_PAGES = 5;
// At least this many of the script's lines must be borne out by the file's pages.
const MIN_LINES = 2;
// A page is held on screen about this long; a shot is never less than 2 s unless the line under it is.
const PAGE_SECS = 2.6;
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };

/** The episode's documents that come from an archive host and run five pages or more. A pure host and page filter. */
export const archiveFiles = (material) => (material?.documents || []).filter((d) => {
  const h = hostOf(d.url);
  return (d.pages || 0) >= MIN_PAGES && ARCHIVE_HOSTS.some((a) => h === a || h.endsWith(`.${a}`));
});

const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const addressOf = (u) => { try { const x = new URL(u); return { host: x.hostname.toLowerCase().replace(/^www\./, ""), segs: decode(x.pathname).toLowerCase().split("/").filter(Boolean) }; } catch { return null; } };
const squash = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Whether the episode's research names the file (R43): it cites the file's address, or the page it
 * is published on, or a page above it on the same host (percent-decoded, one segment at a time, so
 * "vault.fbi.gov/The%20Zodiac%20Killer" names every part of that file); or it contains the file's
 * title. A bare host names nothing.
 */
export function researchNames(doc, research) {
  const text = String(research || "");
  const mine = [doc.url, doc.via].filter(Boolean).map(addressOf).filter(Boolean);
  for (const u of text.match(/https?:\/\/[^\s<>()"'\]]+/g) || []) {
    const r = addressOf(u.replace(/[.,;:!?*_]+$/, ""));
    if (r?.segs.length && mine.some((m) => m.host === r.host && r.segs.length <= m.segs.length && r.segs.every((s, i) => m.segs[i] === s))) return true;
  }
  const title = squash(doc.title);
  return title.length >= 8 && squash(text).includes(title);
}

const label = (d) => `"${d.title}" (${hostOf(d.url)}${decode((() => { try { return new URL(d.url).pathname; } catch { return ""; } })())})`;
const keyOf = (d) => `file-${String(d.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")}`;

// The lines the status takes: the statement standaloneStatus gives, with what it is cut together with.
// When none stands alone the clip narrates none, and the driver's end-card rule decides.
function statusOf(prep, by) {
  const ss = standaloneStatus(prep.cands, by);
  return ss && !ss.hold ? ss.ns.flatMap((n) => chainOf(n, by)).filter((n, i, a) => a.indexOf(n) === i) : [];
}

/**
 * The script's lines this file bears out, one to a page, with their pages rising: of the sentences
 * whose best match in the file is a page after the cover, the set with the most matching words whose
 * pages never run backward (a later sentence on an earlier page would turn the file back). `free`
 * is the set of sentence numbers that may be used. [{ n, chain, page, from, to, score, text }] in script order.
 */
export function narratedPages(prep, doc, free) {
  const by = byOf(prep);
  const ok = new Set(usable(prep.cands, by).map((c) => c.n));
  const have = new Set(Object.keys(doc.wordsByPage || {}).map(Number));
  const rows = [];
  for (const c of prep.cands) {
    if (!free.has(c.n) || !ok.has(c.n) || c.question || c.status || c.words > 40) continue;
    const m = (c.docs || []).filter((d) => d.doc === doc.id && d.page > 1 && have.has(d.page)).sort((a, b) => (b.score || 0) - (a.score || 0))[0];
    if (!m) continue;
    const chain = chainOf(c.n, by);
    if (!chain.every((n) => free.has(n) && ok.has(n))) continue;
    rows.push({ n: c.n, chain, page: m.page, from: m.from, to: m.to, score: m.score || 1, text: c.text });
  }
  rows.sort((a, b) => a.n - b.n);
  const best = rows.map((r) => ({ w: r.score, prev: -1 }));
  for (let i = 0; i < rows.length; i++) for (let j = 0; j < i; j++) {
    if (rows[j].page < rows[i].page && !rows[j].chain.some((n) => rows[i].chain.includes(n)) && best[j].w + rows[i].score > best[i].w) best[i] = { w: best[j].w + rows[i].score, prev: j };
  }
  let top = -1;
  best.forEach((b, i) => { if (top < 0 || b.w > best[top].w) top = i; });
  const out = [];
  for (let i = top; i >= 0; i = best[i].prev) out.unshift(rows[i]);
  return out;
}

// The page-by-page interest scores from docs.py (redaction, ink, words, score), read once per document.
const scored = new WeakMap();
async function interestOf(prep, doc, ctx) {
  if (ctx?.interest) return ctx.interest(prep, doc);
  if (!scored.has(doc)) {
    const last = Math.min(doc.pages, Math.max(...Object.keys(doc.wordsByPage || { 1: 1 }).map(Number)));
    const r = spawnSync("python", ["-I", join(HERE, "..", "docs.py"), "interest", join(prep.REEL, "src", doc.file), doc.dir, `1-${last}`], { encoding: "utf8", windowsHide: true, maxBuffer: 64e6 });
    if (r.status !== 0) throw new Error(`reading the pages of ${doc.title}: ${(r.stderr || "").slice(-300)}`);
    scored.set(doc, JSON.parse(r.stdout));
  }
  return scored.get(doc);
}

// A box over each printed line of the words from..to on a page, in the page image's pixels.
export function lineBoxes(words, from, to) {
  const byLine = new Map();
  for (const w of words.slice(from, to + 1)) { const k = `${w[5]}:${w[6]}`; if (!byLine.has(k)) byLine.set(k, []); byLine.get(k).push(w); }
  return [...byLine.values()].map((ws) => ({ x0: Math.min(...ws.map((w) => w[0])) - 10, y0: Math.min(...ws.map((w) => w[1])) - 7, x1: Math.max(...ws.map((w) => w[2])) + 10, y1: Math.max(...ws.map((w) => w[3])) + 7 }));
}

// What each voiced item puts on screen: its pages in file order. The hook is heard over the cover
// sheet; an item that carries narrated lines opens on the first one's page. The rest of its time is
// pages with the most to look at that sit between its last page and the next item's first, best
// first, no page twice. An item that has no page of its own holds the shot before it.
// items: [{ n: [sentence numbers], span: seconds }]; scores: Map page -> interest score.
export function pagesPlan(items, rows, scores) {
  const anchors = items.map((it, k) => [...(k === 0 ? [{ page: 1 }] : []), ...rows.filter((r) => it.n.includes(r.n)).sort((a, b) => a.page - b.page)]);
  const wanted = items.map((it, k) => Math.max(anchors[k].length, Math.round(it.span / PAGE_SECS), 1));
  const out = items.map((_, k) => ({ anchors: anchors[k], fillers: [] }));
  const used = new Set(anchors.flat().map((x) => x.page));
  // A gap is what lies between one item's last page and the first page of a later item; the items
  // without a page of their own after the one that opens it share it.
  for (let k = 0; k < items.length;) {
    let j = k + 1;
    while (j < items.length && !anchors[j].length) j++;
    const lo = anchors[k].length ? Math.max(...anchors[k].map((x) => x.page)) : 0;
    const hi = j < items.length ? anchors[j][0].page : Infinity;
    const group = Array.from({ length: j - k }, (_, g) => k + g);
    const need = group.map((i) => Math.max(0, wanted[i] - anchors[i].length));
    const pool = [...scores.keys()].filter((p) => p > lo && p < hi && !used.has(p)).sort((x, y) => scores.get(y) - scores.get(x) || x - y);
    const take = pool.slice(0, need.reduce((x, y) => x + y, 0)).sort((x, y) => x - y);
    for (const p of take) used.add(p);
    group.forEach((i, g) => { out[i].fillers = take.splice(0, need[g]); });
    k = j;
  }
  return out;
}

export default {
  name: NAME, seconds: SECONDS, aerialMax: 0, clone: true,

  variants: async (prep) => {
    const files = archiveFiles(prep?.material);
    if (!files.length) return { none: `no FBI Vault or National Archives file of ${MIN_PAGES} pages or more in the episode's material` };
    const named = files.filter((d) => researchNames(d, prep.research));
    if (!named.length) return { none: `the episode's research does not name ${files.map(label).join("; ")}, so it is not the file this episode was written from` };
    if (!prep.cands?.length) return { none: "the episode has no sentences" };
    const by = byOf(prep);
    const statusLines = new Set(statusOf(prep, by));
    const free = new Set(prep.cands.map((c) => c.n).filter((n) => !statusLines.has(n)));
    const speaks = named.filter((d) => narratedPages(prep, d, free).length >= MIN_LINES);
    if (!speaks.length) return { none: `the script says too little that ${named.map(label).join("; ")} shows: ${MIN_LINES} sentences on different pages after the cover sheet are needed` };
    return speaks.map((d) => ({ key: keyOf(d), doc: d.id }));
  },

  plan: async (prep, variant, ctx = {}) => {
    const mk = ctx.makeItems || makeItems;
    const { material, dir } = prep;
    const doc = (material.documents || []).find((d) => d.id === variant.doc);
    if (!doc || !archiveFiles({ documents: [doc] }).length) return { hold: "the file is no longer an FBI Vault or National Archives file of five pages or more" };
    if (!researchNames(doc, prep.research)) return { hold: `the episode's research does not name ${label(doc)}` };
    const by = byOf(prep);
    const okSet = new Set(usable(prep.cands, by).map((c) => c.n));

    // The status is narrated as standaloneStatus gives it (R31); when none stands alone the end card decides.
    const statusLines = statusOf(prep, by);
    const inStatus = new Set(statusLines);
    const free = new Set(prep.cands.map((c) => c.n).filter((n) => !inStatus.has(n)));
    let rows = narratedPages(prep, doc, free);
    if (rows.length < MIN_LINES) return { hold: `the script says too little that ${label(doc)} shows: ${MIN_LINES} sentences on different pages after the cover sheet are needed` };

    // The hook: the first sentence that opens cold, names its subject, and is not one the file carries.
    const taken = (n) => rows.some((r) => r.chain.includes(n)) || inStatus.has(n);
    const roots = prep.cands.filter((c) => (c.joinPrev == null || !by.has(c.joinPrev)) && !c.inQuote && c.words >= 6 && !c.question && !c.status && opensCold(c.text) && !pronounSubject(c.text));
    const hookOk = (c) => { const ch = chainOf(c.n, by); return ch.every((n) => okSet.has(n) && !taken(n)) && ch.reduce((a, n) => a + (by.get(n).words || 0), 0) <= 28; };
    const hookC = roots.find((c) => c.material && hookOk(c)) || roots.find(hookOk);
    if (!hookC) return { hold: "no sentence of the script can open the file: each one needs a line before it, or is part of what the file shows" };
    const hookChain = chainOf(hookC.n, by);
    const keep = new Set([...hookChain, ...statusLines]);

    // Lines in script order after the hook, the status last. Too long, and the weakest sentence goes; never under two.
    let items = null, kept = rows;
    for (;;) {
      const body = kept.flatMap((r) => r.chain).filter((n, i, a) => a.indexOf(n) === i && !hookChain.includes(n)).sort((a, b) => a - b);
      const lines = dropOrphans([...hookChain, ...body, ...statusLines], by, keep);
      kept = kept.filter((r) => lines.includes(r.n));
      if (kept.length < MIN_LINES) return { hold: `fewer than ${MIN_LINES} of the sentences ${label(doc)} shows can be spoken alone (each needs a line before it that is not in the clip)` };
      items = await mk({ dir, lines, by, material });
      if (lengthOf(items) <= SECONDS[1] - 3 || kept.length <= MIN_LINES) break;
      const weakest = kept.reduce((w, r) => (r.score < w.score ? r : w), kept[0]);
      kept = kept.filter((r) => r !== weakest);
    }
    rows = kept;
    const voiced = items.filter((it) => it.kind === "voice");
    if (!voiced.length || !(voiced[0].n || []).includes(hookChain[0])) return { hold: "the hook sentence could not be cut from the voice" };
    for (const r of rows) if (!voiced.some((it) => it.n.includes(r.n))) return { hold: `the sentence "${r.text.slice(0, 60)}" could not be cut from the voice` };

    // The pages: every one of the file's, with how much each has to look at.
    let interest;
    try { interest = await interestOf(prep, doc, ctx); } catch (e) { return { hold: e.message }; }
    const pageInfo = new Map(interest.map((p) => [p.page, p]));
    // A page with no words and no redaction is a blank or a scan edge: nothing to look at.
    const scores = new Map([...pageInfo].filter(([p, x]) => p > 1 && (x.words >= 8 || x.redaction > 0.005)).map(([p, x]) => [p, x.score]));

    return {
      items, hookText: seriesHook(voiced[0].text), hookLines: HOOK_LINES, coverKinds: ["page"], centre: `doc:${doc.id}`,
      pages: interest,
      picture: pictureFor({ doc, rows, scores }),
    };
  },
};

// The picture: whole pages in file order, a turn between each. Each item's shots divide its time
// evenly; an item's first page is as it begins, with its highlight on.
function pictureFor({ doc, rows, scores }) {
  return (items, { endAt }) => {
    const spans = items.map((it, k) => ({ it, a: k === 0 ? 0 : it.at, b: k < items.length - 1 ? items[k + 1].at : endAt }));
    const plan = pagesPlan(spans.map((s) => ({ n: s.it.n || [], span: s.b - s.a })), rows, scores);
    const shots = [];
    spans.forEach(({ it, a, b }, k) => {
      const seq = [...plan[k].anchors, ...plan[k].fillers.map((page) => ({ page }))];
      if (!seq.length) { if (shots.length) shots[shots.length - 1].dur = +(b - shots[shots.length - 1].a).toFixed(3); return; }
      seq.forEach((x, j) => {
        const sa = a + ((b - a) * j) / seq.length, sb = a + ((b - a) * (j + 1)) / seq.length;
        const words = doc.wordsByPage[String(x.page)]?.words || [];
        const hl = x.from != null ? lineBoxes(words, x.from, x.to) : null;
        shots.push({ type: "page", doc: doc.id, page: x.page, ...(hl?.length ? { hl, hlStart: 0.5 } : {}), a: +sa.toFixed(3), dur: +(sb - sa).toFixed(3), item: it.id, ...(shots.length ? { turn: true } : {}) });
      });
    });
    return shots;
  };
}
