# Short-Video Formats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eight new real-material clip formats for @crimetimesnacks, built and audited by the
pipeline, rotated one a day on TikTok and Instagram.

**Architecture:** The weekly reel's builder (`automation/reel-real/`) becomes a shared core:
episode preparation (material, places, sentence candidates, clean cuts) is split out of
`episode-reel-real.mjs`, `build.mjs` takes an output folder and a picture strategy, and the
audit and gate take a clip folder. Each format is one module in `reel-real/formats/` that
chooses lines and material and returns items plus a picture plan. `episode-clip.mjs` drives
one clip; `clips-plan.mjs` keeps a 14-day queue; a daily Claude desktop task posts.

**Tech Stack:** Node 22 ESM, `node:test`, ffmpeg, Playwright (from ig-studio, `PW` in
`reel-real/places.mjs`), Python 3 (`docs.py`, `asr_words.py`, faster-whisper medium.en and
large-v3-turbo, OpenCV), yt-dlp via `automation/footage.mjs`, `automation/llm.mjs` for model
picks, Supabase REST via `automation/community/lib.js`.

**Spec:** `docs/superpowers/specs/2026-12-13-short-video-formats-design.md`. Read it first; this
plan argues from it and does not repeat its reasons.

**Order:** Phases 1, 2 and 5 first, so daily posting starts with the episode reel and the
four document formats; then Phases 3 and 4. Until Task 8 exists, Task 15 skips the footage
hunt, and the formats whose modules are still stubs say "not built yet" and are left out of
the rotation.

## Global Constraints

- Work in a git worktree on a branch (superpowers:using-git-worktrees). The Monday 08:00
  "CTS Episode Draft" job runs `episode-weekly.mjs` from the main checkout; nothing lands on
  main until its phase passes `npm test`, `npm run test:undef`, `npm run test:reel` and
  `npm run test:clips`, and no clone render or audit is running.
- 1080x1920, 30 fps, -14 LUFS, true peak under -1 dB, end card "Full episode:
  CrimeTimeSnacks.com".
- The satellite zoom appears at most once in any clip, and never in formats 1, 2 and 8.
- Narration is whole sentences of the episode's script cut from the audited `voice.wav`;
  only format 6 voices a new sentence, and that sentence is audited.
- Every clip of an episode whose script has a status sentence carries it: narrated, or on
  the end card in the script's words.
- Kicker on every clip is `ep.clipKicker` (victims first); published titles and posted
  covers are never edited.
- On-screen material only from `reel-real/allowlist.mjs` hosts and the footage library's
  `agency` and `court` tiers. Never news.
- One clone render or audio audit at a time: every build and audit checks
  `reel-real/idle.mjs` `busyWith()` and holds `studio/render.lock` while it runs.
- `upload.mp4` under 10 MB. TikTok "AI-generated content" on when the clip has cloned
  narration, off for format 8.
- A day with nothing eligible is `skipped`. Nothing is ever posted that `clipReady()` has not
  passed since the clip was built.
- No emojis in code comments, captions, Telegram lines or files.
- Slot time 18:00 America/Chicago; posting task 17:30 America/Chicago.
- New pipeline files are added to the `test:undef` globs in `package.json`.

## Review Focus

1. A clip build or audit started while a clone render runs must not start: `makeClip`
   returns `{ ok: false, busy }` (test in Task 3).
2. An episode corrected after its clips were built (new `voice.wav`, new `audioAudit.at`)
   must not post the old clips: `clipReady` fails when the clip's `builtAt` is older than
   `ep.audioAudit.at` (test in Task 2).
3. The weekly build and the daily poster both write `clips-queue.json`: a write keeps every
   slot it did not mean to change (test in Task 13).
4. A 60 s footage clip must still upload under 10 MB: the upload bitrate is derived from
   length (test in Task 2).
5. Slots across a DST change (2026-03-08) land at 18:00 Chicago time on the right dates
   (test in Task 13).

---

## Phase 1: the shared core

### Task 1: Split episode preparation out of `makeReel`

**Files:**
- Create: `automation/reel-real/prepare.mjs`, `automation/reel-real/items.mjs`
- Modify: `automation/episode-reel-real.mjs` (lines 107-265 of `makeReel` move out; `quoteSpan`
  and `asr` move to `items.mjs`)
- Test: `automation/test-clips.mjs` (new), `package.json` (`"test:clips": "node --test automation/test-clips.mjs"`)

**Interfaces:**
- Produces:
  - `prepareEpisode(id: string, { say }) -> Promise<Prep>` where `Prep = { id, dir, epPath, ep,
    REEL, material, places, cands, byN: Map<number,Cand>, aside: number[], hadStatus: boolean,
    hold: string|null }`. It does everything `makeReel` does from reading `episode.json` to
    `holdReason`, including the audited-audio checks, the cut check on every candidate and
    `exclude.json`. It does not take the lock and does not write `episode.json`.
  - `withNeighbours(lines: number[], by: Map) -> number[]`
  - `makeItems({ dir, lines, by, material }) -> Promise<Item[]>` (the current inner
    `makeItems`, recordings after the sentence that quotes them)
  - `lengthOf(items) -> number` (seconds including the end card, as today)
  - `quoteSpan(footageItem, quote) -> { start, end, capWords } | null`

- [ ] **Step 1:** Record today's behaviour. On the main checkout, for three built reels run
  `node automation/episode-reel-real.mjs --plan --json --force --episode <id>` for
  `2026-11-30-bryan-kohberger-and-the-moscow-idaho-murders`,
  `2026-09-07-the-disappearance-of-gabby-petito` and `2026-10-26-the-disappearance-of-laci-peterson`,
  with `--no-model` so the selection is deterministic; save the JSON in the scratchpad.
