// One clone render or audio audit at a time on this PC. The same test episode-weekly.mjs's
// waitForIdle makes: automation/studio/render.lock holding a live pid, or a clone, voice,
// audit, repair or reel step running.
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// CTS_RENDER_LOCK lets a build run from a worktree share the main checkout's lock.
export const LOCK = process.env.CTS_RENDER_LOCK || join(here, "..", "studio", "render.lock");
export const BUSY_PATTERN = "tts_clone[.]py|episode-(voice|audit|repair|reel-real)[.]mjs|reel-audit[.]mjs|episode-clip[.]mjs|footage-hunt[.]mjs|voice-line[.]mjs|episode-weekly[.]mjs.+--draft";

// A description of what is running, or "".
export function busyWith({ ignorePids = [] } = {}) {
  const mine = new Set([process.pid, process.ppid, ...ignorePids]);
  try {
    const pid = Number(JSON.parse(readFileSync(LOCK, "utf8")).pid);
    if (pid && !mine.has(pid)) { process.kill(pid, 0); return `render.lock held by pid ${pid}`; }
  } catch { /* no lock, or its process is gone */ }
  if (process.platform !== "win32") return "";
  // This process and everything that started it (a shell, a timeout wrapper, the weekly job) is
  // not "another" job.
  const ps = `$all = Get-CimInstance Win32_Process; $anc = @{}; $p = ${process.pid}; for ($i = 0; $p -and $i -lt 20; $i++) { $anc[[int]$p] = 1; $p = ($all | Where-Object { $_.ProcessId -eq $p }).ParentProcessId }; ` +
    `${[...mine].map((p) => `$anc[${p}] = 1; `).join("")}` +
    `$all | Where-Object { $_.Name -notmatch 'powershell|pwsh|bash|sh.exe|timeout' -and -not $anc.ContainsKey([int]$_.ProcessId) -and $_.CommandLine -match '${BUSY_PATTERN}' } | ForEach-Object { $_.CommandLine }`;
  const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true });
  const first = (r.stdout || "").trim().split(/\r?\n/).filter(Boolean)[0];
  return first ? first.replace(/\s+/g, " ").slice(-100) : "";
}

// Hold render.lock for this process unless something else already holds it. Returns a release.
export function takeLock(what) {
  if (existsSync(LOCK)) {
    try { const pid = Number(JSON.parse(readFileSync(LOCK, "utf8")).pid); process.kill(pid, 0); if (pid !== process.pid) return () => {}; } catch { /* stale */ }
  }
  writeFileSync(LOCK, JSON.stringify({ pid: process.pid, what, at: new Date().toISOString() }));
  const release = () => { try { if (Number(JSON.parse(readFileSync(LOCK, "utf8")).pid) === process.pid) rmSync(LOCK); } catch { /* gone */ } };
  process.on("exit", release);
  return release;
}
