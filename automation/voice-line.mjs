// One line in Cory's cloned voice, listened to again: the clone call episode-repair.mjs makes for a
// paragraph, for a single sentence that is not in any episode (a case update's, format 6).
//
//   voiceLine(ep, text, outWav, { seed }) -> { file, heard }
//     tts_clone.py with the draft's reference voice, exaggeration and cfg, then asr_words.py on the
//     result. It waits while another render or audit runs and holds render.lock while it works:
//     one clone render or audio audit at a time on this PC.
//
// The argument lists are built here once. episode-repair.mjs builds its own (a batch of paragraphs,
// optionally sent to fal or a remote GPU) with the same two helpers, so the clone is never asked
// for one thing by the weekly job and another by a clip.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, writeFile, copyFile, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spoken } from "./pronounce.mjs";
import { busyWith as idleBusyWith, takeLock, LOCK } from "./reel-real/idle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const STUDIO = join(here, "studio");
// The venv and the reference recording are not in git. A build from a worktree points at the main
// checkout's with CTS_STUDIO_ASSETS; unset, they are where they always were.
const ASSETS = process.env.CTS_STUDIO_ASSETS || STUDIO;
export const VENV_PY = join(ASSETS, ".venv", "Scripts", "python.exe");
export const REFERENCE = join(ASSETS, "voice", "cory-reference.wav");

// tts_clone.py's arguments for a jsonl of paragraphs ({ i, text } per line) written to outdir as pNNN.wav.
export const cloneArgs = ({ ep, jsonl, outdir, seed }) =>
  ["--ref", REFERENCE, "--jsonl", jsonl, "--outdir", outdir, "--exaggeration", String(ep.voice?.exaggeration ?? 0.45), "--cfg", String(ep.voice?.cfg ?? 0.5), "--seed", String(seed)];

// asr_words.py's arguments for one model load over several files: { path: words } is written to heardJson.
export const asrArgs = (heardJson, files) => [join(STUDIO, "asr_words.py"), "--batch", heardJson, ...files];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const runCmd = (cmd, args, label) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  if (r.status !== 0) throw new Error(`${label}: ${(r.stderr || r.stdout || "").trim().slice(-400)}`);
  return r;
};
// Whether this very process already holds render.lock (a clip build does, for its whole life).
const holdsLock = () => { try { return Number(JSON.parse(readFileSync(LOCK, "utf8")).pid) === process.pid; } catch { return false; } };

/**
 * text is the line as written; the clone is asked for spoken(text), the respelling the clone needs
 * for names. The words heard come back as [{ w, s, e, p }] for audio-compare.mjs.
 * run, busy, lock and sleep are for tests.
 */
export async function voiceLine(ep, text, outWav, { seed = 7, run = runCmd, busy = idleBusyWith, lock = takeLock, sleep = pause, maxWaitMs = 30 * 60 * 1000, pollMs = 15000 } = {}) {
  for (let waited = 0, b = busy(); b; b = busy()) {
    if (waited >= maxWaitMs) throw new Error(`voiceLine: still busy after ${Math.round(waited / 60000)} min (${b})`);
    await sleep(pollMs); waited += pollMs;
  }
  const release = holdsLock() ? () => {} : lock(`voice-line seed ${seed}`);
  const work = `${outWav}.work`;
  try {
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    const jsonl = join(work, "line.jsonl");
    await writeFile(jsonl, JSON.stringify({ i: 0, text: spoken(text) }), "utf8");
    run(VENV_PY, [join(STUDIO, "tts_clone.py"), ...cloneArgs({ ep, jsonl, outdir: work, seed })], "chatterbox");
    await copyFile(join(work, "p000.wav"), outWav);
    const heardFile = join(work, "heard.json");
    run("python", asrArgs(heardFile, [outWav]), "faster-whisper");
    const heard = JSON.parse(await readFile(heardFile, "utf8"))[outWav] || [];
    return { file: outWav, heard };
  } finally {
    release();
    await rm(work, { recursive: true, force: true });
  }
}