- [ ] **Step 2:** Write the failing test `withNeighbours brings a joined neighbour along`:
  `by` with sentence 5 `joinNext: 6` and sentence 9 `joinPrev: 8`; assert
  `withNeighbours([5, 9], by)` deep-equals `[5, 6, 8, 9]`.
- [ ] **Step 3:** Run `npm run test:clips`. Expected: FAIL, module not found.
- [ ] **Step 4:** Move the code into `prepare.mjs` and `items.mjs` with the signatures above;
  `makeReel` calls `prepareEpisode`, then does selection, build, audit and retry as before.
- [ ] **Step 5:** Run `npm run test:clips` and `npm run test:reel`. Expected: PASS.
- [ ] **Step 6:** Re-run the three `--plan --no-model` commands from Step 1. Expected: JSON
  identical to Step 1 (items, durations, hook).
- [ ] **Step 7:** Add `automation/test-clips.mjs` to `test:undef`'s file list, run
  `npm run test:undef`. Expected: no errors. Commit: "Reel: split episode preparation out of makeReel".

### Task 2: Generalise build, audit and gate to any clip folder

**Files:**
- Modify: `automation/reel-real/build.mjs`, `automation/reel-real/audit.mjs`, `automation/reel-real/gate.mjs`, `automation/reel-real/overlay.html`
- Create: `automation/reel-real/shots.mjs`
- Test: `automation/test-clips.mjs`

