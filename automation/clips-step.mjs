// The guard episode-weekly.mjs calls the clip step through. It has no static imports, so a clips-week.mjs
// (or anything it imports) that fails to load is caught here: the clip step may never change the weekly
// job's exit code. Resolves true when the step ran, false when it failed or could not load.
export async function clipsStep(newEpisode, { dry = false, notify = null, say = console.log, importer = () => import("./clips-week.mjs") } = {}) {
  let mod;
  try { mod = await importer(); } catch (e) {
    say(`clips: the clip step could not load. ${e.message}`);
    if (!dry && notify) { try { await notify(`CrimeTimeSnacks: the weekly clip step could not load, so no clips were built. ${e.message}`.slice(0, 400)); } catch { /* never fatal */ } }
    return false;
  }
  try { return await mod.runClipsStep({ newEpisode, dry, notify, say }); } catch (e) {
    say(`clips: the clip step failed. ${e.message}`);
    return false;
  }
}
