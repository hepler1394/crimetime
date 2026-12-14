// The short-video formats. Each is a module with the same shape:
//   { name, seconds: [min, max], aerialMax, clone,
//     variants(prep) -> Promise<{ key, ...data }[] | { none: reason }>,
//     plan(prep, variant, { chat, loadConfig, say }) -> Promise<Plan | { hold: reason }> }
//   Plan = { items, hookText, picture?, overlay?, part?, coverKinds?, captionExtra? }
// episode-clip.mjs builds, audits and records whatever a plan describes; a format only decides
// what goes in the clip. The episode reel is the one format it never builds: episode-reel-real.mjs does.
//
// The contract: a format's plan must HOLD (return { hold: reason }) when its own material rule is
// not met. The driver applies only material-free checks: the status rule (every clip carries the
// status sentence, narrated or on the end card) and a hold for a plan with no items or one whose
// length falls outside the format's seconds by more than 2 s. prepareEpisode's `hold` is the
// episode reel's material rule; the driver does not apply it to clips.

import series from "./series.mjs";
import clock from "./clock.mjs";
import twostories from "./twostories.mjs";

const NOT_YET = { none: "not built yet" };
const stub = (name, seconds, aerialMax, clone) => ({
  name, seconds, aerialMax, clone,
  variants: async () => NOT_YET,
  plan: async () => ({ hold: `the ${name} format is not built yet` }),
});

const episode = {
  name: "episode", seconds: [30, 60], aerialMax: 1, clone: true,
  // The weekly reel is the episode's one variant; it is built, audited and gated by makeReel.
  variants: async () => [{ key: "reel" }],
  plan: async () => ({ hold: "the episode reel is built by episode-reel-real.mjs" }),
  make: async (id, opts) => (await import("../../episode-reel-real.mjs")).makeReel(id, opts),
};

export const FORMATS = {
  episode,
  tape: stub("tape", [20, 52], 0, true),
  footage: stub("footage", [30, 60], 0, true),
  clock,
  twostories,
  file: stub("file", [30, 52], 0, true),
  update: stub("update", [15, 27], 1, true),
  series,
  camera: stub("camera", [20, 42], 0, false),
};
