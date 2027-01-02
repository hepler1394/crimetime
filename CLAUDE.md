# CrimeTimeSnacks (crimetime)

Static true-crime podcast site at https://www.crimetimesnacks.com (Vercel, this
repo, push to main deploys) plus the automation that runs the show. Read
`automation/STUDIO.md` before touching anything under `automation/` or
`studio-shell/`; it is the source of truth for the podcast studio.

## What runs where

- Site pages are generated: edit `automation/*.json` and the `automation/build-*.mjs`
  generators, then `node automation/build-all.mjs`. Never hand-edit generated HTML.
- The podcast studio is local only: `npm run studio` (http://127.0.0.1:4177) or
  the desktop shell `cd studio-shell && npm start`. It runs the pipeline scripts
  `automation/episode-*.mjs` and writes into `automation/studio/drafts/<id>/`
  (gitignored). Publishing copies the finished files into `/audio`,
  `/images/episodes`, `automation/transcripts` and `automation/studio-episodes.json`.
- The RSS feed is `feed.xml` on this site (self-hosted since 2026-09-05; Spotify
  and Apple follow it). `automation/feed-mode.json` keeps `import-feed.mjs` off
  the old Anchor feed. Do not point anything back at Anchor or at crimetime.vercel.app.
- Community (follow a case by email, weekly digest) lives in `api/community/*`
  (Vercel functions) and Supabase tables prefixed `cts_`; schema in
  `automation/community/schema.sql`. Env: `automation/.env.community` locally
  (gitignored), the Vercel project, and GitHub Actions secrets.
- Schedules: Windows tasks "CTS Content Tue/Fri" (content run), "CTS Episode
  Draft" (Mon 08:00, the weekly episode), and GitHub Actions `sync.yml` every 6 h.
  One owner per job; see `automation/cron/README.md`.

## Rules

- Episodes are twenty minutes minimum, in Cory's cloned voice. Publishing is
  automatic and the gate is `automation/episode-verify.mjs`, not a human tick:
  every claim on an episode's fact list must be carried by that episode's own
  `research.md`, or it does not go out. Anything held blocks the publish and lands
  in the draft's `fact-check.md` and in Cory's Telegram. Changed 2026-09-11 at
  Cory's instruction; the manual gate meant finished episodes sat for weeks, which
  was slower rather than safer. A clean gate run means nothing is unsupported, not
  that the episode is right - it cannot see a claim that the notes support but that
  contradicts another line in the same script.
- Always audit the audio. Cory, 2026-09-18, in those words, after the Petito episode had been
  live for six days saying "Capra One" for Capital One and stuttering a word the script never
  had. The fact gate reads text; `automation/episode-audit.mjs` listens: levels on the mp3,
  then a word-level diff of a faster-whisper medium.en transcript of the dry voice against the
  script. `episode-repair.mjs` re-voices only the flagged paragraphs on another seed, checks
  each one, and swaps it in with `episode-splice.mjs` on the silent gaps between paragraphs.
  `episode-publish.mjs` refuses a render that has not been audited clean since it was made.
  This covers re-renders, splices, trailers and reels too. Read the whole script before a
  five-hour render. Never run the audit while a clone render is running; both want every core.
- A HOLD has to mean something, so the audit hears everything twice. Changed 2026-09-21, after
  it held two finished episodes on ten findings and every one was the transcriber rather than
  the render: homophones ("Knight" written "night"), elision ("because" heard as "cause"), and
  words at confidence 0.00 to 0.16 hallucinated at paragraph edges. `audio-phonetics.mjs`
  compares sounds rather than letters, and anything still standing is cut out of `voice.wav`
  and transcribed on its own by `audio-confirm.mjs`; a finding has to come back as itself or it
  is recorded as unstable and not held. What a second listen threw out is written down, never
  suppressed silently. Levels, length, a confirmed word finding, a splice seam over 3 dB and a
  script past `script-repeats.mjs`'s "edit before voicing" line hold an episode. Pace and flat
  delivery do not: those are judgements, and Gilgo's slowest paragraph by far is the eight
  victims' names read one at a time. A clean audit still means nothing was caught, not that a
  person would find nothing - it cannot hear a wrong vowel.
- The audit cuts `digest.mp3`, 60 to 90 seconds of the places it is least sure about, worst
  first, with `digest.md` giving each one's time in the real episode. Build it with crossfades
  and windows cut on pauses the clone actually left: on 2026-09-20 a montage with hard ffmpeg
  boundaries went to Cory and he reported "lots of cut out of pauses", which was the montage
  and not the episode. A hard-cut digest manufactures the artifact it exists to detect.
- Case updates publish themselves the same way. The gate is
  `automation/community/update-gate.mjs`, run by `case-watch.mjs`: an update goes onto
  the case page and into the Sunday digest only when its article was read, every name
  and number in it is in that article, and the sentence the model quotes as support is
  actually on the page. A case whose title names nobody lists its people in `CASE_NAMES` there, and the update and
  its article must each name one of them (2027-01-02: "The Miami Apartment Stabbing" had published an
  unrelated Miami stabbing). Held ones stay pending with the reason in `gate_note`, in the
  studio's Community panel and in Cory's Telegram. Changed 2026-09-13 at Cory's
  instruction; the human queue never approved a single update. The digest only mails
  updates dated within 45 days.
- No emojis anywhere. Plain, specific, factual writing; `automation/voice.md` is
  the voice. Presumption of innocence in every script.
- Secrets never go in the repo: keys live in env vars, `automation/config.json`
  and `automation/.env.community` (both gitignored).
- Scheduled-task wrappers in `automation/cron/*.ps1` must run native commands via
  `cmd /c ... >> log 2>&1`; Windows PowerShell 5.1 turns stderr into fatal errors otherwise.
- The public transcript of a synthesized episode is the script, timed to the recording,
  never a transcriber's guess (`automation/script-transcript.mjs`). Changed 2026-09-24 after an
  outside audit found the Murdaugh page saying "Maggie Murdoff", "Eilinton", "28.6" for .286 and
  "10,006 p.m.": all faster-whisper small mishearing a fact-checked script, labelled as the
  script. `episode-voice.mjs` and `episode-splice.mjs` build transcripts from the script now,
  `episode-publish.mjs` rebuilds one that is not, and `episode-transcript.mjs` redoes a draft.
  Only Cory's own recordings, which have no script, are transcribed (`transcript-legacy.mjs`,
  medium.en primed with the case's names), and their pages say so.
- Nothing on the site claims what it cannot show. No cadence claim over a feed with a gap in
  it, no rating built on one review, no prices over a store that does not exist, no writer's
  brief (`cases.json` `angle`) on a public page: a case whose brief is an instruction carries a
  `summary`. Corrections go in `automation/corrections.json`, which renders `/corrections.html`.
- A held episode is retried, not left. Changed 2026-11-21: the Monday job had drafted and voiced an
  episode every week since October and published none of them on its own; two finished episodes
  sat for one and two weeks, one on a single misheard word and one on a name the comparer could
  never pass ("JonBenet" heard as "John Benet"). `episode-weekly.mjs` now re-runs the fact gate
  after the repetition cut, does up to three audit and repair rounds, starts each run by giving
  recent held drafts another go at both gates (`--retry-only`), and exits 3 (logged EPISODE HELD)
  when it built something it could not publish. A repair marks the render `partial` until
  `episode-audit.mjs` has listened to the whole spliced file, and publish refuses a partial one.
  A claim the gate still holds needs its sentence rewritten and re-voiced with
  `episode-repair.mjs --edits`; that stays an edit, never a tick.
- A correction to a published episode is judged on the paragraphs it changed. Cory, 2026-11-21,
  asked whether a correction should publish when only its changed paragraphs pass the strict
  check: "Yes, changed parts only". Gemini's credit ran out that night, Claude took over the
  fact check (`automation/llm.mjs` reads the Anthropic key in place from
  the-baseline/.env.local), and it is stricter: 46 of 273 claims held in a script Gemini had
  passed whole, many of them invented colour ("she waited for hours"). Held to the whole
  script, no correction could replace a live recording, the Murdaugh one that says he is
  presumed innocent included. `episode-delta-check.mjs` checks every paragraph that is not word
  for word in the published transcript, and `episode-publish.mjs --replace-audio` accepts
  that result only for exactly the script it was run on. A new episode still needs every
  claim on its list; nothing about this applies to one.
- A replaced recording gets a line in `automation/corrections.json` the day it goes out, not
  before. Corrected audio is published with `episode-publish.mjs <id> --replace-audio --push`.
- One page per case. `automation/case-canon.mjs` names each subject's surviving slug and its
  aliases; the build folds every alias's approved updates onto the survivor and
  `build-redirects.mjs` writes the 301s into `vercel.json`. Add a new duplicate there, never as a
  second page.
- The site is measured: the Vercel Web Analytics tag is in `automation/shell.mjs`
  (`ANALYTICS_SRC`) and feed enclosures go through OP3 (`ENCLOSURE_PREFIX` in
  `automation/build-feed.mjs`; download numbers are public at op3.dev). `privacy.html` says both.
  After a deploy that adds pages, `node automation/indexnow.mjs --submit`.
- The fact check always has a model. `automation/llm.mjs` tries gemini, deepseek, anthropic,
  claude-cli, openai, local, in that order. `claude-cli` is the Claude Code CLI Cory is signed in
  to (`claude -p`, no tools, no MCP), so it bills to his Claude subscription and not to a key.
  Added 2026-11-22: Gemini's prepaid credit ran out on 11-21, the Anthropic key shared with
  the-baseline hit its monthly usage limit at 02:36 the next morning (strict fact checks send the
  whole research file with every chapter), and nine overnight corrections stopped with no checker.
- One clone render or audio audit at a time on this PC. The scheduled weekly job waits
  (`waitForIdle` in `episode-weekly.mjs`) while a clone, voice, audit or repair step is running,
  or while `automation/studio/render.lock` holds a live pid. A queue of renders started by hand
  writes that lock for its whole life.
- A rewritten script goes back to `status: "scripted"` and through the ordinary line with
  `node automation/episode-weekly.mjs --draft <id>`: claim list, gate, length, repetition, voice,
  audit and repair, art, kit, publish. A call to action for the site ("follow this case at
  crimetimesnacks.com") is not in any research file, so the gate holds it; leave it out of scripts.
- The audit's second listen is large-v3-turbo, not medium.en again (2026-12-03). Two medium.en
  passes share one set of habits: it wrote the voiced "Gonsalvez" as "Gonzalez" both times and held
  Kohberger, where turbo heard "Gonsalves" in six of seven paragraphs and agreed only where the
  clone really said "Consalves". The model is converted locally to
  `~/.cache/crimetime/faster-whisper-large-v3-turbo` (`ct2-transformers-converter --model
  openai/whisper-large-v3-turbo --quantization int8`); without it the confirm pass falls back to
  medium.en. Repairs render on new seeds each round (`episode-repair.mjs --seed-base`): fixed seeds
  gave back the same takes run after run. A spliced paragraph is levelled to its neighbours, not to
  the take it replaces, or a loud paragraph keeps its seam through every repair. A repair take that
  medium.en refuses is heard again by turbo and kept only if turbo's transcript is clean (2026-12-16:
  Kohberger's corrected 1:56 a.m. line failed six takes on "Gonzalez" before that).
- Every number in the audio is judged by its value (2026-12-15). The clone read every clock time in the
  thousands ("8:30 p.m." as "eight thousand thirty") in every live episode, and the audit let it through
  because a difference that was only numbers counted as spelling. `pronounce.mjs` now says times as words (with seconds too: "11:55:42 a.m." is "eleven fifty-five a.m. and
  forty-two seconds", 2026-12-16, after Kohberger held three repairs running on that line);
  `audio-compare.mjs` holds a time read in the thousands, a different year, and any number whose value
  differs ("1,600 names" voiced "600", unit "2201" as "2001"), while "1,600", "sixteen hundred" and a
  transcriber's "1 600" still agree. Cory, that night: "i can never ever ever have a bad podcast again".
  A decimal keeps its point (2026-12-16): the comparer had dropped it with the punctuation, so "$5.32
  million" heard as "$532 million" passed as the same digits (found in Bradley). Decimals are voiced in
  words ("five point three two"); "6.5" heard "65" is held, while "6 .5", "six point five" and a
  transcriber's "2 .13pm" for 2:13 p.m. still agree. Money with cents and ".22-caliber" are left as written. The
  "dollars" a transcriber's "$" stands for is not a word the clone said when the script has none: Bradley held three good
  takes of "he'd lost 5.1 million", heard "$5 .1 million" (2026-12-16).
- The repetition cut cleans up after itself (2026-12-23). `episode-revise.mjs --repeats` mends sentences left pointing at
  nothing (`script-orphans.mjs`) and removes runs of stranded lines from a scene already told (`script-leftovers.mjs`).
  Both came from reading all 25 live scripts start to finish, after neither gate had seen either fault: every claim in
  them was in the notes and every word was voiced correctly. Before a paragraph is cut by hand, check that each fact in
  it is told somewhere else.
- The weekly job asks the fact gate again once the audio is clean and publishes on that verdict,
  never on the one from before the render (2026-12-02: Petito was voiced for hours on a stale hold).
- The weekly reel is real material or nothing (2026-12-09, Cory: "Yes, every episode"). `episode-reel-real.mjs`
  builds it from the episode's own released footage, court documents and places (an allowlist of
  government and court hosts in `reel-real/allowlist.mjs`, never a news broadcast or a page that
  restricts reuse), narration cut from the audited voice, a cover from its own material that
  differs from its grid neighbours. Nothing posts it until `reel-audit.mjs` has passed it since it
  was built (`reel-real/gate.mjs`); without enough material it is held, never replaced by photos
  or anything generated. See STUDIO.md, "The weekly reel".
- Short clips are planned for Tuesday and Friday (one a day until 2026-12-22) and go out only through the gate. Every one opens on footage or a photograph that fills the frame, under one large line from the first frame, with no document, map or title card in the first five seconds and no page held longer than five (`reel-real/opening.mjs`; viewers left at 0:02, where Petito's face cut to a page). Nine formats (episode reel, tape, footage, clock, two stories, file, update, series, on camera) live in `automation/reel-real/formats/` and are built by `automation/episode-clip.mjs`; the episode reel, the clock and the update have built clips, the others none yet, and on camera has no route for Cory's video (nothing asks him). Clips are queued in `automation/clips-queue.json`; the daily 17:30 Claude desktop task (`automation/cron/clips-post-task.md`, created at merge, the single owner of posting) posts only what `clips-post.mjs today` marks `ready` from `clipReady` or `reelReady` (built, built after the episode audio's last audit, audited clean since), never a clip that failed or was not audited since it was built, and no weekly reel built before `reelReal.rules` 2. It reads the TikTok handle from `data.username` and needs `crimetimesnacks`, never switches TikTok accounts, switches Instagram to crimetimesnacks for the post and back (Cory, 2026-12-15), turns the AI-generated label on for cloned narration, looks for the clip's `Ref:` line in the post list before any retry, and records each result (a stop is `failed:<reason>`) with `clips-post.mjs mark`. Posting writes no draft. A day with nothing eligible is skipped, never filled. See STUDIO.md, "Short clips".
- Test with `npm test` (build + link check) before pushing. After changing a pipeline script, also
  `npm run test:undef`: a helper scoped inside one function crashed the Petito run at its publish step.
