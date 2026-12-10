#!/usr/bin/env node
// Audits a draft's real-material reel (reel-real/reel.mp4) and records the verdict in
// episode.json (reelReal.audit). Nothing posts a reel that has not passed this since it was
// built: see reel-real/gate.mjs.
//
//   node automation/reel-audit.mjs <draft-id> [--json]
//
// One audio audit at a time on this PC: it refuses to start while a clone render, an episode
// audit or another reel step is running (render.lock or the processes themselves).
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { auditReel } from "./reel-real/audit.mjs";
import { busyWith } from "./reel-real/idle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const id = args.find((a) => !a.startsWith("--"));
const say = (m) => { if (!asJson) console.log(m); };
const out = (o) => { console.log(asJson ? JSON.stringify(o) : o.message); };

if (!id) { out({ ok: false, message: "usage: reel-audit.mjs <draft-id> [--json]" }); process.exit(1); }
const dir = join(here, "studio", "drafts", id);
const epPath = join(dir, "episode.json");
if (!existsSync(join(dir, "reel-real", "reel.mp4"))) { out({ ok: false, message: `${id} has no reel-real/reel.mp4. Build it with: node automation/episode-reel-real.mjs ${id}` }); process.exit(1); }
if (!args.includes("--no-wait")) {
  const busy = busyWith();
  if (busy) { out({ ok: false, busy, message: `Not started: ${busy}. One render or audit at a time.` }); process.exit(4); }
}
const ep = JSON.parse(await readFile(epPath, "utf8"));
const audit = await auditReel(dir, ep, { say });
const fresh = JSON.parse(await readFile(epPath, "utf8"));
fresh.reelReal = { ...(fresh.reelReal || {}), audit };
await writeFile(epPath, JSON.stringify(fresh, null, 2));
out({ ok: true, id, ...audit, message: audit.clean ? `Reel audit: nothing caught (${audit.seconds} s, ${audit.lufs} LUFS). reel-real/reel-audit.md` : `Reel audit: ${audit.findings} thing(s) to fix. reel-real/reel-audit.md\n${audit.list.join("\n")}` });
