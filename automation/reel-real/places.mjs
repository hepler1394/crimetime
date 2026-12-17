// The real places an episode names, as moving aerial shots: USGS / USDA NAIP imagery (public
// domain, continental US) with the place's OpenStreetMap outline and its street and place names, rendered frame by frame in
// MapLibre and recorded with Playwright. No generated imagery and no sign-in.
//
// A place a private person lives at is shown no closer than the street, and never labelled
// with a house number.
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const UA = "map-render-script/1.0";
export const PW = "D:/Dev/GitHub/ig-studio/node_modules/playwright/index.mjs";
const FPS = 30;

const STATES = "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming";
const KINDS = "Bridge|Trail|Park|Road|Street|Avenue|Boulevard|Highway|Lake|River|Creek|Hotel|Motel|Casino|Campus|University|College|Courthouse|Mall|Woods|Forest|Canyon|Beach|Island|Airport|Station|Church|Cemetery|Plaza|Square|Bay|Harbor|Reservoir|Dam|Pier|Marina|Ranch|Farm|Quarry|Landfill";

// Named places in the script, most mentioned first: landmarks ("Monon High Bridge", "King
// Road") and towns ("Moscow, Idaho").
export function placeNames(script) {
  const text = script.join("\n");
  const count = new Map();
  const add = (name, kind, ctx) => { const k = `${kind}|${name}`; const c = count.get(k) || { name, kind, ctx, n: 0 }; c.n++; count.set(k, c); };
  for (const m of text.matchAll(new RegExp(`\\b([A-Z][a-z]+(?: [A-Z][a-z]+)?), (${STATES})\\b`, "g"))) add(`${m[1]}, ${m[2]}`, "town", null);
  for (const m of text.matchAll(new RegExp(`\\b((?:[A-Z][a-z'’]+ ){1,3}(?:${KINDS}))\\b`, "g"))) {
    const name = m[1].replace(/^(The|A|An|On|At|In|Near|From|To|Off|Along|Inside|Outside|Behind) /, "");
    if (name.split(" ").length < 2) continue;
    add(name, "landmark", null);
  }
  const towns = [...count.values()].filter((c) => c.kind === "town").sort((a, b) => b.n - a.n);
  const marks = [...count.values()].filter((c) => c.kind === "landmark").sort((a, b) => b.n - a.n);
  return { towns, marks };
}