**Interfaces:**
- Consumes: Task 1's `Item`.
- Produces:
  - `build({ draftDir, ep, items, material, places, hookText, prevCovers, say, outDir = join(draftDir, "reel-real"), picture = defaultPicture, overlay = {}, endStatus = null, kicker = kickerOf(ep), aerialMax = 1, coverKinds = null })`
    returns what it returns today plus `{ outDir }`. Item kinds: `voice`, `audio` (as today),
    `beat` (silence of `dur` seconds: no audio piece, the bed plays), `camera` (a piece of
    another file `it.src` with its own audio, word-checked like voice).
  - `defaultPicture(items, ctx) -> Shot[]`: today's `poolFor` plus the `vis` loop, with no more
    than `aerialMax` shots of type `map` (extra map entries are dropped from the pool).
  - `renderShot(shot, i, ctx) -> Promise<void>` in `shots.mjs`, today's footage, doc, title,
    map and end renderers moved there, plus new types: `dark` (near-black with grain),
    `page` (a whole page fit to width, slow drift, optional highlight), `split` (two shots
    rendered at 1080x960 and stacked), `camera` (a piece of `src` cropped to fill the top
    1080x1056, the `bottom` shot below it).
  - Overlay fields, all optional: `clock: [{a, b, text}]`, `labels: [{a, b, text}]`,
    `part: string`, `endStatus: string`, `bigWave: boolean`, `split: {a, b, top, bottom}`.
  - `uploadBitrateK(totalSeconds: number) -> number` exported from `build.mjs`: the video
    kbit/s that keeps the upload at 9.3 MB with 128 kbit/s audio (today's formula).
  - `auditReel(draftDir, ep, { say, dir = join(draftDir, "reel-real"), seconds = [30, 60] })`:
    reads `dir/work/timeline.json`, writes `dir/audit.md` when `dir` is not `reel-real` (keeps
    `reel-audit.md` there), word-checks `voice` and `camera` items, edge-checks `voice` items
    against `voice.wav` and `camera` items against their own `src`.
  - `clipReady(draftDir, ep, clip) -> { ok, file, upload, cover, reason }`: the `reelReady`
    rules on `clip.dir`, plus: not ready when `Date.parse(clip.builtAt) < Date.parse(ep.audioAudit.at)`.

- [ ] **Step 1:** Write failing tests:
  - `uploadBitrateK keeps a 60 s clip under 10 MB`: `(uploadBitrateK(60) + 128) * 60 / 8 / 1024 < 9.5`.
  - `defaultPicture keeps at most one aerial`: three voice items whose `cand.places` are all
    `["p1"]`, no docs or footage; assert `defaultPicture(items, ctx).filter(s => s.type === "map").length === 1`.
  - `clipReady refuses a clip built before the episode's last audio audit`: temp draft with
    `clips/series-1/clip.mp4`, clip `{ status: "built", dir: "clips/series-1", builtAt: "2026-12-01T00:00:00Z", audit: { at: <after mtime>, clean: true } }`,
    `ep.audioAudit.at = "2026-12-05T00:00:00Z"`; assert `ok === false` and `reason` matches `/audio/`.
  - `clipReady passes an audited clip built after the audio audit`.
- [ ] **Step 2:** Run `npm run test:clips`. Expected: FAIL.
- [ ] **Step 3:** Implement the interfaces above. `makeReel` keeps calling `build` with the
  defaults, so the weekly reel is unchanged except the aerial cap.
- [ ] **Step 4:** Run `npm run test:clips` and `npm run test:reel`. Expected: PASS.
- [ ] **Step 5:** When `busyWith()` is empty, rebuild one reel into a scratch folder:
  `node automation/episode-reel-real.mjs --episode 2026-11-30-bryan-kohberger-and-the-moscow-idaho-murders --force --out <scratch>`
  (add `--out` to the CLI, passed as `outDir`). Expected: audit clean, length within 1 s of
  the published reel, at most one aerial shot in `work/timeline.json`.
- [ ] **Step 6:** `npm run test:undef`, commit: "Reel: build, audit and gate any clip folder".

### Task 3: The clip driver, format registry, status rule and victims-first kicker

**Files:**
- Create: `automation/episode-clip.mjs`, `automation/reel-real/formats/index.mjs`, `automation/reel-real/status.mjs`
- Modify: `automation/reel-real/build.mjs` (`kickerOf`), every published draft's `episode.json` (`clipKicker`), `automation/test-clips.mjs`

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces:
  - A format module's default export:
    `{ name: string, seconds: [min, max], aerialMax: number, clone: boolean,
       variants(prep) -> Promise<{ key: string, ...data }[] | { none: string }>,
       plan(prep, variant, { chat, loadConfig, say }) -> Promise<Plan | { hold: string }> }`
    where `Plan = { items, hookText, picture?, overlay?, part?, coverKinds?, captionExtra? }`.
  - `FORMATS: Record<string, FormatModule>` in `formats/index.mjs`; names `episode`, `tape`,
    `footage`, `clock`, `twostories`, `file`, `update`, `series`, `camera`. `episode` wraps
    `makeReel` and is never built by `episode-clip.mjs`.
  - `statusLine(cands) -> Cand | null` (the last `status` candidate) and
    `endStatusFor(items, cands) -> string | null` (null when an item already carries the
    status sentence, else that sentence's text).
  - `makeClip(format, id, { key, force, plan, wait = true, say, busyWith }) -> Promise<{ ok, id, key, built?, held?, busy?, clean?, message }>`
    writes `studio/drafts/<id>/clips/<key>/` (`clip.mp4`, `upload.mp4`, `cover.jpg`,
    `cover-grid.jpg`, `caption.txt`, `sources.json`, `work/timeline.json`, `audit.md`) and
    upserts `ep.clips[]` by `key`: `{ key, format, part?, status: "building"|"built"|"held",
    dir, builtAt, seconds, hook, coverInfo, clone, audit, held?, material }`. One retry with
    the audit's hit sentences added to `clips/<key>/exclude.json`, as `makeReel` does.
  - CLI: `node automation/episode-clip.mjs <format> <id> [--key k] [--plan] [--force] [--json]`,
    `node automation/episode-clip.mjs --eligible <id> [--json]`.
  - `kickerOf(ep)` returns `ep.clipKicker` when set.

- [ ] **Step 1:** Write failing tests:
  - `endStatusFor returns the status sentence when no item carries it`: cands with n=40
    `status: true, text: "He has pleaded not guilty."`; items with `n: [3]`; expect that text.
  - `endStatusFor returns null when an item carries it`: items `n: [3, 40]`; expect null.
  - `kickerOf prefers clipKicker`: `kickerOf({ clipKicker: "The Idaho Four", caseTitle: "x", title: "y" })` is `"The Idaho Four"`.
  - `makeClip does not start while something renders`:
    `makeClip("series", <fixture id>, { wait: true, busyWith: () => "render.lock held by pid 1" })`
    resolves `{ ok: false, busy: /render.lock/ }`. (`makeClip` takes `busyWith` as an option
    defaulting to `idle.mjs`'s, so the test never touches the real lock.)
- [ ] **Step 2:** Run `npm run test:clips`. Expected: FAIL.
- [ ] **Step 3:** Implement `status.mjs`, `formats/index.mjs` (stubs for the formats later
  tasks fill: `variants` returns `{ none: "not built yet" }`), `episode-clip.mjs`, and the
  `kickerOf` change. `makeClip` passes `format.seconds` to the audit, `format.aerialMax` and
  `endStatusFor(...)` to `build`, and writes `caption.txt` like `writeCaption` with the
  format's `captionExtra` and a final line "AI-generated narration" when `format.clone`.
- [ ] **Step 4:** Set `clipKicker` in each of the 23 published drafts' `episode.json`, victims
  first (Idaho Four: "The Idaho Four: Madison Mogen, Kaylee Goncalves, Xana Kernodle, Ethan
  Chapin"; Miami: "The killing of Christian Obumseli"; and so on). Write the list into the
  commit message. Drafts are gitignored; also record the values in
  `automation/clip-kickers.json` (committed) and have `prepareEpisode` fill `ep.clipKicker`
  from it when the draft lacks one.
- [ ] **Step 5:** Run `npm run test:clips`. Expected: PASS. Run
  `node automation/episode-clip.mjs --eligible 2026-11-30-bryan-kohberger-and-the-moscow-idaho-murders`.
  Expected: every format listed with "not built yet".
- [ ] **Step 6:** `npm run test:undef`, commit: "Clips: driver, format registry, status rule, victims-first kickers".

## Phase 2: formats built from documents

### Task 4: Format 7, Series

**Files:**
- Create: `automation/reel-real/formats/series.mjs`
- Modify: `automation/reel-real/select.mjs` (export `ABOUT_THE_STORY`, `POINTS_BACK` are already used by `checkSelection`; add `checkSelection(sel, cands, { requireStatus = true })`), `automation/test-clips.mjs`

**Interfaces:**
- Consumes: `prepareEpisode`, `modelSelection`, `heuristicSelection`, `checkSelection`, `makeItems`.
- Produces: `splitParts(cands, parts: 2|3) -> Cand[][]` (supported candidates split into runs by
  script position, boundaries at equal thirds or halves of the script's sentence count, the
  status candidate always in the last run); format `series` with `seconds: [45, 62]`,
  `aerialMax: 1`, `clone: true`, variants `series-1`, `series-2`, `series-3` (or two), `part`
  "Part 1 of 3" etc.

- [ ] **Step 1:** Write failing tests:
  - `splitParts puts the status in the last part and uses no sentence twice`: 90 fixture
    cands, `status` on n=88; `splitParts(cands, 3)`: three arrays, n=88 only in the third,
    no n in two arrays.
  - `series falls back to two parts when a third cannot reach 85 words`: fixture where the
    middle third has 60 supported words; `variants` returns two keys.
  - `checkSelection with requireStatus false accepts a part without the status line`.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement. Each part's selection runs `modelSelection` (falling back to
  `heuristicSelection`) on that part's candidates only, then `checkSelection(sel, partCands,
  { requireStatus: part === last })`. Parts 1 and 2 get `endStatus` from Task 3. Overlay
  `part`, cover text prefixed with the part label, `captionExtra` names the other parts by
  number.
- [ ] **Step 4:** Run tests, expect PASS. Run `node automation/episode-clip.mjs series 2026-11-30-bryan-kohberger-and-the-moscow-idaho-murders --plan --json`.
  Expected: three parts, each 45 to 62 s, part 3 includes the status sentence.
- [ ] **Step 5:** When idle, build all three parts for that episode. Expected: three audits
  clean. Make a contact sheet of four stills per part (as in the session that wrote the
  spec) and look at it: no part opens on a line that points back.
- [ ] **Step 6:** Commit: "Clips: series format".

### Task 5: Format 3, Minute by minute

**Files:**
- Create: `automation/reel-real/formats/clock.mjs`, `automation/reel-real/times.mjs`
- Modify: `automation/reel-real/overlay.html` (render `clock`), `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `findTimes(words: [x0,y0,x1,y1,text][]) -> { from, to, text, minutes }[]`: times like
    "4:04 a.m.", "4:04 AM", "16:04", "1604 hours" on one page, `minutes` since midnight.
  - `timeline(documents) -> { doc, beats: { page, from, to, text, minutes }[] } | null`: the
    document with the most distinct times; beats in document order, duplicates of the same
    time dropped; null when fewer than 4.
  - Format `clock`: `seconds: [30, 52]`, `aerialMax: 1`, `clone: true`, one variant
    `clock-<docId>`. Items: the hook sentence, then per beat either a `voice` item (a script
    sentence containing that beat's time and supported by the document) or a `beat` item of
    2.2 s shortening by 0.15 s per beat to no less than 1.2 s, then the status sentence if the
    script has one. Picture: each beat's page with its time highlighted. Overlay `clock`
    shows the beat's time large.

- [ ] **Step 1:** Write failing tests:
  - `findTimes reads twelve- and twenty-four-hour times`: words for
    "at 4:04 a.m. and again at 1604 hours, then 4:17 AM"; expect texts
    `["4:04 a.m.", "1604 hours", "4:17 AM"]`, minutes `[244, 964, 257]`.
  - `findTimes ignores scores and verses`: "a 3:2 ratio", "John 3:16"; expect `[]`.
  - `timeline needs four distinct times`: a document with 3 distinct times returns null.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement `times.mjs`, `clock.mjs` and the overlay's `clock` element (large
  monospaced time, top third, ticks forward between beats).
- [ ] **Step 4:** Run tests, expect PASS. `--plan` on Kohberger (the affidavit's 4:00 to 4:25 a.m.
  span) and Delphi. Expected: at least 4 beats each.
- [ ] **Step 5:** When idle, build Kohberger's clock clip. Expected: audit clean, 30 to 52 s,
  no more than one aerial. Look at the stills.
- [ ] **Step 6:** Commit: "Clips: minute-by-minute format".

### Task 6: Format 4, Two stories

**Files:**
- Create: `automation/reel-real/formats/twostories.mjs`
- Modify: `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `statementSides(cands) -> Cand[]`: sentences matching
    `/\b(told (police|investigators|detectives|officers|reporters)|said (he|she|they)|claimed|insisted|denied|maintained)\b/i` with document material.
  - `pairs(cands) -> { said: Cand, shows: Cand }[]`: each statement paired with a later
    sentence within 8 sentences that has document material from a page different from the
    statement's, and matches `/\b(but|however|records?|data|showed|found|evidence|in fact|actually)\b/i`.
  - `fairEnough(pair, cands) -> string | null`: null when the episode's status sentence
    matches `/\b(convicted|pleaded guilty|pled guilty|guilty plea|found guilty|sentenced)\b/i`;
    otherwise the `shows` sentence must match the `ATTRIBUTED` pattern exported from
    `cover.mjs`, else a reason.
  - Format `twostories`: `seconds: [30, 52]`, `aerialMax: 0`, `clone: true`, variant key
    `twostories-<said.n>-<shows.n>`. Items: hook, `said`, `shows`, status. Picture: `split`
    with top = the `said` document line, bottom = the `shows` line; overlay `split` labels
    "What was said" and "What the record shows". When there are several pairs the model picks
    one; the pick is checked by `pairs` and `fairEnough`.

- [ ] **Step 1:** Write failing tests:
  - `pairs finds a statement and what the record shows`: fixture with n=10 "Watts told
    investigators his wife had left with the girls." (doc p2) and n=14 "But phone records
    showed her phone never left the house." (doc p5); expect one pair (10, 14).
  - `fairEnough refuses an unattributed record side when nobody is convicted`: status
    "He has pleaded not guilty."; shows "His car was at the house."; expect a reason string.
  - `fairEnough accepts the same pair after a guilty plea`.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run tests, expect PASS. `--eligible` on Watts, Laci Peterson and Petito.
  Expected: at least one of them has a pair; the others say why not.
- [ ] **Step 5:** When idle, build one. Expected: audit clean; stills show the split with both
  credits.
- [ ] **Step 6:** Commit: "Clips: two-stories format".

### Task 7: Format 5, The file, opened

**Files:**
- Create: `automation/reel-real/formats/file.mjs`
- Modify: `automation/reel-real/docs.py` (new `interest` command), `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `docs.py interest <pdf> <outdir> <pages>` prints JSON `[{ page, redaction, ink, words, score }]`:
    `redaction` = share of the page in solid black rectangles wider than 60 px, `ink` = share
    of dark pixels outside OCR word boxes (stamps, handwriting), `score = 3*redaction + 2*ink + 0.2*(page === 1)`.
  - `archiveFiles(material) -> Document[]`: documents from `vault.fbi.gov`, `archives.gov`,
    `catalog.archives.gov` with 5 or more pages.
  - Format `file`: `seconds: [30, 52]`, `aerialMax: 0`, `clone: true`, variant
    `file-<docId>`. Items: hook, the script sentences matched to that document, status.
    Picture: `page` shots of the cover sheet and the highest-scoring pages in file order,
    2 to 3 s each, joined with ffmpeg `xfade=transition=slideleft:duration=0.35`; the page
    carrying the narrated line shows its highlight.

- [ ] **Step 1:** Write failing tests:
  - `archiveFiles keeps vault and archives files of five pages or more`: three fixture
    documents (vault 12 pages, archives 3 pages, a court PDF 20 pages); expect only the first.
  - `file variants say why when there is no archive file`: `{ none: /no FBI Vault or National Archives file/ }`.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement. For the back catalog, Task 14 adds Vault files to
  `reel-real/material-add.json` for Zodiac, Ted Bundy, BTK and the Golden State Killer.
- [ ] **Step 4:** Run tests, expect PASS. Add the Zodiac Vault file to that episode's
  `material-add.json` and run `--plan` on `the-zodiac-ciphers`'s draft. Expected: a page list
  with redaction or ink scores above zero.
- [ ] **Step 5:** When idle, build it. Expected: audit clean, page turns visible in stills.
- [ ] **Step 6:** Commit: "Clips: file-opened format".

## Phase 3: footage

### Task 8: Official channels and the footage hunt

**Files:**
- Create: `automation/reel-real/channels.mjs`, `automation/footage-hunt.mjs`
- Modify: `automation/footage.mjs` (export `addSource`, `findInCaptions`, `cutClip` from its
  CLI code; record `kind` and `faces` per clip), `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `OFFICIAL_CHANNELS: Record<channelUrl, { office: string, linkedFrom: string, checked: "YYYY-MM-DD" }>`
    in `channels.mjs`, and `officialChannel(channelUrl) -> { ok, office } `.
  - Library clip fields added: `kind: "bodycam"|"dashcam"|"interview"|"recording"|"court"|"press"`,
    `faces: "blur"|"keep"`, `distress: boolean`, `child: boolean`, `uncharged: boolean`.
    `keep` only when every face in it is an on-duty official, a court officer or the accused
    named in the release; default `blur`.
  - `node automation/footage-hunt.mjs <episode-id> [--plan]`: for each accepted channel of the
    agencies `research.md` names, list the channel's uploads with yt-dlp (metadata only),
    keep titles that name the case, `--add` them at the channel's tier, ask the model for in
    and out points from the captions (`{ in, out, kind, why }`, 4 to 40 s), drop picks marked
    `distress`, `child` or `uncharged`, and `--clip` the rest. Never touches a channel that
    is not in `OFFICIAL_CHANNELS`.

- [ ] **Step 1:** Write failing tests:
  - `officialChannel refuses a channel nobody recorded`.
  - `the hunt drops distress, child and uncharged picks`: run its pure `keepPick(pick)` on
    four fixtures; expect only the plain one kept.
  - `a new clip defaults to faces blur`.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run tests, expect PASS.
- [ ] **Step 5:** A Claude session (this one) reads each agency's own site for the published
  episodes and records the channels it links in `OFFICIAL_CHANNELS` with the linking page.
  Refuse a channel or page whose text restricts reuse, as `allowlist.mjs` does. Commit the
  list.
- [ ] **Step 6:** Commit: "Footage: official channels and the hunt".

### Task 9: Captions of real recordings and face blurring

**Files:**
- Create: `automation/reel-real/recording-captions.mjs`, `automation/reel-real/faces.py`
- Modify: `automation/reel-real/shots.mjs` (footage shots blur when `faces === "blur"`), `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `captionRecording(file, start, end, { transcript = null }) -> Promise<{ ok, words: {w, t}[], why? }>`:
    with an agency `transcript`, its words timed by alignment to one ASR pass; otherwise
    medium.en and large-v3-turbo passes, `agree(a, b)` per word.
  - `agree(wordsA, wordsB) -> { ok, words, why }`: case and punctuation ignored; a
    disagreement on a capitalised word, a number, or a negation (`not`, `never`, `no`,
    `didn't` and other n't forms) fails the piece; other single-word disagreements become
    `[inaudible]`.
  - `privateSpans(words) -> { from, to, why }[]`: a street address (a number followed within
    four words by a street word such as Street, Road, Avenue, Drive, Lane, Court, Way,
    Boulevard) or a phone number (seven or ten digits, spoken or written). `build` mutes
    those spans in an `audio` item (a 1 kHz tone at -20 dB) and the caption shows
    `[address removed]` or `[number removed]`.
  - `faces.py blur <in.mp4> <out.mp4>`: OpenCV `FaceDetectorYN` (YuNet ONNX from the
    `opencv/opencv_zoo` GitHub repository, pinned by SHA-256 in the script, stored under
    `~/.cache/crimetime/`), every detected face gaussian-blurred with a 30 percent margin,
    detections carried 6 frames either side so a missed frame does not flash a face. Exit 2
    if the model is missing; the footage format then holds.

- [ ] **Step 1:** Write failing tests:
  - `agree ignores case and punctuation`: `["Hello,", "officer."]` vs `["hello", "Officer"]` ok.
  - `agree fails on a name`: "Gabby" vs "Gabe" -> `ok: false`, why mentions the word.
  - `agree fails on a negation`: "did" vs "didn't" -> `ok: false`.
  - `agree marks a plain word inaudible`: "the car" vs "a car" -> ok, first word `[inaudible]`.
  - `privateSpans finds an address and a phone number`: words of "she lives at 1122 King Road
    call 208 555 0134"; two spans, reasons "address" and "phone".
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement. Download the YuNet model once, verify its SHA-256, record the
  hash in `faces.py`.
- [ ] **Step 4:** Run tests, expect PASS. Run `faces.py blur` on a press-conference clip from
  `studio/footage/golden-state-killer/clips/`; look at three frames. Expected: faces blurred.
- [ ] **Step 5:** Commit: "Footage: two-pass captions and face blurring".

### Task 10: Format 1, The tape

**Files:**
- Create: `automation/reel-real/formats/tape.mjs`
- Modify: `automation/reel-real/overlay.html` (`bigWave`, `labels`), `automation/test-clips.mjs`

**Interfaces:**
- Produces: format `tape`, `seconds: [20, 52]`, `aerialMax: 0`, `clone: true`, variant
  `tape-<clipId>` for each library clip of `kind: "recording"` (and any audio from `material`
  at agency or court tier) of 10 s or more whose `captionRecording` is ok. Items: a `voice`
  item (the script sentence that best names who, where and when, by `matchFootage` score),
  the recording as an `audio` item with `capWords` from `captionRecording`, a closing `voice`
  item (status, or the sentence after the one that quotes the recording). The recording is at
  least 60 percent of the running time; if not, the opening sentence is dropped first. Picture:
  `dark` shots; overlay `bigWave` and a label "Released recording: <office>, <date>" and,
  when captions came from two passes, "Captions transcribed from the recording".

- [ ] **Step 1:** Write failing tests:
  - `the tape is at least 60 percent recording`: fixture with an 8 s recording and two 6 s
    sentences; `plan` returns items without the opening sentence.
  - `no tape from a recording whose captions fail`: `variants` excludes it with the reason.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run tests, expect PASS. After Task 14's hunt has run for Delphi, `--plan` on
  Delphi. Expected: a variant on the Indiana State Police audio.
- [ ] **Step 5:** When idle, build it. Expected: audit clean; recording not word-checked and
  noted so in `audit.md`.
- [ ] **Step 6:** Commit: "Clips: tape format".

### Task 11: Format 2, The footage

**Files:**
- Create: `automation/reel-real/formats/footage.mjs`
- Modify: `automation/test-clips.mjs`

**Interfaces:**
- Produces: format `footage`, `seconds: [30, 60]`, `aerialMax: 0`, `clone: true`, variant
  `footage-<sourceId>` per library source with 2 or more video clips at agency or court tier.
  Clips ranked `bodycam`, `dashcam`, `interview`, `court`, `press`; `press` used only when
  nothing else exists. Items: hook `voice` item over the first piece, 3 or 4 `audio` items
  from the video's own sound (4 to 12 s each, `capWords` from `captionRecording`), a closing
  `voice` item (status when the script has one). Picture: each piece's own footage, blurred
  per `faces`.

- [ ] **Step 1:** Write failing tests:
  - `press conferences only when nothing else`: a source with one press and two bodycam clips
    yields bodycam pieces only.
  - `no narration over people talking`: every `audio` item in the plan has no `voice` item
    overlapping it in time.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run tests, expect PASS. After the hunt has run for Petito, `--plan` on Petito.
- [ ] **Step 5:** When idle, build it. Expected: audit clean, faces blurred in stills, credit
  on every shot.
- [ ] **Step 6:** Commit: "Clips: footage format".

## Phase 4: updates and Cory on camera

### Task 12: Format 6, The update

**Files:**
- Create: `automation/reel-real/formats/update.mjs`, `automation/voice-line.mjs`
- Modify: `automation/episode-repair.mjs` (use `voiceLine`'s clone call instead of its inline one, no behaviour change), `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `voiceLine(ep, text, outWav, { seed }) -> Promise<{ file, heard }>` in `voice-line.mjs`:
    the same `tts_clone.py` call `episode-repair.mjs` makes (reference, exaggeration, cfg from
    `ep.voice`), then `asr_words.py` on the result. Waits on `busyWith()` and holds the lock.
  - `approvedUpdates(sinceIso) -> Promise<Row[]>` reading
    `cts_case_updates?select=id,case_slug,happened_on,title,summary,url,approved_at&status=eq.approved&approved_at=gte.<since>`
    through `community/lib.js`'s `sb`.
  - Format `update`: `seconds: [15, 27]`, `aerialMax: 1`, `clone: true`, variant
    `update-<row.id>` when the row is approved, `happened_on` is within 7 days, and a
    published draft has `caseSlug === row.case_slug`. The sentence voiced is `row.summary`
    (or `row.title` when the summary is empty). It is audited with `compareWords` and the
    confirm pass; a confirmed finding re-voices on the next seed, up to 3 seeds, then holds.
    Picture: the update's source as a document when `officialSource(row.url).ok`, else the
    episode's strongest document. Overlay label: the date of `happened_on` large.
  - CLI `node automation/episode-clip.mjs --updates [--json]`: builds every eligible update
    variant not built yet and calls `insertUpdate` (Task 14) for each, at most two a week.
    The daily posting task runs it first.

- [ ] **Step 1:** Write failing tests:
  - `an update older than 7 days is not eligible`.
  - `a news URL is never shown`: row with `url: "https://www.cnn.com/x"`; the plan's picture
    uses the episode's document, not the URL.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement. Run `npm run test:audio` and `npm run test:undef`. Expected: PASS,
  so the `episode-repair.mjs` refactor changed nothing it is tested on.
- [ ] **Step 4:** Run tests, expect PASS. Run `--eligible` across published drafts. Expected:
  any update approved in the last 7 days is listed.
- [ ] **Step 5:** When idle and an eligible update exists, build it. Expected: audit clean.
- [ ] **Step 6:** Commit: "Clips: update format and voiceLine".

### Task 13: Format 8, On camera

**Files:**
- Create: `automation/reel-real/formats/camera.mjs`
- Modify: `automation/notify-cory.mjs` (add `notifyCoryPhoto(file, caption)`), `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `cameraScript(prep) -> { sentences: Cand[], page: { doc, page, from, to } }`: three to five
    script sentences, the strangest detail first (the series part 1 hook when there is one),
    the status sentence last.
  - Format `camera`: `seconds: [20, 42]`, `aerialMax: 0`, `clone: false`, variant
    `camera-<file basename>` for each video in `studio/oncamera/<id>/`. Items: one `camera`
    item per sentence, located in his recording by aligning one ASR pass to the sentences.
    A sentence whose words differ from the script in a name, number or negation (`agree`
    from Task 9) holds the clip; restarts and filler between sentences are cut out. Picture:
    `camera` shots with the document page below.
  - `notifyCoryPhoto(file, caption)` over the same relay route as `notifyCory`; if the relay
    has no photo route, it sends the caption and the page's public URL on the site instead.

- [ ] **Step 1:** Find how a video Cory sends from his phone reaches this PC. Read
  `notify-cory.mjs`, the cortex-relay skill and the relay inbox for attachment support.
  Use whichever existing route puts the file in `studio/oncamera/<id>/` with Cory doing no
  more than replying. If none exists, stop this task, tell Cory in one Telegram line what is
  missing, and leave the format's `variants` returning `{ none: "no route for Cory's video yet" }`.
- [ ] **Step 2:** Write failing tests:
  - `cameraScript ends on the status sentence and opens on a cold-reading line`.
  - `a changed number in Cory's reading holds the clip`: script "four people", heard "five
    people"; expect `{ hold: /five/ }`.
- [ ] **Step 3:** Run, expect FAIL. Implement. Run, expect PASS.
- [ ] **Step 4:** Add the Monday message to `episode-weekly.mjs` after publish: the sentences
  and the page, via `notifyCory` and `notifyCoryPhoto`.
- [ ] **Step 5:** Commit: "Clips: on-camera format".

## Phase 5: the queue, the weekly build and posting

### Task 14: Queue and rotation

**Files:**
- Create: `automation/clips-plan.mjs`, `automation/clips-queue.json`
- Modify: `automation/test-clips.mjs`

**Interfaces:**
- Produces:
  - `slotsFrom(dateIso: "YYYY-MM-DD", days: number) -> { date, at }[]` with `at` the UTC
    instant of 18:00 America/Chicago on that date.
  - `planSlots(queue, pool, { today, views }) -> queue`: fills empty slots for the next 14
    days from `pool` (built and `clipReady` clips) by the spec's rules: no format two days
    running, no format more than twice in any 7 days, no case two days running; the newest
    episode's series on Monday, Wednesday and Friday of the week after it publishes; back
    catalog ordered by `views[caseSlug]` then formats the case has not had; the same material
    never the centre of two clips; neighbouring slots never share both cover kind and cover
    style (`coverInfo.kind`, `coverInfo.style`); an unfillable day `skipped`. The pool
    includes episode reels (`format: "episode"`, `reelReal` built and ready) that have not
    been posted to TikTok (`ep.reelReal.postedTikTok` unset).
  - `staleCases(updates, corrections, episodes) -> Set<caseSlug>` and their queued clips set
    `held` with the reason.
  - `insertUpdate(queue, clip, today) -> queue`: the update takes tomorrow; everything after
    moves back one day.
  - `writeQueue(file, mutate: (q) => q)`: re-reads the file, applies `mutate`, writes to a temp
    file and renames, so a concurrent writer's slots survive.
  - `views` read from `automation/clips-views.json` (committed; refreshed by the posting task).
  - CLI: `node automation/clips-plan.mjs [--today YYYY-MM-DD] [--json]` prints the 14 days.

- [ ] **Step 1:** Write failing tests:
  - `slots land at 18:00 Chicago across the DST change`: `slotsFrom("2026-03-07", 3)`;
    `at` values `2026-03-08T00:00:00Z`, `2026-03-08T23:00:00Z`, `2026-03-09T23:00:00Z`.
  - `no format two days running and no case two days running` over a 14-day plan from a
    fixture pool of 30 clips.
  - `series parts go Monday, Wednesday, Friday`.
  - `neighbours never share cover kind and style`: pool where half the clips have
    `{ kind: "document", style: "top" }`; no two adjacent slots both have it.
  - `a day with nothing eligible is skipped, never filled with a repeat`.
  - `writeQueue keeps a slot another writer changed`: write slot A `posted` through one call
    while another call marks slot B `held`; both survive.
  - `a stale case's clips are held`: update approved after the episode with status text
    "sentenced"; its queued clips go `held`.
  - `an update pushes the queue back one day`.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run tests, expect PASS. Seed `clips-views.json` with the 2026-12-13 table
  from the spec.
- [ ] **Step 5:** Commit: "Clips: queue and rotation".

### Task 15: The weekly build and the Monday message

**Files:**
- Modify: `automation/episode-weekly.mjs` (after the reel step), `automation/test-clips.mjs`

**Interfaces:**
- Consumes: `makeClip`, `FORMATS`, `planSlots`, `writeQueue`, `footage-hunt.mjs`.
- Produces: `buildWeek({ today, say }) -> Promise<{ built, held, skipped, queue }>`: runs the
  footage hunt for the new episode (accepted channels only), builds every eligible variant
  the next 14 days need (newest episode first, then back catalog by `views`), waiting on
  `busyWith()` between builds, then `planSlots` and `writeQueue`. The Monday Telegram
  message lists the 7 slots (date, format, case), anything held with its reason, and a line
  when fewer than 10 days are queued.

- [ ] **Step 1:** Write the failing test `buildWeek stops building when a render starts`: stub
  `busyWith` to return a pid after the first build; expect one build and the rest deferred.
- [ ] **Step 2:** Run, expect FAIL. Implement. Run, expect PASS.
- [ ] **Step 3:** Run `node automation/episode-weekly.mjs --clips-only --dry` (add the flag:
  only `buildWeek`, no episode work, `--dry` builds nothing and prints the plan). Expected:
  a 14-day plan.
- [ ] **Step 4:** Commit: "Clips: weekly build and Monday message".

### Task 16: Posting helpers and the daily task

**Files:**
- Create: `automation/clips-post.mjs`, `automation/cron/clips-post-task.md` (the scheduled
  task's prompt, committed)
- Modify: `automation/STUDIO.md` (new section "Short clips"), `CLAUDE.md` (one rule line),
  `automation/cron/README.md` (the new job's owner)

**Interfaces:**
- Produces:
  - `node automation/clips-post.mjs today [--json]` prints today's slot (and any missed
    Instagram slot first): `{ date, key, episodeId, upload, cover, caption, aiLabel, ready, reason }`,
    with `ready` from `clipReady`. Exit 2 when nothing is ready.
  - `node automation/clips-post.mjs mark <date> --tiktok <url|failed:reason> --instagram <url|failed:reason>`
    via `writeQueue`.
  - `node automation/clips-post.mjs views --json <file>` writes `clips-views.json` from a JSON
    the task scraped from TikTok Studio.
  - The task prompt, in order: run `episode-clip.mjs --updates` (it waits on renders and
    builds nothing when none are eligible); run `clips-post.mjs today`; TikTok in Chrome: check the active
    handle with `fetch('/passport/web/account/info/')` is `crimetimesnacks` (otherwise stop and
    `notifyCory`, never switch), upload `upload` at tiktok.com/tiktokstudio/upload, caption,
    "AI-generated content" on when `aiLabel`, Post, screenshot for the "Video published"
    toast, check Studio's post list before any retry; Instagram in Chrome: make the window
    visible, check the active profile (instagram-profiles skill), post the reel with its cover
    and caption; `mark`; on Monday also read TikTok Studio's view counts and run `views`.
    No emojis. Never post a clip `today` did not mark `ready`.

- [ ] **Step 1:** Write failing tests for `clips-post.mjs today`: a fixture queue whose slot's
  clip fails `clipReady` returns `ready: false` with the reason; a missed Instagram slot from
  yesterday is returned before today's.
- [ ] **Step 2:** Run, expect FAIL. Implement. Run, expect PASS.
- [ ] **Step 3:** Write the STUDIO.md section (what each format is, the gates, the queue, the
  daily task, how to build one clip by hand) and the CLAUDE.md rule line.
- [ ] **Step 4:** Create the scheduled task with the scheduled-tasks tool: daily 17:30
  America/Chicago, prompt from `cron/clips-post-task.md`, working directory the main checkout.
- [ ] **Step 5:** Commit: "Clips: posting helpers, daily task, docs".

### Task 17: Back catalog and first two weeks

**Files:**
- Modify: `automation/reel-real/channels.mjs`, drafts' `reel-real/material-add.json`, `automation/studio/footage/<case>/sources.json`, `automation/clips-queue.json`

- [ ] **Step 1:** Run `footage-hunt.mjs` for every published episode (accepted channels only),
  one at a time, when idle.
- [ ] **Step 2:** Add the Vault files for Zodiac, Ted Bundy, BTK and the Golden State Killer to
  their drafts' `material-add.json`.
- [ ] **Step 2b:** Read the @crimetimesnacks post list in TikTok Studio and set
  `reelReal.postedTikTok` (date) on every episode whose reel is already up, so the rotation
  does not post those reels again.
- [ ] **Step 3:** `node automation/episode-clip.mjs --eligible <id>` for all 23; keep the output
  in the session notes.
- [ ] **Step 4:** Run `buildWeek` for 14 days. Expected: at least 10 days filled, every format
  except `camera` represented at least once if eligible material exists.
- [ ] **Step 5:** Contact sheet of every built clip's cover in queue order; check that no two
  neighbours share a format or a cover kind and colour.
- [ ] **Step 6:** `npm test`, `npm run test:undef`, `npm run test:reel`, `npm run test:clips`.
  Merge the branch to main when no render or audit is running, push, update the ledger,
  tell Cory on Telegram what is queued.
