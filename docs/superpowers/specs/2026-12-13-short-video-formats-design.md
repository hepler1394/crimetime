# Short-video formats: eight ways to tell a case, one clip a day

Date: 2026-12-13. Status: draft for Cory's approval.

## Why

Cory, 2026-12-13: the @crimetimesnacks TikTok is getting traction, but "alot of the post kinda
look the same with the map and zooming in". He asked for more video formats, picked all eight
that were proposed ("yes can we do 1-8 so we can have all those differnt formats"), and chose
one clip a day over one a week.

Why they look the same: of the 11 real-material reels built so far, 10 had no footage at all
(`reelReal.material.footage` is 0 for all but Petito; Delphi was cut by hand). With nothing
else to show, `reel-real/build.mjs` alternates the same two shots in every reel: a document
page with one line highlighted in yellow, and a NAIP aerial zooming onto a town with a red
label, under the same caption box. `material.mjs` only follows links that are already in
`research.md`, and research rarely links video.

Views on TikTok as of 2026-12-13 (Cory's screenshot):

| Reel | Views |
|---|---|
| Idaho Four, "We cannot say that there is no threat" | 500 |
| Delphi (Indiana State Police video and audio) | 365 |
| JonBenet: the DNA | 231 |
| Moscow: the plea | 223 |
| Chris Watts: the interrogation | 219 |
| Maura Murray | 187 |
| Paul and Paris Bradley | 134 |
| Miami apartment stabbing | 96 |

Small numbers, but they point one way: the best-known cases and real footage do best, and
the weakest open on a biography line. The Miami cover opens on the accused's birthplace,
which also breaks the victims-first rule.

## Goals

- Eight formats, each with its own look, built from the record.
- One clip a day on TikTok and Instagram, seven a week, in a rotation where neighbouring
  posts never share a format or a look.
- Every clip passes the same kind of gates as the weekly reel: real material only, every
  narrated line a sentence of the fact-checked script, audited audio, and nothing posts that
  has not passed since it was built.
- A footage hunt that fills each case's footage library from official releases, so formats
  that need video have it.

## Non-goals

- Changing episodes, the fact gate, the audio audit's rules or the website.
- The Baseline. These formats are CrimeTimeSnacks only (TikTok lanes, 2026-12-12).
- New paid tools or subscriptions.

## Anti-goals (a failure even if it works)

- A slideshow of photos, a Ken Burns pan over stills, or anything generated (no Sora, Veo,
  generated stills or backgrounds).
- News footage or news audio on screen. The allowlist in `reel-real/allowlist.mjs` and the
  footage library's `agency` and `court` tiers are the only sources.
- A clip that leads with the accused. Titles, kickers and covers name the victims.
- A claim the episode's research does not carry, or a status line that is out of date.
- Filler. A day with nothing eligible posts nothing; a held clip is never replaced by
  something weaker.
- Two neighbouring posts that look alike, and the satellite zoom as the default shot.
- A recording used because someone's suffering is gripping (Claude's call, the line below).
  - In: a recording the agency itself released to the public, such as the Indiana State
    Police's "down the hill" audio, released to identify a suspect. Cory approved the Delphi
    reel that used it.
  - Out: a 911 call or recording in which a victim or a victim's family is in distress, and
    any recording of a child.
  - Callers' addresses and phone numbers are covered or bleeped.
  - A recording piece that names or accuses someone who was never charged is not used.