// A town is looked up as a city (featureType=city: city, town, village or hamlet; "settlement" still allows counties): "Midland, Texas" alone gives the county, whose centre is
// open oil field twenty miles from the town.
async function nominatim(q, settlement = false) {
  const u = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&countrycodes=us&limit=1&polygon_geojson=1&addressdetails=1${settlement ? "&featureType=city" : ""}`;
  const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  await new Promise((s) => setTimeout(s, 1100));
  if (!r.ok) return null;
  return (await r.json())[0] || null;
}

const RESIDENTIAL = /^(house|residential|apartments|detached|semidetached_house|terrace|dormitory)$/;

// Up to two places: the most-named landmark in the most-named town, and the town itself.
export async function findPlaces(script, { cacheFile, say = console.log } = {}) {
  const cache = cacheFile && existsSync(cacheFile) ? JSON.parse(await readFile(cacheFile, "utf8")) : {};
  const geo = async (q, settlement = false) => { const k = settlement ? `city:${q}` : q; if (!(k in cache)) { try { cache[k] = await nominatim(q, settlement); } catch { cache[k] = null; } if (cacheFile) await writeFile(cacheFile, JSON.stringify(cache, null, 1)); } return cache[k]; };
  const townAt = async (q) => (await geo(q, true)) || (await geo(q));
  const { towns, marks } = placeNames(script);
  const town = towns[0] || null;
  const out = [];
  for (const m of marks.slice(0, 6)) {
    const hit = (town && await geo(`${m.name}, ${town.name}`)) || null;
    if (!hit) continue;
    if (town) { const tg = await townAt(town.name); if (tg && Math.hypot(+hit.lat - +tg.lat, +hit.lon - +tg.lon) > 0.5) continue; }
    out.push(placeRecord(`place${out.length + 1}`, m.name, town?.name || "", hit, [m.name]));
    break;
  }
  if (town) {
    const tg = await townAt(town.name);
    if (tg) out.push(placeRecord(`place${out.length + 1}`, town.name.split(",")[0], town.name, tg, [town.name, town.name.split(",")[0]], true));
  }
  for (const p of out) say(`  place: ${p.label} (${p.sub}) at ${p.center.map((x) => x.toFixed(4)).join(", ")}${p.private ? ", a residence: street level only" : ""}`);
  return out;
}

function placeRecord(id, label, sub, hit, names, isTown = false) {
  const priv = RESIDENTIAL.test(hit.type || "") || !!hit.address?.house_number;
  const bb = (hit.boundingbox || []).map(Number); // [s, n, w, e]
  const span = bb.length === 4 ? Math.max(bb[1] - bb[0], (bb[3] - bb[2]) * Math.cos((+hit.lat * Math.PI) / 180)) : 0.01;
  // A zoom that frames the feature: about 0.004 degrees across at z17 on a 1080-wide frame.
  const fit = Math.max(12.5, Math.min(18, 17 - Math.log2(Math.max(span, 0.002) / 0.004)));
  const geom = hit.geojson && !isTown && !priv ? hit.geojson : null;
  return {
    id, label: priv ? (hit.address?.road || label) : label, sub: sub.replace(/, /, ", "), names, town: isTown, private: priv,
    // A town is shown at its centre, close enough for its streets and names to read (Cory,
    // 2026-12-17: town-wide shots "are boring and show nothing").
    center: [+hit.lon, +hit.lat], zoom: priv ? Math.min(fit, 16.2) : isTown ? Math.max(fit, 15.4) : Math.max(fit, 15), osm: { type: hit.osm_type, id: hit.osm_id, name: hit.display_name },
    geojson: geom,
  };
}

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const lerp = (a, b, t) => a + (b - a) * t;

// Three moves per place: an approach from above the town, a slow orbit, a rise away.
export function shotsFor(place) {
  const c = place.center, z = place.zoom;
  const off = 0.0025 * Math.pow(2, 17 - z);
  return {
    [`${place.id}-approach`]: { secs: 3.4, A: { center: [c[0] - off, c[1] + off * 0.6], zoom: z - 2.2, pitch: 0, bearing: -10 }, B: { center: c, zoom: z - 0.6, pitch: 50, bearing: 60 } },
    [`${place.id}-orbit`]: { secs: 3.4, A: { center: c, zoom: z - 0.4, pitch: 58, bearing: 150 }, B: { center: c, zoom: z - 0.25, pitch: 60, bearing: 205 } },
    [`${place.id}-rise`]: { secs: 4.2, A: { center: c, zoom: Math.min(z + 0.6, place.private ? 16.2 : 18), pitch: 0, bearing: 20 }, B: { center: c, zoom: z - 2.4, pitch: 0, bearing: 0 } },
  };
}

// Renders each shot to work/map/<id>.mp4. Tiles are fetched in Node with retries and cached on
// disk, because the imagery server answers some browser requests without CORS headers and
// leaves black holes in a frame.
// Bumped when the look changes, so shots rendered in an older style are not reused.
export const MAP_STYLE = "3-named";
const BLANK_TILE = 10000;

export async function renderPlaces(places, work, { say = console.log } = {}) {
  const OUT = join(work, "map");
  await mkdir(OUT, { recursive: true });
  const styleFile = join(OUT, "style.txt");
  if ((existsSync(styleFile) ? (await readFile(styleFile, "utf8")).trim() : "") !== MAP_STYLE) {
    for (const p of places) for (const id of Object.keys(shotsFor(p))) await rm(join(OUT, `${id}.mp4`), { force: true });
    await writeFile(styleFile, MAP_STYLE);
  }
  const todo = [];
  for (const p of places) for (const [id, S] of Object.entries(shotsFor(p))) if (!existsSync(join(OUT, `${id}.mp4`))) todo.push({ id, S, p });
  if (!todo.length) return;
  const { chromium } = await import(pathToFileURL(PW).href);
  const browser = await chromium.launch({ args: ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    const CACHE = join(work, "tilecache");
    await mkdir(CACHE, { recursive: true });
    let fetched = 0, failed = 0;
    await page.route("**/USGSNAIPImagery/ImageServer/exportImage**", async (route) => {
      const url = route.request().url();
      const f = join(CACHE, createHash("sha1").update(url).digest("hex") + ".jpg");
      let body = existsSync(f) ? await readFile(f) : null;
      if (body && body.length < BLANK_TILE) body = null;
      for (let a = 0; !body && a < 5; a++) {
        try {
          const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
          // The server sometimes answers 200 with an all-black 512 px tile (about 4.8 KB); real
          // imagery is 30 KB and up. A blank one is retried, never cached, and counted as failed.
          const buf = r.ok && (r.headers.get("content-type") || "").startsWith("image/") ? Buffer.from(await r.arrayBuffer()) : null;
          if (buf && buf.length >= BLANK_TILE) { body = buf; await writeFile(f, body); fetched++; }
          else await new Promise((s) => setTimeout(s, 800 * (a + 1)));
        } catch { await new Promise((s) => setTimeout(s, 800 * (a + 1))); }
      }
      if (!body) { failed++; return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" }, body: "" }); }
      return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "image/jpeg" }, body });
    });
    const data = { places: places.map((p) => ({ id: p.id, label: p.label, sub: p.sub, center: p.center, geojson: p.geojson, town: p.town })) };
    await page.addInitScript((d) => { window.PLACES = d; }, data);
    await page.goto(pathToFileURL(join(here, "map.html")).href, { waitUntil: "load" });
    await page.waitForFunction(() => window.MAPREADY === true, null, { timeout: 180000 });
    await page.evaluate(() => document.fonts.ready);
    for (const { id, S, p } of todo) {
      // A tile that never came is a black hole in the frame. Tiles that did load are cached on
      // disk, so a fresh page and another pass usually fill it; three passes, then give up.
      for (let attempt = 1; ; attempt++) {
        const dir = join(OUT, id);
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
        if (attempt > 1) { await page.reload({ waitUntil: "load" }); await page.waitForFunction(() => window.MAPREADY === true, null, { timeout: 180000 }); }
        await page.evaluate((pid) => window.showOnly(pid), p.id);
        const n = Math.round(S.secs * FPS);
        const failedBefore = failed;
        for (let f = 0; f < n; f++) {
          const t = ease(f / (n - 1));
          const cam = { center: [lerp(S.A.center[0], S.B.center[0], t), lerp(S.A.center[1], S.B.center[1], t)], zoom: lerp(S.A.zoom, S.B.zoom, t), pitch: lerp(S.A.pitch, S.B.pitch, t), bearing: lerp(S.A.bearing, S.B.bearing, t) };
          await page.evaluate((c) => window.setCam(c), cam);
          await page.screenshot({ path: join(dir, `${String(f).padStart(4, "0")}.png`) });
        }
        if (failed > failedBefore) {
          await rm(dir, { recursive: true, force: true });
          if (attempt >= 3) throw new Error(`the imagery server failed ${failed - failedBefore} tile requests during ${id} on three passes`);
          say(`  map ${id}: ${failed - failedBefore} tile(s) missing, rendering it again`);
          continue;
        }
        const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-framerate", String(FPS), "-i", join(dir, "%04d.png"), "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", join(OUT, `${id}.mp4`)], { encoding: "utf8", windowsHide: true });
        if (r.status !== 0) throw new Error(`map ${id}: ${r.stderr}`);
        await rm(dir, { recursive: true, force: true });
        say(`  map ${id}: ${n} frames (tiles fetched ${fetched}, failed ${failed})`);
        break;
      }
    }
  } finally { await browser.close(); }
}