- A face that should not be shown (Claude's call).
  - Every face in footage is blurred unless it belongs to a uniformed officer or official on
    duty, a court officer, or the accused named in the agency's release.
  - Anything the agency blurred stays blurred.
  - Faces are detected automatically and blurred by default; leaving one unblurred needs
    that classification from the footage hunt.

## Constraints (from CLAUDE.md, STUDIO.md and Cory's standing rules)

- Narration is the cloned voice reading sentences of the episode's own script, cut from the
  audited `voice.wav`. New sentences are voiced only in format 6, and then they are audited.
- Captions of narration are the script; captions of a real recording are what the recording
  says (see "Captions of real recordings").
- One clone render or audio audit at a time on this PC: every build waits on
  `reel-real/idle.mjs` and `studio/render.lock`.
- No emojis anywhere, presumption of innocence, attributed beliefs stay attributed.
- Every clip that names an accused person who has not been convicted carries the status line
  (Claude's call, extending `checkSelection` to every format). The status comes from the
  closing fifth of the script.
  - Where the format's narration has no room for it (the tape, series parts 1 and 2), the
    status sentence appears on screen on the end card, in the script's words.
- Kickers and covers on clips name the victims (Claude's call). This uses a clip-only
  kicker in `episode.json`, `clipKicker`, set for every published episode; published
  titles and posted covers are not edited.
- The TikTok "AI-generated content" toggle is on for any clip with cloned narration.
- Before every TikTok upload, read the active handle (`/passport/web/account/info/`); a clip
  must never land on @baselinenews7. Before every Instagram post, check the active profile.
- `npm test` and `npm run test:undef` before pushing pipeline changes.

## Approaches

Cory handed over how to build it; this is Claude's call.

1. **A format layer on the reel builder (chosen).** `reel-real` already does the hard parts:
   material discovery under the allowlist, sentence candidates with their supporting
   material, cutting lines out of `voice.wav` on the clone's own pauses, the overlay renderer,
   the audit, the gate and the cover rotation. Each format becomes a selector (which lines,
   which material, in what order) and a template (how the screen is laid out). One audit and
   one gate serve all eight.
2. **A separate script per format.** Faster to start, but eight copies of the cutting,
   auditing and gating code would drift apart, and every lesson the reel has learned (cut on
   pauses, never on a syllable; status line from the closing fifth) would have to be learned
   eight times.
3. **Hand-cut every clip, as Delphi was.** The best result per clip, but seven a week is
   not sustainable and nothing is gated.

## What was decided

- All eight formats (Cory).
- One clip a day (Cory).
- Both TikTok and Instagram get every clip (Claude's call).
- The existing weekly reel stays, as one more format in the rotation (Claude's call).
- Format 8 needs Cory to film; everything else is automatic (stated to Cory, not objected).

## The formats

Every format: 1080x1920, 30 fps, -14 LUFS, true peak under -1 dB, the case's kicker (victim
first) over the hook, a credit for whatever is on screen, the end card "Full episode:
CrimeTimeSnacks.com". The satellite zoom appears at most once in any clip, and never in
formats 1, 2 and 8. Lengths are targets; the audit's length check takes each format's range.

### 0. The episode reel (exists)

`episode-reel-real.mjs` as it is today. In the rotation it is one format among nine.

### 1. The tape (20 to 50 s)

A released recording plays as itself: a 911 call, an interview, police radio, a jail call
an agency or court released.

- Screen: near black with a slow grain, a large waveform, the recording's words appearing as
  they are spoken, and a label naming the agency and the date of the recording.
- Narration: one script sentence before the tape (who, where, when) and one after (the
  strangest consequence or where the case stands). The tape is at least 60 percent of the
  running time.
- Eligible: the case's footage library holds a recording of 10 s or more at the agency or
  court tier whose captions pass (below), and none of the anti-goal kinds of recording.
- Cover: the waveform frame with the recording's most striking line in quotation marks,
  which is allowed because the recording says it.

### 2. The footage (30 to 60 s)

Released video with its own sound: body camera, dash camera, an interview room, a court
stream, a press conference. Priority in that order; a press conference only when nothing
else exists.

- Screen: the footage full frame, cut from clean frames and stabilized as `footage.mjs`
  already does, with burned captions of what is said and the agency's credit. Three or four
  pieces, each long enough to land (4 to 12 s).
- Narration: a hook sentence over the first piece, a closing sentence over the last. No
  narration over people talking.
- Eligible: two or more video clips in the library at the agency or court tier.
- Anything an agency blurred stays blurred; a face the agency left visible that belongs to a
  child or a bystander is blurred by us.

### 3. Minute by minute (30 to 50 s)

One day or one night told as a clock.

- Screen: a large clock time set over the document page that records it, the line with the
  time highlighted; the clock ticks forward between beats and the beats come faster toward
  the end. Final beat: the open question or the status line.
- Material: times found in the episode's documents (`wordsByPage`) and in script sentences
  those documents support. Narration is only script sentences; a time a document records but
  the script never says can still appear on screen, as the highlighted line of that
  document, without narration.
- Eligible: four or more distinct times inside one 48-hour span, each with a document line.

### 4. Two stories (30 to 50 s)

What someone said, against what the record shows.

- Screen: split horizontally. Top: "What was said": the statement on the page that records
  it (an affidavit quoting what he told detectives, a released interview, a press conference
  clip). Bottom: "What the record shows": the document line, phone data, autopsy finding.
  Each half carries its own credit.
- Narration: the script sentences that state each side.
- Fairness rule: only where a court found the contradiction, the accused pleaded or was
  convicted, or the document itself sets out the contradiction; for a case with no verdict,
  the record side is attributed ("Prosecutors say", "The affidavit says") and the status line
  is in the clip.
- Eligible: the selector finds such a pair with material on both sides.

### 5. The file, opened (30 to 50 s)

For older cases with a released file: Zodiac, Ted Bundy, BTK, the Golden State Killer and
any other case whose file is on the FBI Vault or the National Archives.

- Screen: whole pages, not close-ups: the cover sheet, then page after page with a turn
  between them, held two to three seconds each, the camera drifting across the scan;
  redaction bars, stamps, handwriting and evidence lists are what the selector looks for. The
  page that carries the narrated line gets its highlight.
- Material: `vault.fbi.gov`, `archives.gov` and `catalog.archives.gov` (already on the
  allowlist), rendered with `docs.py`.
- Eligible: a file of five pages or more from those hosts that the episode's research cites
  or names.

### 6. The update (15 to 25 s)

A case moved. When `case-watch.mjs` and `update-gate.mjs` approve an update for a case that
has a published episode, a short clip goes out the next day, ahead of the queue.

- Screen: the date of the development large, the case's kicker, and the official material:
  the new filing with its line highlighted when the update's source is a court or agency;
  otherwise the episode's own document or footage, with the update's text as the caption.
  News articles never appear on screen.
- Narration: the approved update sentence, voiced through the clone, then audited against
  its text like any repair (`episode-audit.mjs` rules: a confirmed word finding holds it).
  The voicing waits on the render lock.
- Eligible: the update was approved, is dated within 7 days, and its case has a published
  episode. At most two updates a week take a slot.

### 7. Series (three parts, 45 to 60 s each)

One episode in three parts, each ending on an open question.

- Part 1: the hook and the setup. Part 2: the turn. Part 3: where it stands, with the status
  line from the closing fifth of the script.
- Built by the episode-reel engine with a selector that splits the script's supported
  sentences into three runs in story order, no sentence used twice.
- Covers say "Part 1 of 3" and so on; captions name the other parts.
- Eligible: enough supported sentences for three runs of 85 words; with only enough for two,
  it is a two-part series.

### 8. On camera (20 to 40 s)

Cory telling one detail himself.

- Each Monday, after the episode publishes, Telegram sends Cory three to five sentences from
  the new episode's script (the strangest detail first, the status line last) and a picture
  of the document the detail comes from. `notify-cory.mjs` sends text only, so it gains a
  photo send.
- He films himself reading them, vertical, on his phone, and sends the video back as a reply
  in Telegram (Claude's call; Cory can name another route).
  - Telegram compresses a video sent as a video, which keeps 20 to 40 s well under the
    bot's 20 MB download limit.
  - The bot saves it to `studio/oncamera/<episode-id>/`.
- Screen: Cory in the top 55 percent, the document with its line highlighted below, captions
  of the given sentences timed to his voice.
- Audit: his recording is transcribed and diffed against the sentences he was given. A word
  changed or added in a claim holds the clip; a filler word or a restart is cut. Levels as
  every other clip. No cloned voice, so the AI-generated toggle is off.
- Not recorded that week: the slot goes to another format, nothing is chased.

## Shared pieces

### The footage hunt

Formats 1 and 2 have nothing to cut without it. For every published episode, and each new
one after it publishes:

1. Name the agencies in `research.md` (police, sheriff, prosecutor, court, the FBI).
2. Find each agency's own channels: its website on the allowlist, and any YouTube or other
   channel that the agency's own site links to. A channel is accepted only after that link
   is read, and is recorded by hand like `OFFICIAL_HOSTS`, with the office named and the page
   that links it, in a new `reel-real/channels.mjs`. A channel or page whose text restricts
   reuse is refused with the sentence recorded, as now.
3. Search those channels and sites for releases about the case, add them with
   `footage.mjs --add <url> --case <slug> --rights agency|court`, locate the moments with
   `--find`, and cut them with `--clip`. Only the sections used are downloaded.
4. Classify each clip (body camera, dash camera, interview, 911 or other recording, court,
   press conference) so the formats can choose.

Who does which step (Claude's call):
- Accepting a new channel (step 2) means reading an agency's page, so a Claude session does
  it. It does the first pass over the 23 published episodes during the build. After that,
  the weekly Claude task does it for each new episode.
- The weekly Node job does steps 3 and 4 unattended, and only on channels already accepted:
  - a model picks in and out points from the release's captions (the phrase `--find` needs);
  - a model classifies each clip;
  - every pick is still held to the caption rule and the anti-goals.

### Captions of real recordings

A real person's words are not the script, so they are captioned from the recording, and a
mistake there puts words in someone's mouth:

- When the agency released a transcript, the captions are its words, timed to the audio.
- Otherwise the piece is transcribed twice (medium.en and large-v3-turbo, as the audit's
  second listen does). Where the two agree, that is the caption. A piece where they disagree
  on a name, a number or a word that changes the meaning is not used.
- Captions say `[inaudible]` rather than guess, and the label says the captions are a
  transcription.

### The clip builder

`node automation/episode-clip.mjs <format> <episode-id> [--part n] [--plan]` writes
`studio/drafts/<id>/clips/<format>[-<part>]/` with `clip.mp4`, `upload.mp4` (under 10 MB for
TikTok's web uploader), `cover.jpg`, `cover-grid.jpg`, `caption.txt`, `sources.json`,
`timeline.json` and `audit.md`, and records the clip in `episode.json` under `clips`.
`--eligible <episode-id>` lists the formats an episode can support and why the others
cannot. A clip that cannot meet its format's rules is held with the reason, as the reel is.

The reel audit (`reel-real/audit.mjs`) and gate (`reel-real/gate.mjs`) are generalised to
clips: narration diffed against the script, recordings checked for levels and joins, every
cut in a pause, the length range of the format. `gate.mjs` remains the only rule any poster
uses.

### Rotation and the queue

`automation/clips-queue.json` (committed) holds the next 14 days of slots: date, time, clip
path, format, case, and status (`queued`, `scheduled`, `posted`, `held`, `skipped`).

Rules:
- One slot a day at 6 pm Central.
- No format two days in a row; no format more than twice a week; no case two days in a row.
- The new episode's series goes Monday, Wednesday and Friday of the week after it
  publishes; the back catalog fills the other days; an approved update takes the next free
  day.
- Back catalog order: cases with the most views first (the table above, refreshed when
  TikTok Studio is read during posting), and within a case the formats it has not yet had.
- A format can be used for a case more than once when the material is different (Claude's
  call): two released recordings make two tapes, two nights make two clocks. The same piece
  of material is never the centre of two clips. A series is made once per episode.
- Covers rotate across all clips: kind and colour chosen against the three before it on the
  grid, the existing `chooseCover` rule. Only clips count. The carousels ig-studio's
  autopilot posts to the Instagram grid are a different shape and are not counted.
- A day with nothing eligible is `skipped`, never filled. When fewer than 10 days are queued,
  the Monday Telegram message says so.

### When a case moves on

A clip's status line is only as current as its episode (Claude's call):
- A case is stale when it has an approved case update or a `corrections.json` entry dated
  after its episode that changes where the accused stands.
- A stale case's queued back-catalog clips are held.
- The update clip (format 6) still goes out, because it carries the new status.
- The held clips come back once the episode is corrected and they are rebuilt from the
  corrected voice.

### Building the week

The Monday episode job (`episode-weekly.mjs`) builds the next week's clips after the
episode publishes, waiting on the render lock between each, and writes the queue. Builds
that fail or hold are listed in the Monday Telegram message, with the week's seven slots.

### Posting

A daily Claude desktop scheduled task on mainpc at 5:30 pm Central (Claude's call; a daily
post rather than a Sunday batch, so an update or an on-camera clip can take a day without
editing a schedule). Each run:

1. Checks for case updates approved since yesterday. `case-watch.mjs` runs in CI, so the PC
   reads the approved updates from the database. A new one is voiced, built and audited for
   tomorrow's slot; it pushes that clip back one day.
2. Takes today's slot from `clips-queue.json` and confirms `gate.mjs` passes it.
3. TikTok: opens TikTok Studio in Chrome and confirms the active handle is @crimetimesnacks.
   If it is not, the task stops and tells Cory on Telegram; it never switches accounts. It
   uploads `upload.mp4` with its caption and AI-generated setting, waits for the "Video
   published" toast, and checks Studio's post list before any retry (the double-post lesson
   of 2026-12-09).
4. Instagram: the same clip, through Chrome, as reels have gone up since 2026-09.
   - The extension window is made visible first, because video upload fails when it is
     minimized.
   - The upload file is under 10 MB.
   - The active profile is checked (the `instagram-profiles` skill).
   - If Instagram's upload fails, TikTok's post stands, Cory gets one Telegram line, and the
     next run tries the missed clip again before today's.
   - The Graph API (`instagram-publish.mjs`, ig-studio `publish.mjs`) stays optional. It is
     worth Cory's one-time setup only if the Chrome route keeps failing. Cory, 2026-12-13,
     asked why an API was needed at all; it is not.
5. Writes `posted` back to the queue with the permalink, or the reason it did not post.

Other rules:
- Nothing is posted that `gate.mjs` has not passed since the clip was built.
- The old posts stay up (Cory, 2026-12-09).

## Fixes that come with this

- `clipKicker` is set for every published episode against the victims-first rule. Miami's
  is Christian Obumseli's case. The posted Miami reel stays as it is.

## Left to the builder

- The look of each template within the rules above: type, colour, motion, transitions.
- Exact lengths within each range, slot time tweaks, file names, model prompts, the order in
  which formats are built.
- Which ASR settings, which yt-dlp options, how the queue is shown in the studio.

## Open questions

None.
