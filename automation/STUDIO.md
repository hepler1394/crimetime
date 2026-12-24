# The Podcast Studio

## Production desk

### Provider settings, script editor and production chat

The desk now includes Provider settings for Gemini, OpenAI, Anthropic, DeepSeek,
xAI, local LM Studio, ElevenLabs and Deepgram. Model IDs are editable; settings
are saved in the existing ignored `automation/config.json`, preserving unrelated
configuration. Key fields stay blank after saving, GET responses expose only
configuration status, and an environment key takes precedence over a local key.
Test connection performs a read-only provider request. ElevenLabs also lists
available voices: select one and save before starting narration.

Script editor loads an episode, edits chapter text and the Instagram caption,
counts words and estimates reading time at 166 wpm, exports Markdown, and offers
a large read-through view. Changed scripts keep a JSON revision in the episode's
`revisions/` folder. A revision can be loaded into the editor for review and then
saved. Saves check for another window's edits, refuse conflicts and reset fact
checks when script text changes. Reload downloads any unsaved local copy first.

Production chat is separate from research-folder chat. It uses the selected
model with the episode's saved script, caption, research and notes; conversation
history is kept as `production-chat.json` in that episode. Suggested scripts and
captions are loaded into the editor for review, and suggested media actions have
explicit buttons. Chat cannot publish or run arbitrary commands. The side panel
starts research/drafting, creates Instagram post drafts, and runs voice, art,
trailer, audiogram and transcription jobs with visible activity logs.

ElevenLabs narration is generated in bounded text chunks, joined, and passed
through the existing episode mastering pipeline. Prior audio and transcript
files are retained under revisions. Deepgram transcribes `episode.mp3` into timed
segments and a separate text file, keeping the previous transcript. Both use
provider credits when run. Published episode media remains locked.

Adapter references: [ElevenLabs speech](https://elevenlabs.io/docs/api-reference/text-to-speech/convert),
[Deepgram recorded audio](https://developers.deepgram.com/docs/pre-recorded-audio),
[Deepgram connection check](https://developers.deepgram.com/reference/manage/projects/list),
[xAI API models](https://docs.x.ai/developers/rest-api-reference/inference/models).

The Electron app opens `/workspace`, with a Production desk button in its toolbar.
Podcast episodes and Instagram remain accessible from the desk's navigation and
have links back to it. Both pages use the full available editing width.

- Create media: choose an episode or research folder, describe an image, choose
  its aspect ratio and generate through the configured Gemini service. Provider
  charges apply. Trailer and audiogram controls use the existing episode jobs;
  finished assets appear in the media library with playback and downloads.
- Audio editor: open local or saved audio, set start/end, volume and fades,
  preview the result, then download a WAV or save a separate copy to a research
  folder. This is a single-clip editor; it does not replace the episode master.
- Documents: create a research folder, edit notes, use Ctrl+S to save, upload or
  drop files, download Markdown, or save a separate named document. New uploads
  use unique filenames. Switching folders saves changed notes first.
- Workspace chat: ask the existing Gemini project assistant about saved notes,
  PDFs and images, retain the conversation, and save individual answers to notes.
  Failed requests leave the question in the composer for retry.

`npm run test:shell` includes real Electron workflow checks for the production
desk as well as audio processing and Instagram session checks. The workflow test
uses temporary folders and mocked provider responses; it never publishes.

The studio is the local control room for putting out a twenty-minute episode
a week without touching Audacity, HTML, RSS, or ffmpeg by hand. It lives in
`automation/studio/` and runs only on this PC (it drives LM Studio, Chatterbox,
edge-tts, ffmpeg and git), so it is never deployed.

```
npm run studio          ->  http://127.0.0.1:4177
```

## One episode, start to finish

1. **New.** Type a case or leave the box empty for the next one in the backlog,
   press New, then walk away. The studio researches it (the full Wikipedia
   article plus the text of the top coverage pages), outlines the episode into
   chapters, writes each chapter from the notes that match it, and fact-checks
   each chapter against those notes. On this CPU a twenty-minute script takes
   an hour or more; nothing needs you until it is done.
2. **Read it.** Fix anything in the script box. The fact list on the right marks
   every claim the notes do not support; tick each one after you confirm it.
3. **Voice.** Press Make voice. Default is your cloned voice (Chatterbox, free,
   on this CPU: roughly five hours for twenty minutes; start it and leave it). Or press Record and read the
   script yourself; long pauses are trimmed, noise reduced, and the theme is
   mixed in either way. Or drop in a file you recorded elsewhere.
4. **Art, Instagram.** One button each: 3000 square cover, 1080x1350 card,
   1080x1920 reel still, then a 45-second audiogram reel and caption.
5. **Publish.** The big button. Site page, feed.xml, transcript, search, commit,
   push. Vercel deploys. It stays locked until voice and art exist and every
   fact is ticked.

After publishing the episode panel shows where it is: site and feed done,
Spotify and Apple pick it up from the feed, Instagram assets are in the folder
with the caption.

## The transcript is the script

Until 2026-09-24 a cloned episode's public transcript was faster-whisper "small" listening to
the finished voice track, and the page labelled it "generated from the episode script". It was
not, and on The Murdaugh Family Murders an outside audit found what that costs: "Maggie
Murdoff", "Eilinton" for Islandton, "Mowry Beach" for Mallory Beach, a blood alcohol content of
"28.6" for .286, "10,006 p.m." for 10:06 p.m. None of it was in the script or the audio; all of
it read as the show getting real victims' names wrong.

The script is the checked artifact - the fact gate passed every claim in it and the audio gate
confirmed the render says those words - so the transcript is now the script, and the recording
only supplies the clock. `script-transcript.mjs` lays the paragraphs over their spans (exact,
from the paragraph renders `episode-voice.mjs` joins; or read back from `voice.wav` against
`audit-words.json` by `audio-paragraphs.mjs`) and spreads each paragraph's sentences across its
span by length. Timestamps are within a sentence; the words are exact.

    node automation/episode-transcript.mjs <draft-id> [--publish]     rebuild one draft's transcript
    node automation/episode-transcript.mjs --all-published --publish  every published draft on disk
    node automation/transcript-legacy.mjs [slug]                      the 2022-2025 recordings

`episode-voice.mjs` and `episode-splice.mjs` write script transcripts directly;
`episode-publish.mjs` refuses to ship a transcript whose note is not `SCRIPT_NOTE` without
rebuilding it first. The six episodes Cory recorded himself have no script, so they are
transcribed with medium.en primed with the case's names (`transcript-legacy.mjs`) and their
pages say the wording may contain minor errors.

## The pipeline scripts

| Stage | Script | What it makes |
|---|---|---|
| 0 Research | `episode-research.mjs` | `research.md` + `research.json`: full Wikipedia article(s) split by section, plus the article text of the top four coverage pages, plus the case page's own approved updates from the last two years (`latestSection`, 2026-12-22: the Halbach episode stopped at Dassey's September application when his December 11 hearing was already on the site). The planner and the last chapter always see those. No keys. |
| 1 Script | `episode-draft.mjs` | `episode.json`: title, hook, show notes, the script in chapters, fact list, caption. Outline pass, then one write pass and one fact-check pass per chapter, each fed only the research chunks that match the chapter (keyword retrieval), so the model's 8k context never overflows. |
| both | `episode-new.mjs` | Research then script, what the New button and the weekly job run. |
| 2 Voice | `episode-voice.mjs` | `episode.mp3` (-16 LUFS, theme mixed), `voice.wav` (dry), `transcript.json` (the script, timed to the render). Engines: `clone` (Chatterbox + `voice/cory-reference.wav`), `edge` (edge-tts), or `--from <file>` for a recording. |
| transcript | `episode-transcript.mjs` | Rebuilds `transcript.json` from the script and `voice.wav`; `--publish` installs it under `automation/transcripts/`. |
| theme | `episode-music.mjs` | Intro (9 s) and outro (6 s) beds. Your `studio/music/intro.mp3` and `outro.mp3` if present, else an original synthesized theme. |
| 3 Art | `episode-art.mjs` | `cover.jpg`, `card.jpg`, `reel.jpg` from `studio/templates/art.html` via Playwright (borrowed from ig-studio). |
| 4 Instagram | `episode-social.mjs` | `reel.mp4` audiogram (-14 LUFS) and `caption.txt`. |
| 4 Reel | `episode-reel-real.mjs` | The weekly reel, made of the episode's own real material: `reel-real/reel.mp4`, `reel-upload.mp4`, `cover.jpg`, `cover-grid.jpg`, `caption.txt`, `sources.json`, stills; audited, or held. See "The weekly reel". |
| reel audit | `reel-audit.mjs` | `reel-real/reel-audit.md` and `episode.json` `reelReal.audit`. Levels, words, second listen, joins, cut edges. Nothing posts a reel it has not passed since it was built. |
| audit | `episode-audit.mjs` | `audio-audit.md`, `digest.mp3` + `digest.md`. Levels, a word-level diff of the dry voice against the script, a second listen to anything flagged, and delivery notes. Holds the publish. |
| digest | `episode-digest.mjs` | `digest.mp3`: 60-90 seconds of the places the gate is least sure about, worst first, crossfaded. |
| 5 Publish | `episode-publish.mjs` | MP3 to `/audio`, art to `/images/episodes`, transcript to `automation/transcripts`, entry in `studio-episodes.json`, `build-all`, link check, commit, `--push`. |
| weekly | `episode-weekly.mjs` | Research, script, voice, art, Instagram for the next case; Telegram note; no publish. |

Every script takes `--json` and prints one JSON object as its last line, which
is what the studio server reads. Drafts live in `automation/studio/drafts/<date>-<slug>/`
(gitignored; the published copies are what ship). The folder is the project:
script, research notes, takes, renders, all in one place, "Open folder" opens it.

## Voice clone

Chatterbox (Resemble AI, MIT) runs in `automation/studio/.venv` (Python 3.11,
CPU torch). The reference is `automation/studio/voice/cory-reference.wav`, an
18-second cut from the Moscow episode intro. Replace it from the studio's Voice
panel with any clean 10 to 20 second clip. Two knobs per episode: exaggeration
(calm to dramatic) and cfg (deliberate to quick). Cory's verdict on the first
test, 2026-09-05: "sounds just like me."

Speed on this PC (Ryzen 5 5500, AMD GPU so no CUDA): about 15 seconds of compute
per second of audio, so a twenty-minute episode is around five hours. Cory's
call (2026-09-05): length matters, time does not; the studio works while he is
away. For a quick preview of a script use edge-tts.

Rebuild the venv if it is ever lost:

```
cd automation/studio
py -3.11 -m venv .venv
.venv\Scripts\python -m pip install chatterbox-tts --extra-index-url https://download.pytorch.org/whl/cpu
```

## Renting the render: fal (the easy one)

`fal-ai/chatterbox/text-to-speech` is the same Resemble model this venv runs, and
it takes the same knobs: `audio_url` is the reference voice, `exaggeration`, `cfg`
and `seed` map straight across. No box to rent, no SSH, no CUDA.

```
node automation/render-fal.mjs --check
node automation/episode-voice.mjs <draft-id> --fal
node automation/episode-weekly.mjs --draft <id> --fal
```

`FAL_KEY` lives in `automation/.env.fal`, gitignored. The chunking in
`render-fal.mjs` is a transcription of `chunk()` in `tts_clone.py`, not a rewrite:
verified byte-for-byte identical across the Miami script's 80 paragraphs and 150
pieces. fal would take whole paragraphs at 5000 characters and taking that offer
would change the read, so it is deliberately not taken.

Measured 2026-09-19 on identical text at seed 108 (JonBenet repair round 1,
three paragraphs, 258 words): CPU 212.1 wpm, fal 214.3 wpm. A 1.1% difference
with per-paragraph swing from -5.1% to +2.0%, so the two engines read at the same
pace and `episode-length.mjs` needs no separate calibration for fal.

**The audit cannot check the one thing that matters here.** `episode-audit.mjs`
compares words, not timbre, so it will pass a render in the wrong voice. Before
switching engines for a published episode, listen to an A/B of the same paragraph
rendered both ways.

## Renting a GPU box for the render

The clone runs on the CPU because mainpc's RX 5700 XT has no CUDA and the venv's
torch is a `+cpu` build. That is the whole reason an episode takes about six hours:
JonBenet was 4196 words and 20:42 of audio in 20,707 seconds, roughly 17x slower
than realtime. A rented NVIDIA box turns that into minutes.

`tts_clone.py --device auto` takes CUDA when the machine has it and CPU otherwise,
so nothing changes here and the same file renders on a GPU without an edit.

`render-remote.mjs` is a drop-in for `tts_clone.py`: same arguments, same
`pNNN.wav` in the same folder, so joining, mastering, music and the audit are all
untouched. It is deliberately provider-agnostic - anything reachable over SSH
works, so the show is never tied to one vendor's API.

```
copy automation\render-host.example.json automation\render-host.json   # then edit it
node automation/render-remote.mjs --check          # is the box up, is CUDA there, is chatterbox installed
node automation/episode-voice.mjs <draft-id> --remote
node automation/episode-weekly.mjs --draft <id> --remote   # episode and any repair both go to the box
```

`render-host.json` is gitignored: it names the box and the private key, so it
never goes in the repo. Only the paragraphs missing from the draft's `tts/`
folder are sent, so an interrupted render costs what was left, not the episode.

## How long will it run?

`episode-publish.mjs` refuses anything under twenty minutes, and finding that out
after the render costs the render. `episode-length.mjs` answers it beforehand,
from measured pace rather than a guess:

```
node automation/episode-length.mjs --calibrate     # the curve, and the episodes behind it
node automation/episode-length.mjs <draft-id>
```

Every published episode whose draft is still on disk contributes a words-per-minute
reading taken from the finished mp3, so the theme and bed are counted the way they
will be next time. The floor is judged against the FASTEST reading seen, not the
average, because the risk is one-sided: running long is fine, running short does
not go out. As of 2026-09-19 that is 195.5 wpm typical, 202.3 fastest, and a script
needs about 4128 words to clear twenty minutes safely.

`episode-weekly.mjs` runs this before the voice step: a thin margin is a warning,
and a script the ordinary pace cannot carry over the floor stops the run before
any hours are spent. The studio shows the same number on every draft in the list.

This exists because the Miami script was 4126 words on 2026-09-19 - two words under
the safe mark, about 20:23 - and nothing would have said so until six hours of CPU
had already gone.

## The opener and the sign-off

Every episode starts and ends on the same words. They live in
`automation/episode-format.mjs` as `OPENER` and `OUTRO`:

    What's up guys, welcome back to CrimeTimeSnacks.
    That's it for this one. Thanks for hanging out with me. This has been
    CrimeTimeSnacks, and I'll catch you next time.

The writer is told to use them and paraphrases anyway, so `episode-draft.mjs`
corrects the assembled script with `enforceShowFormat()` rather than trusting
it. That function is idempotent and replaces an old opener or sign-off instead
of stacking a second one on top, so it is safe to run over old drafts.
`npm run test:format` covers it.

## Theme music

Nothing to download or license. `episode-music.mjs` synthesizes every piece
from ffmpeg expressions (sub drone, clock ticks, a slow kick, a riser), the
same every episode. There are four themes, one per case type:

| Theme | For |
|---|---|
| `cold-case` | sparse, clock ticks; the default |
| `active-investigation` | driving pulse, a hunt still running |
| `missing-person` | open, unresolved, never lands on the root |
| `courtroom` | steady, procedural |

Each theme has three pieces: an intro sting, an outro, and a bed. The voice
starts five seconds into the intro while it fades under; the outro fades in
over the last second of speech; the bed runs under the whole read at about
-28 dBFS, sidechained off the voice so it opens up in the pauses.

`pickTheme()` chooses from the case title, hook and keywords when the draft is
written. Override it in the studio's Art tab (there is an audition player next
to the picker) or on the command line:

    node automation/episode-voice.mjs <id> --theme courtroom
    node automation/episode-voice.mjs <id> --no-bed     intro and outro only
    node automation/episode-voice.mjs <id> --no-music   no music at all

    node automation/episode-music.mjs --all             render all four themes
    node automation/episode-music.mjs --samples         audition mp3s for all four

To use your own tracks instead, drop them into `automation/studio/music/`,
either per theme (`intro-courtroom.mp3`, `bed-cold-case.wav`) or one set for
every theme (`intro.mp3`, `outro.mp3`, `bed.mp3`). They are trimmed, faded and
level-matched automatically. The bed loops, so give it a clean loop point.

## The Instagram quote card

Every episode that has a photograph gets one, rendered by `episode-social.mjs` alongside the
reel and trailer: `quote-card.jpg`, 1080x1350. A real photograph of the case desaturated into
black, a red tag, one line, the attribution, and the mark. The structure is Crime Junkie's,
which is what Cory asked for; the colours and the mark are this show's.

The photograph comes from `automation/studio/stills/<case>/`, next to a `sources.json` that
records its credit and its rights. Read `stills/README.md` before adding one.

**No photograph, no card.** The alternative is inventing an image of a real person, which this
show does not do. The step says why it skipped and the rest of the kit still renders.

Two things the lookup and the renderer are careful about, both learned the hard way:

- A draft's `caseSlug` names the ANGLE, not the case (`moscow-idaho-the-plea`,
  `delphi-the-appeal`). Stills are keyed on the case, so the lookup tries `ep.stills`, then the
  exact slug, then a folder sharing a distinctive word. Otherwise every follow-up episode about
  a case would silently lose its photograph.
- The line is **never truncated**. A card wants one sentence; if the hook has no whole sentence
  that fits, the card is skipped rather than cut. A half sentence reads as a claim nobody
  finished making, and a clipped word looks like a bug because it is one. The type auto-fits
  down to 52px so a long line shrinks instead of burying the faces.

Set `quoteCard` in `episode.json` for a better card than the automatic one:

    "quoteCard": { "quote": "...", "attrib": "Name, Role" }      a real quotation, in quote marks
    "quoteCard": { "line":  "...", "attrib": "From the case file" }  the record speaking, no quote marks

A real quotation lands harder than narration. The distinction is enforced: `line` renders
without quotation marks, because putting narration in them attributes words to somebody who
never said them. Use `<em>` around one phrase to pick up the red accent.

A card is built but never posted automatically. Posting stays a person's click.

## The public reaction chapter

The second to last chapter of every episode is what people said about the case
and what the coverage did, built only from what the research notes record.
Where the notes say the reaction was unhelpful, misinformed or unfair, the
chapter says so. It describes what was argued, never who argued it: no
usernames, no named private individuals, and never an accusation against a
person who was not charged. If the notes carry nothing about reaction, the
drafter writes an ordinary story chapter instead rather than inventing one.

Reddit is deliberately not a source. `episode-research.mjs` excludes it along
with the other social domains, because those pages are commentary and the
research notes are the fact base. Reddit also ended anonymous API access:
its JSON endpoints return 403 without an OAuth app, and only the search RSS
still answers without credentials.

## Recording in the studio

The Record button uses the browser microphone (Chrome asks once). Takes are
saved into the episode folder as `take-<timestamp>.webm` plus a `.wav` twin,
then mastered: leading silence and pauses over 1.2 s cut to half a second,
70 Hz high-pass, light noise reduction, gentle compression, theme, -16 LUFS.
Dropped files (wav, mp3, m4a) go through the same chain. `--no-trim` keeps every
pause.

## The fact gate, and why Publish is no longer a click

The script is written by a 14B model running on a CPU. Left alone it invents
detail and pads endings; chaptering, retrieval and the per-chapter fact check
catch most of it. For a year the last gate was Cory reading the fact list and
ticking it. That gate was the right instinct and the wrong mechanism: nobody has
time to read two hundred claims a week, so finished episodes sat unpublished for
weeks. Unpublished is not safer, only slower.

`episode-verify.mjs` now does that read, to a stricter standard than a tired
person ticking boxes:

    node automation/episode-verify.mjs <draft-id> [--dry]

Every claim is checked against that episode's own `research.md`. A claim is
ticked only if each name, date, figure and quoted phrase in it appears in the
notes, and its wording overlaps a passage there. Anything else is HELD, and one
held claim blocks the publish. Held claims go to the draft's `fact-check.md`
with the closest passages from the notes, and into the Telegram message.

Numbers are normalised both ways ("fourteen" against "14"), numbers are matched
on a word boundary so "19" does not match inside "2019", and a partial name
matches a fuller one ("Robert Vance" against "Robert Ellis Vance"). Measured over
the first eight drafts it holds between 0 and 9 claims out of 143 to 274, about
five on average.

What it cannot catch: a claim can be carried by the notes and still contradict
another line in the same script. The Golden State Killer episode said he was
never charged with a rape and, ninety seconds later, that he pleaded guilty to
charges involving rape; both traced to the notes, and only reading the script end
to end found it. A clean run means nothing is unsupported, not that the episode is
right. `npm run test:verify` covers the gate.

A DeepSeek key in `automation/config.json` would raise script quality a lot for
about a cent per episode; the pipeline already falls back to it when set.

### Rebuilding the list when the script changed underneath it

    node automation/episode-revise.mjs <draft-id> --facts

A claim is a description of a sentence, so once an editing pass removes the
sentence the claim describes, that claim can never be ticked and can never be
cleared by editing either: the gate holds forever on text that is not in the
episode. The Elisa Lam draft sat like that on 2026-09-21 after `--repeats` cut
its retold scenes without regenerating the list. `--repeats` now rebuilds the
list itself, and `--facts` does it after the fact. It rewrites no words, so it is
the one mode that is safe on a draft that has already been voiced and audited.

`--repeats` also reads every paragraph it cut against what comes before it (`script-orphans.mjs`, 2026-12-22). The
cut had taken the sentence that introduced Teresa Halbach out of her own episode and left "she was there to
photograph a minivan" with nobody named, "another juror" with no first one, and a ruling in the wrong year; neither gate
can see that, because every claim was still in the notes. A sentence left pointing at nothing is mended from the
paragraph's own original wording, or the original goes back whole. `node automation/script-orphans.mjs <draft-id>`
scans a finished script and changes nothing.

It also looks for runs of paragraphs that are what the cut left of a scene already told (`script-leftovers.mjs`,
2026-12-23). Every line in such a run is true and points at something introduced earlier, so the orphan check passes it,
but together they retell a scene in pieces: Maura Murray had seventeen in a row. Two separate reads must name a
paragraph before it counts. A run that tells nothing new is dropped; one that holds a fact told only there is replaced by
one plain paragraph carrying it. `node automation/script-leftovers.mjs <draft-id>` reports and changes nothing.

### Why a provider is retried before the next one is tried

`--facts` is one provider call per chapter, thirteen of them for a twenty-minute
episode, and until 2026-09-22 any one of them failing ended the run and threw
away the rest. That was survivable while a failure meant something was wrong. It
stopped being survivable when Gemini spent a day shedding load: measured that
afternoon it answered about a third of requests and refused the rest with 503
"high demand", in bursts of minutes. Thirteen calls in a row at that rate is
about one chance in eight thousand, and the rebuild never once finished.

Two things were wrong, and the obvious diagnosis was the third:

- **No retry.** `llm.mjs` now retries the same provider on a transient failure
  (503, 502, 500, 504, 429, a dropped connection, our own deadline) with capped
  exponential backoff and jitter - `cfg.retries`, default 6, `LLM_RETRIES`. A
  401, a 404 and an answer cut off at the output limit are facts about the
  request, so they are not retried. Neither is a half-streamed answer, because
  the reader has already seen the first half. `npm run test:llm` covers this.
- **Falling through is a downgrade, not a recovery.** The old behaviour on a 503
  was to move down the provider order, which for a fact check means a 4B model
  on the desk that cannot read 45KB of notes and hand back clean JSON. That does
  not fail; it produces a worse opinion of the same episode and says nothing. The
  retry happens before the fall-through for that reason.
- **The size theory was wrong.** It looked like the service was accepting small
  requests and shedding large ones, which would have made a five-token health
  check a liar. Probing both sizes alternately killed that: five-token requests
  were refused as readily as 45KB ones. It is load, not size. A single probe of
  any size is close to meaningless, which is what `node automation/test-llm.mjs
  --real` reports - the share of real-size requests that land, and what that
  share implies for a thirteen-call pass.

Finished chapters are parked in the draft's `facts-progress.json` and a rerun
resumes from there, keyed by a hash of the script so an edit discards them. What
is never written is a short list: a fact list built from nine chapters of
thirteen is not a partial result, it is a weaker gate that looks like a finished
one, because the four missing chapters have nothing to check and sail through.
`episode.json` is written only once every chapter is in hand.

### The bug the 503s were hiding, which was worse than the 503s

The first rebuild with retries in place got to chapter five and stopped on JSON
that would not parse. Two chapters behind it had come back with **zero claims**
and been accepted - 493 and 494 words of medication names, diagnoses, dates and
a Conan taping, recorded as a chapter with nothing in it to check.

Both had one cause. `openAiCompatible` streams, and it only checked that the
stream reached its done marker when a caller had passed an `onToken` callback. A
batch job passes none, so a connection that died mid-answer returned the first
half as though it were the whole thing. Half a JSON array parses one of two ways:
it throws, or the "find the outermost braces" regex finds no closing brace, hands
back `{}`, and `(parse(text).claims || [])` turns that into an empty list. The
throw is loud. The empty list is silent, and it is the one that reaches the gate.

Two changes, because one of them is not enough:

- `llm.mjs` requires the done marker on every stream, watched or not. A truncated
  stream is retried unless tokens already went to a reader, in which case it is
  raised rather than silently sent twice. `npm run test:llm` pins both.
- `episode-revise.mjs` will not accept a chapter that comes back with no claims
  at all, or an answer that does not parse. It asks again up to four times and
  then stops the run. The transport retry cannot see this failure - as far as it
  is concerned the request succeeded - so the checker has to judge the answer.

The general form, worth remembering the next time something looks like an outage:
an unreliable provider produces loud failures and quiet ones, the loud ones get
all the attention, and the quiet ones are what actually reach the gate. A fact
gate that holds nothing is indistinguishable from an episode with nothing wrong.

## The audio gate, and what a HOLD is worth

The fact gate reads text. This reads the sound, because on 2026-09-18 the Petito
episode had been live for six days saying "Capra One" for Capital One, and every
claim in it had passed the fact gate.

    node automation/episode-audit.mjs <draft-id> [--json]
    node automation/episode-audit.mjs <draft-id> --asr audit-words.json   reuse a transcript
    node automation/episode-audit.mjs <draft-id> --no-confirm --no-delivery --no-digest

`--asr` is refused if the transcript is older than `voice.wav`, because a transcript of
an earlier render certifies audio this run never heard. `episode-publish.mjs` cannot
catch that on its own - it only checks that the audit RECORD is newer than the mp3 -
and several episodes went out carrying a clean record made exactly that way.
`--force-asr` overrides it.

Four passes:

1. **Levels** on `episode.mp3`: integrated loudness, true peak, length, dead air.
2. **Words** on `voice.wav`: a faster-whisper medium.en transcript with per-word
   time and confidence, aligned against the script. It proposes ARTIFACT (a word
   the script never had), DROPPED (three or more script words never heard),
   MISHEARD (a word that does not sound like the script's), REPEATED (the same
   words heard twice in a row where the script has them once) and UNHEARD (a
   second or more of sound with no word on it). See "A passage read twice" below.
3. **A second listen** to every flagged paragraph, on its own (`audio-confirm.mjs`).
   REPEATED and UNHEARD are settled by their timing when the second listen does
   not reproduce them, never by its text alone.
4. **Delivery and writing** (`audio-delivery.mjs`): pace, pitch movement, splice
   seams, and whether the script tells a scene twice.

### Why there are two listens

On 2026-09-20 this gate held two finished episodes on ten findings, and every one
was a false alarm. Four classes, all of them the transcriber rather than the render:

- **Homophones.** Turner Guilford **Knight** Correctional Center written "night";
  Detective **Arndt** written "Arendt"; **Stephen** written "Steven"; **Redfearn**
  written "Redfern". `audio-phonetics.mjs` compares sounds instead of letters, so a
  silent k or gh no longer reads as a mispronunciation. The consonant skeleton that
  was already there works on spelling, which is why it caught "Laundrie"/"laundry"
  and missed all four of these.
- **Elision.** "because" heard as "cause". That is how the word is said.
- **Boundary hallucinations.** Five findings were words at confidence 0.00 to 0.16
  sitting at the edge of a paragraph - "him", "window", "passed", "too", "crime".
  None of them are in the audio. Two runs of faster-whisper over byte-identical
  audio disagreed about paragraph 16 of the JonBenet episode, one clean and one
  flagged.
- **Alignment spillover.** A word that belongs to paragraph N+1 reported against N.
  Findings are now numbered by the clock, not by where the aligner stopped.

The first three are settled by orthography, which is free. What orthography cannot
do is tell a clone that mispronounced a word from a transcriber that guessed one,
so anything still standing is **heard again**: the paragraph is cut out of
`voice.wav` on the silence either side of it and transcribed on its own, and the
finding has to come back as itself. Decoding one paragraph is a genuinely different
draw from decoding it inside twenty minutes of speech, and it has none of the
segment boundaries that produced most of the phantoms. Two passes that disagree
with the script in two different ways are two guesses. A render that is really
wrong sounds wrong both times, which is why "Capra One" survives this.

It costs about a minute. Nothing is suppressed silently: what a second listen threw
out is written to `audio-audit.md` under "Heard once, not twice", with the reason.

### A passage read twice (2026-12-13)

The Baseline Brief audit (the-baseline PR #51) found large-v3-turbo leaving out of
its transcript a stretch the voice had read twice. Here that would have let a real
repeat through as "unstable". Testing it found a bigger hole in front of that one.
The audit could not catch a repeat at all, because compareWords reported extra words
only when one was under 0.2 confidence, and a clone reading a sentence twice is heard
clearly both times.

The test: one sentence of the Knox episode spliced in twice, in eight paragraphs, and
the first four words of a sentence restarted, in sixteen. Each clip was transcribed
with medium.en and large-v3-turbo the way the audit runs them. **The old audit held 0
of the 24. The new one holds 19.**

- **REPEATED** (`audio-compare.mjs`, `doubledRuns`). The transcript is searched
  directly for a run of two or more words heard twice in a row that the script has
  once. Words are compared by sound, so "Silenzi" and "Silenzie" are one name. The
  aligner is not involved: on Knox paragraph 5 a dropped possessive ("Meredith" for
  "Meredith's") took the alignment through the copy, and the repeat came out as a
  MISHEARD that the second listen then cleared. Runs that do not count: small words
  only ("the the"), numbers only (a transcriber writes "$4,000" as "4 000"; those
  were the only three hits on every published transcript), and anything the script
  itself says twice.
- **UNHEARD** (`audio-confirm.mjs`, `untranscribed`). Both models drop copies.
  Of the 16 restarts, medium.en wrote the copy down in 7 and turbo in 6. A dropped
  copy leaves a mark on the timings. Either there is a gap, as with a repeat at the
  end of a paragraph: 2.6 s of speech and no word for it. Or a short word is
  stretched over the copy: "of" lasting 1.44 s, "you're" 1.10 s, "there's" 1.32 s.
  The audit flags two things, each only where most of the stretch is sound above
  -30 dB:
  - a gap of 1 s or more inside a sentence, or 2 s or more after a full stop;
  - a word, mid-sentence, that runs 0.5 s or more past its length (0.1 s plus 70 ms
    a letter).

  Numbers, acronyms and short abbreviations are never measured: "2019" takes four
  syllables to say and "Sr." is said "senior". The clone breathes between
  sentences, loud enough to clear any level test, and whisper leaves that breath
  as a gap or pulls the next word back over it. Checked against the second listen,
  looser rules held nine published episodes on breaths, and pYIN voicing could not
  tell those breaths from real copies. With these rules the back catalogue raises
  11 timing candidates in 23 episodes, and turbo clears all 11 (measured on a
  window around each one, not the full paragraph cut).
- **The second listen cannot clear either one on its text.** A REPEATED the second
  listen does not hear again stands if the copy lasts 0.6 to 1.67 times as long
  as the first reading, if most of it is speech, and if the second listen did not
  put the words that follow the copy into those seconds. A copy a transcriber
  invents gets squeezed, sits on silence, or sits on the next sentence. An UNHEARD
  stands if the second listen leaves the same time unaccounted for as well. Knox
  paragraph 110 is the case Baseline described: medium.en wrote the restart down,
  turbo dropped it, and it is now held on its timing.

Still missed (5 of 24):
- three restarts under a second whose time neither model's timings mark;
- one restart the alignment turned into a MISHEARD, which the second listen cleared;
- one where turbo spread its own words over the copy.

A clean audit still means nothing was caught.

`test-audio-repeat.mjs` covers all of it, including an end-to-end run through
`confirmFindings` with a stand-in second listen that drops the copy. The old code
cleared that case; the new code holds it, and clears the same transcripts laid over
silence.

### Words left out at a paragraph's edge (2026-12-13)

The Baseline Brief audit also noted that a DROPPED run crossing a paragraph join was
checked against one paragraph only. It was worse than that. A DROPPED run is found by
its script words, but nothing of it was heard, so its seconds are where the next heard
word starts. The audit filed every finding under the paragraph whose audio held its
seconds, so words left out at the end of paragraph 4 were filed under paragraph 5. The
second listen heard paragraph 5, found it whole, and cleared the finding as "not there
on a second listen". The repair would have re-voiced paragraph 5 and left 4 as it was.

- `compareWords` records `pis` on a DROPPED finding: the first and last paragraph its
  words come from.
- `episode-audit.mjs` no longer re-files a DROPPED finding by its seconds; it stays
  with the paragraph its words belong to.
- `confirmRange` (`audio-confirm.mjs`) gives the paragraphs a finding is heard again
  on. A DROPPED run gets one cut from the first paragraph it touches through the last,
  or through the one it was filed under (the reel audit still files by seconds), and is
  compared with those paragraphs' script together. Every other finding is still cut on
  its own paragraph exactly as before.
- The repair list (`audioAudit.paragraphs`) takes every paragraph a dropped run touches.

A second hole sat in front of that one. A difference that is only about how a number
is written is not a finding, and that rule also caught runs where nothing was heard at
all, so a dropped run with a number word in it ("with three other women", "Melissa in
2009") was never reported. The rule now applies only when something was heard. On the
23 transcripts on disk that adds three first-pass findings. Kohberger paragraph 21 and
Bundy paragraph 26 are medium.en skipping words (it stretched "on" over 3.3 s and "for"
over 3.7 s), and turbo clears both. The third is real. Gilgo Beach: Eight Names, as
published on 2026-11-24, leaves "Melissa in 2009." out of paragraph 47, the list of the
victims: turbo does not hear it either, and the voice track has 0.53 s of silence
between "Maureen in 2007." and "Then Megan and Amber", where the line would take well
over a second.

`test-audio-dropped.mjs` covers the paragraph-end case, a run across a join, a run with
a number in it, and end-to-end runs through `confirmFindings`. The old code cleared the
paragraph-end drop; the new code holds it, and still clears a run only the first listen
missed.

### What holds an episode and what does not

Held: levels, length, dead air, a confirmed word finding, a splice seam that steps
more than 3 dB, and a script over `script-repeats.mjs`'s own "edit before voicing"
line.

Reported only: pace and flat delivery. Those are judgements, and a gate that holds a
finished episode on a judgement is the gate that stalled two episodes. The Gilgo
episode's slowest paragraph by a wide margin is the eight victims' names read one at
a time - 40% under its median pace, and the moment the episode is named after.

`audioOk: ["..."]` in `episode.json` still exists and should rarely be needed now.

### Repetition

`script-repeats.mjs` finds the scenes a script tells twice, which neither gate can
hear. It runs as a **preflight in `episode-weekly.mjs`**, before the render, where
the fix is still a text edit and costs nothing. Over its own "edit before voicing"
line the run stops and Cory gets a Telegram naming the paragraphs.

The line is set where the evidence put it: the published Petito episode scores 11.8%
and walks the Moab traffic stop three times; every episode since scores between 2.1%
and 6.0%.

### The minute that stands in for the twenty

    node automation/episode-digest.mjs <draft-id> [--seconds 75]

`digest.mp3` and `digest.md`: the places the gate is least sure about, worst first,
in 60 to 90 seconds, with an index giving each one's time in the real episode. No more
than three of any one kind, so a minute of the same complaint does not crowd out
everything else, and the stretches the transcriber was least sure of fill out whatever
is left. An episode with nothing flagged at all is entirely those, so a spot check is
always worth the same amount of listening.

**It is crossfaded, and the windows are cut on pauses the clone actually left.** On
2026-09-20 a montage of six six-second windows with hard ffmpeg boundaries went to
Cory; he listened and reported "lots of cut out of pauses", and he was hearing the
montage, not the episode. A hard-cut digest manufactures the exact artifact it exists
to detect. The finished file has no silence over 0.25 s anywhere in it.

### Paragraph boundaries

`episode-splice.mjs` swaps single paragraphs on the silence between them, and used to
find that silence by counting: 0.55 s of digital silence, N-1 of them. On 2026-09-20
that refused the finished Miami episode - "Found 80 paragraph gaps for 80 paragraphs"
- because the clone left a beat inside paragraph 3, after "That is in the notes for a
reason", before "Let's unpack it." A beat and a join are the same thing to a level
detector, and tightening the threshold only moves the problem.

`audio-paragraphs.mjs` reads them against the transcript instead: the last moment
paragraph N is heard and the first moment N+1 is heard bracket exactly one gap. With
no transcript it falls back to fitting paragraph lengths, which is second best - on
Miami that fallback picks the wrong gap, because paragraph 3 is short text carrying a
long beat and the fit would rather split it than believe it. Run the audit first.

Joins are now rebuilt at the length they were rather than a flat 0.550 s. An untouched
render varies between about 0.50 and 0.63 s and a spliced one came out at 0.550 every
time; it is a small thing and it is the kind of regularity that sounds machine-made.

### At the desk

The gate is a step in the studio, between Voice and Art: **Audio gate** in the step
strip, and a panel under the episode audio in the Voice tab. It says one of three
things - nothing has listened to this render, something is being held, or it is clear
- and in the clear case it still shows what a second listen threw out, because a gate
that suppresses findings silently is one nobody has reason to believe. The spot check
plays there, with its index.

Publish is locked until the audit is clean, and says so: "this render has not been
audited", or "the audio audit is holding 2 things". Until 2026-09-21 none of this
existed. There was no audit job at all, so an episode voiced at the desk could be
rendered and then never published from the desk - `episode-publish.mjs` refuses a
render nothing has listened to, and the only way to clear that was to go and find a
terminal. The actions are `audit`, `repair` and `digest`.

**Audited means audited THIS render.** An audit older than `episode.mp3` is an audit
of some other file, and the desk makes the same comparison the publish gate makes
rather than showing a tick it cannot justify.

`npm run test:audio` covers the comparer and the boundary logic, from the real cases;
`npm run test:studio` covers the desk wiring.

## One feed, everywhere

Since 2026-09-05 the show's RSS is `https://www.crimetimesnacks.com/feed.xml`.
Spotify for Creators was permanently redirected to it (the back catalogue was
mirrored to `/audio` and `/images/episodes` first; `legacy-episodes.json` +
`feed-mode.json` with `selfHosted: true` keep `import-feed.mjs` off the Anchor
feed). Spotify and Apple follow the redirect and poll our feed, so Publish in
the studio is the whole release: site, feed, and every app that reads it.

If the feed ever needs to move again, `episode-mirror.mjs` and the self-hosted
mode are the pattern; do not point anything at Anchor again.

## Weekly, hands-off up to the click

`cron/cts-episode.ps1` runs `episode-weekly.mjs` every Monday at 08:00 (task
"CTS Episode Draft"): research, twenty-minute script, cloned voice, art,
Instagram kit, then a Telegram message through the Hermes bridge saying it is
ready. Expect it done by mid-afternoon. Open the
studio, read, tick, Publish.

## Adding cases

`automation/cases.json` is the backlog: slug, title, angle, years. Keep it to
cases with a public court record or sustained major-outlet coverage; the
research step can only ground what it can find.

## The desktop shell (studio-shell/)

`cd studio-shell && npm start` opens one window that holds the studio and a real
browser. Two workspaces: **Studio** (this control room) and **Instagram** (the
ig-studio renders with the posting checklist). The tab strip is a Chromium
browser on a persistent profile (`studio-shell/profile/`), so Instagram,
grok.com and anything else stay signed in between launches. Bookmarks: Instagram,
New post, Grok Imagine, FBI Wanted, CourtListener, Wikipedia, Zodiac Archive.

- **Episode selector** in the toolbar sets which project folder receives saves.
- **Right-click** any image or video on any page: Save to episode. Right-click a
  text selection: Save selection to episode notes (appends to `notes.md`).
- **Downloads** from browser tabs land in the selected episode's folder.
- **Generate** panel: Gemini Flash Image (cents), Gemini 3 Pro Image, Veo 3.1
  video (paid, about a dollar for 8 s), or Grok Imagine (opens grok.com on your
  SuperGrok quota; prompt copied to the clipboard; save the result with
  right-click). Files land in the episode folder and show in the studio.
- The shell starts `automation/studio/server.mjs` if nothing answers on 4177.

Pipeline jobs are spawned detached, so a long voice render survives a server
restart; the shell and the browser tab are just windows onto the same folder.

## Community (step one)

Anyone can follow a case on `/cases.html` or `/cases/<slug>.html` with an email.
They confirm once (link sets a year-long cookie), then get a weekly digest of
approved updates on the cases they follow. Updates approve themselves through the
update gate (below); nothing the gate held goes out.

- **Database:** the shared Supabase project, tables prefixed `cts_`
  (`automation/community/schema.sql`, apply with psql). Public reads (cases,
  approved updates, follower counts) use the anon key; every write goes through
  `/api/community/*` Vercel functions with the service role key.
- **Cases** come from `cases.json` plus published episodes:
  `node automation/community/sync-cases.mjs` (also the Sync cases button).
- **Updates** are found by `automation/case-watch.mjs` in CI (once a day with a paid key,
  `--daily`) and on demand from the studio ("check cases"): Brave news search when
  `BRAVE_API_KEY` is set, else DuckDuckGo, which refuses automated queries after the first
  (nothing was filed 2026-09-19 to 10-05 because of it; the watcher now prints "NOT
  SEARCHED" and tells Cory). Each page is fetched and
  dropped if it never names the case, the article text screened by Gemini Flash,
  drafted as an update. The page read is what stopped it filing a Heuermann sentencing
  sourced to a listicle that never mentions him.
- **The update gate** (`automation/community/update-gate.mjs`, tests in
  `npm run test:gate`) decides each draft, the way `episode-verify.mjs` decides an
  episode. Approved only when: the article was read (a snippet is not enough), it is
  not dated in the future, it is not a duplicate of an update already on the case,
  every name and number in the summary (and every number in the title) is in the
  article, and a model reading the article says it reports the development AND the
  sentence it quotes is really on the page. Duplicates are rejected; everything else
  that fails is held as pending with the reason in `gate_note`. Approved updates reach
  the case page at the next build (the CI sync builds right after the watcher) and the
  next digest, which only mails updates dated within 45 days; older ones stay on the
  timeline. Cory gets a Telegram of what published and what was held (from CI too,
  once the `CTS_RELAY_KEY` Actions secret is set). The studio's Community panel shows
  the held ones with Approve and Reject, and the last two weeks of self-published ones
  with Reject. `node automation/case-watch.mjs --pending` re-runs the gate over the
  held ones. It cannot catch an article that is itself wrong.
- **The Case File** is the signup on the homepage and in every page footer
  (`js/main.js` -> `/api/community/subscribe`). It sends a confirm link; the
  `cts_members.newsletter` flag is set only when that link is clicked
  (`confirm?t=..&n=1`), never by the open endpoint. Members on it get the week's new
  episodes and blog posts in the Sunday digest, read from the deployed
  `/automation/episodes.json` and `blog.json`, so it can only list what is already public.
- **Digest:** `/api/community/digest`, Vercel cron Sundays 14:00 UTC, Resend.
  One email per member: case updates plus, for Case File members, what is new.
  Test to one address: `.../digest?key=<CRON_SECRET>&to=<email>&dry=1`.
- **Env:** `automation/.env.community` locally (gitignored), the same names on
  the Vercel project and as GitHub Actions secrets. `MAIL_FROM` moves to
  `updates@crimetimesnacks.com` once Resend finishes verifying the domain (DNS is
  in place at Porkbun; DKIM already verified).
- Step two is following FBI Most Wanted subjects; step three is discussion
  threads under each case.

## The weekly reel (real material)

Since 2026-12-09 every new episode's reel is made of the record itself, not of photos or
title cards. Cory, of the Delphi test (the Indiana State Police's released video and audio, the
bridge from public aerial imagery, the unsealed affidavit with the narrated lines highlighted):
"i LOVE IT ... thats exactly wehat im talking about", and "Yes, every episode". Of the old grid
of black title cards with the caution-tape band: "see all thse posts on insta look the same and
broing". `episode-weekly.mjs` and `episode-finish.mjs` run it after the Instagram step;
`node automation/episode-reel-real.mjs <draft-id>` runs it by hand (`--episode <id>` is the same
for an episode already out), `--plan` stops before rendering and prints the lines, and
`--backfill [--list]` does every published episode that does not have one yet, oldest first.
`--covers` remakes the cover of every built reel, oldest first, against the covers now beside it on the grid, without touching the reel or its audit; run it after a backfill. The credit under a cover says what the picture is (`Document:`, `Video:`, `Aerial:`), so a quotation over a page is not read as the page's words.
Words in quotation marks go on a cover only when the material in its picture prints them (`quotesOnMaterial` in `reel-real/cover.mjs`): the Kohberger cover once set the police chief's "We cannot say that there is no threat to the community." over the affidavit, which does not say it. Otherwise the cover takes the sentence heard under that picture, or another kind of picture. Cover text keeps its attribution ("Detectives believe ..."); a belief is not printed as a fact. A cover that has been posted gets `coverInfo.locked` (when and where) and `--covers` leaves it as it went out.
The cover takes a whole line before one cut with an ellipsis (the hook, then the line heard under the picture, then the rest of the narration), a joined line by its closing whole sentences, and its credit names the document actually in the picture (`coverDocs`), worked out again on every `--covers`.
The on-screen hook is a whole sentence or a clause that opens on its subject, never a run of words cut mid-clause or one opening on "and", "in" or a year (`shortHook`); a whole line set smaller when it is long. A model pick that is too long or opens on a line that leans on another ("But", "So", "Then") loses lines from the front and is cut to fit before it is thrown away, and a hold names the rule no pick could meet. A line with no material of its own plays over the document the narration matches most. When the Internet Archive refuses the builder (429), the run stops asking it and the hold says to run it again later; nothing works around the refusal.

1. **Material** (`reel-real/material.mjs`). Every URL in `research.md` (plus any in
   `reel-real/material-add.json`, `{"add":[{"url":"...","via":"...","archived":"...","asDocument":true}]}`;
   `archived` is a Wayback snapshot for a page or PDF that has gone, `asDocument` prints an agency's
   own release page to PDF so it is used like a filing) is held to an allowlist
   in code (`reel-real/allowlist.mjs`): government, police, prosecutor and court hosts only. A
   news network's site or broadcast, YouTube and other platforms, Wikipedia and the like are
   refused, and a file on Google Drive, Box or SharePoint counts only when an official page links
   to it. A page whose text restricts reuse ("not intended for republication or broadcast without
   the express consent of ...", the ISP YouTube channel) is refused with that sentence recorded.
   Pages are read for their links to footage, audio and PDFs (court sites that list filings as
   JSON included; a page gone offline is read from the Wayback Machine); charging papers and
   sworn statements are taken before motions and notices, at most six documents. Everything is
   downloaded into `reel-real/src/` with a SHA-256 and written to `reel-real/sources.json`, with
   what was refused and why. The case's footage library (`studio/footage/<case>`, the case's canonical slug from
   `case-canon.mjs`, where the footage hunt files it) is used only at
   the agency and court tiers.
2. **Places** (`reel-real/places.mjs`). The towns and landmarks the script names, geocoded with
   Nominatim, flown over in MapLibre on USGS / USDA NAIP imagery (public domain) with the place's
   OpenStreetMap outline. A residence is never shown closer than the street or labelled with a
   number.
3. **Lines** (`reel-real/select.mjs`). A sentence is a candidate only when the material shows
   what it says: the document line with the same names and numbers (found by its words on the
   page, which is what gets highlighted), footage it describes, a released recording it quotes,
   or a place it names. The model picks the hook (a full sentence, the strangest open question)
   and the order, and is shown the document text under each sentence; every pick is checked:
   whole sentences of the script, real material under each, 85 to 150 words, and if the episode
   says where the accused stands, that line is in: the status from the closing fifth of the script,
   never an earlier one ("denied bond" is not where Kohberger stands after his plea). A hook has to
   stand alone: six words or more, not starting with a word that points back ("That happened...").
   Before anything is chosen, every usable sentence is found in `voice.wav`; one the clone ran into
   its neighbour with no pause to cut in is set aside, and if that leaves no status line the reel is
   held. Short of 36 seconds, the strongest remaining
   supported sentences are added in the episode's order. Without a model a plain score does it.
4. **Cut** (`reel-real/locate.mjs`, `build.mjs`). Each line is found in `voice.wav` by the
   audit's word timings and cut in the pauses on the voice's own levels, consecutive sentences as
   one cut, joined with crossfades of up to 0.10 s that fit inside the air each cut has, so a fade
   never lands on a syllable. A shot every two to three seconds; footage is cut only
   from its clean frames, stabilized, slowed by motion interpolation (never frame blending) and
   oversampled before a push (`reel-real/footage.mjs`, the Delphi lesson). Captions are the
   script's words; every shot carries its credit; personal identifiers on a page (date of birth,
   Social Security number) are covered; the end card says "Full episode: CrimeTimeSnacks.com".
5. **Cover** (`reel-real/cover.mjs`). From the reel's own material: the sharpest footage, the
   highlighted document line, or the aerial, with the hook's words large. Kind and colour are
   chosen against the three covers before it on the grid (the one beside it counts most), so no
   two neighbours match. `cover.jpg` is 1080x1920, `cover-grid.jpg` the 1080x1350 middle. The
   reel's first frame is its strongest shot under the hook, so a default cover works too.
6. **Audit** (`reel-audit.mjs`, `reel-real/audit.mjs`): -14 LUFS, true peak under -1, 30 to 60 s,
   the narration transcribed and diffed against the script with a second listen, every join in a
   pause, no level step over 3 dB, no cut edge on sound. `reel-real/gate.mjs` is the rule every
   consumer uses: `instagram-publish.mjs` and the studio's Post button send
   `reel-real/reel-upload.mp4` only when it was audited clean after it was built.
   A finding inside one narration line (a word heard wrong twice, a join on sound) puts that
   line's sentences in `reel-real/exclude.json` with the finding, and the reel is made once more
   without them; a second unclean audit leaves it unposted with the findings in `reel-audit.md`.

**Held, never replaced.** With no official document line and no official footage the script
speaks to, or too little to fill 30 seconds, the reel is HELD: `reelReal.status = "held"`, the
reason in a section of `fact-check.md`, and a line in the weekly Telegram message. Nothing goes
out in its place: not the audiogram, not the trailer, not photos, nothing generated. An episode
from before 2026-12-09 with no `reelReal` record still posts its trailer.

## Short clips (nine formats, one a day)

Since 2026-12-14 the weekly reel is one of nine short-video formats. Clips are planned for Tuesday and
Friday at 18:00 Central on TikTok and Instagram (one a day until 2026-12-22; `POST_DAYS` in
`clips-plan.mjs`). Spec:
`docs/superpowers/specs/2026-12-13-short-video-formats-design.md`. Every clip is 1080x1920 at
30 fps, -14 LUFS with a true peak under -1 dB (the mix is mastered in measured passes by
`reel-real/loudness.mjs` with a limiter at -2 dBTP; a mix that would need more than 20 dB of gain is refused
as broken), carries the case's kicker (victims first, `ep.clipKicker`)
over the hook, credits whatever is on screen, and ends on "Full episode: CrimeTimeSnacks.com". The
satellite zoom appears at most once in a clip, and only in the episode reel and the series: a format
that plans its own picture (every other one) never renders or credits an aerial. Narration is whole
sentences of the episode's script cut from the audited `voice.wav`; only the update voices a new
sentence, and that sentence is audited. On screen is only the record: the allowlist hosts of
`reel-real/allowlist.mjs` and the footage library's `agency` and `court` tiers, never news.

**What exists (2026-12-14).** Three formats have built clips: the episode reel (Petito and
JonBenet: Thirty Years rebuilt under the current rules), the clock (Kohberger, Murders in Moscow: The Plea,
JonBenet: Thirty Years, The Touch DNA of JonBenet, Laci Peterson, Petito) and the update (Petito, and the
Moscow case on the Kohberger draft). Held, each with its reason in the draft's `episode.json`: the Bradley
clock (its plan runs 23 s), the Amanda Knox update (the episode has no document to show under it), the
Menendez footage clip (every sentence that says where the brothers stand runs into the next with no pause,
so the status line cannot be cut clean until that paragraph is re-voiced) and the series parts tried so far.
The tape, two stories and the file have no clip: no episode has a released recording of an agency or a
court, none has a said-and-record pair the format accepts, and the FBI Vault answers the material fetch
with 403 for Zodiac's two files, so the file format has nothing it may open until a copy it can fetch
(the National Archives, say) is named. The on-camera clip has no route (below). Every weekly reel built
before 2026-12-14 is out of the daily rotation until it is rebuilt (see "The gates"). The first plan filled
7 of the next 14 days; the rest are skipped, not filled.

**The formats** (key in `episode-clip.mjs`, length range the audit holds it to):

- **The episode reel** (`episode`, 30 to 60 s): the weekly reel above, built by `episode-reel-real.mjs`.
  Built.
- **The tape** (`tape`, 20 to 52 s): a released recording (a 911 call, an interview, police radio, a
  jail call) plays as itself over a waveform with its words as spoken; one script sentence before
  it and one after. The tape is at least 60 percent of the time. Captions come from the agency's
  transcript, or from two transcriptions (medium.en and large-v3-turbo) that agree; the rest is
  `[inaudible]`. A street address, a telephone number and any run of seven digits or more (a Social
  Security or account number) are muted under a tone and captioned "[address removed]" or "[number
  removed]". No clip yet.
- **The footage** (`footage`, 30 to 60 s): released video with its own sound (body camera, dash
  camera, interview room, court stream, press conference last), three or four pieces of 4 to 12 s
  with burned captions and the agency's credit; a hook sentence first, a closing sentence last, no
  narration over people talking. Each piece shows its own frames from where its sound starts, faces
  blurred, stabilised, never slowed or pushed in; takes of the footage are used only under the first
  and last sentences. No clip yet.
- **Minute by minute** (`clock`, 30 to 52 s): one night as a clock, a large time over the document page
  that records it with the line highlighted, the beats coming faster. Needs a document with four
  distinct times; the clock tells the six hours that hold the most of them, in the order the night
  went, past midnight when it runs on. Built.
- **Two stories** (`twostories`, 30 to 52 s): split screen, "What was said" over "What the record
  shows", each half credited. Used only where a court found the contradiction, the accused pleaded
  or was convicted, or the document sets it out; with no verdict, the record side is attributed and
  the status line is in the clip. No clip yet.
- **The file, opened** (`file`, 30 to 52 s): for older cases with a released file (Zodiac, Bundy, BTK,
  the Golden State Killer): whole pages from `vault.fbi.gov` or the National Archives, held two to three
  seconds each, the narrated line highlighted. Needs five pages or more that the research names. No
  clip yet.
- **The update** (`update`, 15 to 27 s): a case moved. An approved case update (dated within 7 days,
  case with a published episode) gets a clip the next day ahead of the queue: the date large, the kicker,
  the filing or the episode's own material, the update sentence voiced and audited. At most two
  a week, one per case. Built.
- **Series** (`series`, two or three parts of 45 to 62 s): one episode in parts, each ending on an open
  question, "Part 1 of 3" on the covers. Built only for the newest episode. It goes out Monday,
  Wednesday and Friday of the week after the episode, and only whole: a part is ready only when every
  part is. No clip yet.
- **On camera** (`camera`, 20 to 42 s): Cory reads three to five sentences from the new episode into his
  phone. It has no route: nothing on this PC receives a video from Telegram (the relay carries text, and
  Hermes's gateway saves no video), so `ROUTE_LANDS` in `reel-real/formats/camera.mjs` is false, he is
  never asked, and the format lists "no route for Cory's video yet". A video put by hand in
  `studio/oncamera/<episode id>/` is still used: transcribed and diffed against the sentences, a changed
  claim holds it, and no cloned voice means TikTok's AI-generated label is off for it only.

Every hook a format puts on screen keeps the clause that attributes its claim ("Prosecutors say that",
"According to the charging documents"): a hook is never the tail of a sentence whose head says whose
claim it is. A caption says what is on screen ("the court record itself", "footage and audio released
by the court" or "by the investigators"), says "Every word is from the episode" only where it is true
(the tape and the footage say the narration is the episode's and the recordings are heard as released),
and ends with the clip's own reference, `Ref: cts-xxxxxx`.

**Building one by hand.** From a worktree, set `CTS_STUDIO_ASSETS` to the main checkout's `automation/studio` (the voice
venv and the reference recording are not in git; without it the update's clone fails with an empty
"chatterbox:" error) and `CTS_RENDER_LOCK` to its `render.lock`.

```
node automation/episode-clip.mjs --eligible <episode-id>          # which formats the episode supports, and why not the rest
node automation/episode-clip.mjs <format> <episode-id> --plan     # the plan, no render, no lock
node automation/episode-clip.mjs <format> <episode-id> [--key k]  # build and audit it
```

It writes `studio/drafts/<id>/clips/<key>/` (`clip.mp4`, `clip-upload.mp4` under 10 MB for TikTok's web
uploader, `cover.jpg`, `cover-grid.jpg`, `caption.txt`, `sources.json`, `work/timeline.json`, `audit.md`)
and records the clip under `clips` in `episode.json`. It does not wait: while a render or an audit runs it returns
busy without starting, the command line exits 4, and the run carries on without that clip (the next run tries
again). It holds `render.lock` while it builds; one at a time on this PC. A clip that
cannot meet its format's rules is held with the reason, as the reel is, and is never replaced by
anything else. A build that crashes is held "build failed: ..." and a clip whose audit is not clean is
held with the findings; neither is left "building" or "built". The audit is the reel's, generalised:
narration diffed against the script, recordings checked for levels and joins, every cut in a pause, the
format's length range, and any status sentence the script has carried in the clip.

**The gates.** `reel-real/gate.mjs` is the only rule any poster uses. `clipReady` passes a clip only
when its status is `built`, its `clip.mp4` exists, it was built after the episode's audio was last
audited, it was audited after its files were last written, and that audit was clean; a series part
passes only when every part of the set does. `reelReady` asks the same of the weekly reel (`reel.mp4`,
`reelReal.builtAt` or else the file's time, `reelReal.audit`). The daily rotation also takes a weekly
reel only when `reelReal.rules` is 2, which `episode-reel-real.mjs` records since blur-by-default and the
caption rule; an older one is left out with "built before blur-by-default and the caption rule; rebuild
with episode-reel-real.mjs" and listed in the Monday message. A clip is never posted that has not passed
since it was built; a repaired or re-voiced episode makes its old clips fail until they are rebuilt.

**The opening** (`reel-real/opening.mjs`, 2026-12-22). The rotation takes no clip, and no weekly reel, unless
one large line is on screen from the first frame for a second and a half, everything shown in the first five
seconds is footage or a photograph (no document, map or title card), and no page of text is held longer than
five seconds. `clips-plan.mjs` leaves out one that breaks it and `clips-post.mjs today` calls it not ready, with
the reason. It reads `hook` and `shots` in the clip's `work/timeline.json`; a clip built by hand writes them as
`{ text, from, to }` and `{ kind, from, to }`. The weekly builder gives its first five seconds to the released video when the
episode has one. Why: TikTok's own numbers that day had most viewers leaving at 0:02 of the Petito clip, the
frame where her face cut to a page that stayed up for seven seconds (3.2% finished it; the Maura Murray clip,
her face for 5.5 seconds under one plain sentence, 8.6%). The openings looked at on four
big accounts all had a face or real footage with a large line over it, and every reel this builder had made
opened on a page, a map or a title card. The cause of the drop is a reading of two small clips, not a test. Agency photos are small: fill the width and put the photo's own blur behind it, never a
small picture in a black frame. A released recording opens on its strongest second, and plays whole in its place later.

**The queue** (`clips-queue.json`, `clips-views.json`, `clips-plan.mjs`). The queue holds the next 14
days of slots, `queued`, `scheduled`, `posted`, `held` or `skipped`. Posted slots are never trimmed:
the file is the record of what went out, with each platform's link or `failed:reason`. Rules: no format
two days running, none more than twice in a week, no case two days running, and the same piece of
material is never the centre of two clips. A piece of material is the file itself, by its bytes: the same
PDF in two episodes of one case is one piece, and so is a footage-library clip. An approved update goes in
ahead of the queue on the first of the next six days with no update and no clip of its case beside it. The back catalog goes most-viewed case first
(`clips-views.json` `views`), then the formats a case has not had. A day with nothing eligible is
`skipped`, never filled; under ten days queued is a line in the Monday message. A case with an approved
update or a correction dated after its episode that changes where the accused stands is stale and its
queued clips are held until the episode is corrected and they are rebuilt. `clips-views.json` `posted`
lists the episodes whose weekly reel is already on TikTok, which keeps them out of the pool; it only
grows. See the plan with `node automation/clips-plan.mjs [--json]` (writes nothing). Every clips "today"
is the Chicago date.

**The week.** `episode-weekly.mjs` builds the next fortnight's clips after the Monday episode (`clips-week.mjs`;
`--clips-only` runs just that, `--dry` prints the plan and the reels left out, and writes and sends
nothing) and sends its own Telegram message: the seven slots, the clips held and why, and the weekly
reels left out of the rotation. The footage hunt runs first for the new episode and is stopped after
45 minutes; each of its yt-dlp calls has its own limit. Series parts are listed only for the new
episode. A held clip is tried again when what it was built from changes, and a "build failed" hold
once a week, at most 20 builds a run. The clip step never changes the job's exit code.

**The daily task.** A Claude desktop scheduled task on mainpc at 17:30 Central, owned by that task alone
(`cron/README.md`); its prompt is committed as `automation/cron/clips-post-task.md` and the task itself
is created at merge. It was off from 2026-12-15 and is on again since 2026-12-24 at Cory's yes, for clips
built by hand to the one-moment standard only (`format` `moment`): it builds nothing, and it leaves any
other format in the queue alone. It asks `node automation/clips-post.mjs today --json` what is due, posts
through Chrome, and writes the result back with `clips-post.mjs mark`. A hand-built clip goes into its
slot as `scheduled`, which the planner never moves. (`episode-clip.mjs --updates` still builds update
clips when run by hand; exit 4 means a render or audit is running.)

- `today` lists a slot from the last 7 days whose post failed (only the platforms still owed) before
  today's, each with `ready` from the gate, `upload`, `cover`, `caption`, `aiLabel`, `ref` and
  `notified`. Exit 2 means nothing is ready; exit 1 means it could not read the queue, and the task stops
  and tells Cory. Nothing is posted that `today` did not mark ready. An item that is not ready is told to
  Cory once, then marked `mark <date> --notified`.
- TikTok: the active handle must be `crimetimesnacks` (`data.username` from
  `fetch('/passport/web/account/info/')`; two accounts share the profile, and the task never switches or
  signs out; a wrong handle stops the run and tells Cory). AI-generated content is on for cloned
  narration. The post is confirmed by the "Video published" toast and by Studio's post list, which is
  also checked before any retry for a caption carrying the item's `ref`, so a clip is never posted twice
  (2026-12-09).
- Instagram: the Chrome window is made visible first (a video attach fails when it is minimized), the
  active profile is checked with the `instagram-profiles` skill (on another profile the task switches to
  crimetimesnacks for the post and back afterwards, Cory 2026-12-15), and the reel goes up with its cover
  and caption. If it fails, TikTok's post stands, Cory gets one line, and the next run tries it again
  before anything new. The Graph API stays optional.
- `mark <date> --tiktok <url|failed:reason> --instagram <url|failed:reason>` writes onto the queue slot
  and nothing else; a stop is marked `failed:<reason>` so the next run tries again, and `mark` will not
  write `failed:` over a recorded link without `--force`. A posted episode reel's id also goes into
  `clips-views.json` `posted`. No draft is written by posting. On Mondays the task reads TikTok Studio's
  view counts and runs `clips-post.mjs views --json <file>`, which rewrites `views` and adds to `posted`.

## The trailer reel

`episode-trailer.mjs` (run by the Instagram step, or on its own) cuts the post
Cory actually wants: the shape of his JonBenet trailer.

1. **Cold open.** If the episode folder holds `coldopen.mp3` (or wav, m4a, mp4)
   plus a one-line `coldopen.txt` label ("911 call, December 26, 1996. Public
   record."), the first eight seconds play over black with a slow red pulse and
   the label. Without one, the hook line from the episode opens the trailer.
2. **Title slam.** The theme's first three seconds under the wordmark, the
   episode title, and the tape.
3. **The lines.** Gemini Flash reads the transcript and picks the two or three
   most gripping self-contained lines (never the opener, never the ending). Each
   plays in Cory's voice over the case's real footage, a slow push on a photograph
   saved to the folder (`saved-*.jpg`; never the cover or card, which carry their
   own type), or the dark ground, the words landing on screen as they are spoken,
   a faint drone under. Nothing is generated: until 2026-09-27 a thin folder was
   filled with Gemini scene stills (`bg-*`), so every trailer before then shows an
   invented place behind a real case. The words on screen are the script's, since
   `transcript.json` became the script timed to the recording on 2026-09-24; before
   that they were the transcriber's, which put "Murdoch" and "Polanyuk" on screen.
4. **End card.** "New episode. Link in bio.", the site, and the case's plug if
   `cases.json` has one (the Zodiac episode plugs thezodiacarchive.com).

Rendered by recording `studio/templates/trailer.html` in Playwright at 1080x1920,
then muxed with the audio timeline in ffmpeg at -14 LUFS. About 20 to 30 seconds.
`trailer.mp4` was what Post sent to Instagram until 2026-12-09; the weekly reel above replaced
it for every episode that has one.

**Each line is found in the audio before it is cut.** The script-timed transcript
is exact in its words and approximate in its times, and cutting on those times
started lines a word late or ran them into the next sentence. So a window around
each line is transcribed with word timings (`asr_words.py`, the audit's model, about
a minute per trailer on this CPU), the script is aligned against what was heard,
and the cut runs from just before the first word to just after the last. A common
word ("the", "a") also matches its twin in the sentence next door, so a match
stranded away from the rest is dropped, and the cut never reaches back across a
breath long enough to be a sentence break. The words land on screen at the times
they were heard. `episode.json` keeps `trailer.cuts` and `trailer.timeline`.

**A person can choose the lines:** `--picks 12,87,119` (transcript segment numbers,
hook first). The picker is told that a line will be heard with nothing around it,
so no what-ifs, no defence theory posed as settled, nothing that points at someone
never charged, and nothing that feeds a theory the episode rejects. It still gets
that wrong sometimes, so read the lines before posting.

## Projects (research that is not an episode yet)

Projects live in `automation/studio/projects/<id>/`: `notes.md` (every clipping
with its source and time), the PDFs and images you save, `chat.json`. In the
studio, the Projects section lists them; each has Notes (editable), Files, and
Ask. In the shell, right-click any page: **Save page as PDF to project** (the
page is printed to PDF by Chromium and filed, with a note), **Save selection to
project** (the highlighted text with source), **Save image to project**, or
**New project from this page**.

- **Ask** sends the notes, PDFs and images (under about 18 MB) to Gemini Flash
  with the history; it answers only from the project and says when the material
  does not cover something.
- **Export for NotebookLM** writes one Markdown file (notes, faithful summaries
  of each PDF, the questions asked) to the project folder. NotebookLM has no API;
  open it from Sites in the shell and paste or upload. The PDFs themselves upload
  to NotebookLM directly.
- **Turn into episode** converts the project into research notes for the
  pipeline and starts a twenty-minute script from them, so an episode can be
  written from your own reading rather than from Wikipedia.

## Posts that are not episodes (studio/posts/)

Instagram carousels and single cards for @crimetimesnacks that stand on their
own: a case update, a plea, an anniversary. Each post is a folder under
`automation/studio/posts/<date>-<slug>/` with a `post.json` spec, an optional
background image, and the rendered `slide-N.jpg` files plus `caption.txt`.

    node automation/social-post.mjs --new "Courtney Clenney: no trial"   scaffold a spec
    node automation/social-post.mjs <post-id>                              render 1080x1350 slides + caption.txt
    node automation/social-post.mjs --list

Slide kinds: `hook` (photo background, big Bebas line, eyebrow), `text` (dark,
body paragraphs), `end` (reveal plus the kicker and footer with the handle and
domain). Inline `<span class="r">` turns a phrase red, `<span class="q">`
makes it quiet. Backgrounds come from `gen-image.mjs --out <file> --aspect 4:5`.

The spec and caption are versioned; renders are ignored by git and regenerate.
Every fact on a slide is checked against at least two current sources before
the post is approved. Statuses: draft, approved, posted, rejected.

## The Instagram board (/instagram)

The studio serves a second page at `http://127.0.0.1:4177/instagram`, which
the shell shows as its Instagram workspace. It lists the CrimeTimeSnacks posts
above (render, approve, mark posted, edit caption, Post) and, below them, the
portfolio queue from `D:/Dev/GitHub/ig-studio` (`content/queue.json`, renders
in `out/`): a 3-wide grid preview in publish order, Render, Preflight,
Re-capture, Build board, per-post status and captions.

Post opens Instagram in a shell tab with the file (or every slide of a
carousel) attached to the create dialog and the caption on the clipboard. The
Share button is yours; the studio never posts on its own.

Jobs that run in the ig-studio repo are declared in `ACTIONS` with a `cwd`.
Set `IG_STUDIO` in the environment if that repo moves.

## Security model of the local server

The studio runs pipeline scripts, so it is treated as a privileged local
service, not a web page:

- Binds to 127.0.0.1 only. A request whose Host header is not the loopback
  address is refused (421), which blocks DNS rebinding.
- Every non-GET request must carry `X-CTS: 1` and, when a browser sends an
  Origin, it must be the studio's own origin or a shell scheme. A web page in
  another tab cannot start jobs, write drafts, or approve updates.
- `/site/` serves only `images/`, `css/`, `js/`, `audio/`, `videos/`. No
  `automation/`, no dotfiles, no traversal.
- File routes accept plain names only and refuse dotfiles.
- JSON bodies are capped at 1 MB; uploads at 200 MB.
- The UI ships with a Content-Security-Policy, X-Frame-Options DENY and
  nosniff.
- In the shell, the `cts-shell://` and `cts-file://` schemes answer only pages
  we ship (file://, the studio origin, the shell schemes). `cts-file` serves
  media from the ig-studio out folder, drafts, projects and posts, nothing
  else. Web tabs cannot navigate to file:// or the shell schemes.

`npm run test:studio` starts a throwaway server and checks all of the above.


## What the studio refuses to do

These are enforced in the server and the scripts, not only by a disabled button, because
the button is not the only way in (the shell, the weekly task and curl all reach the same
routes):

- **Publish with unticked claims.** `episode-publish.mjs` counts `factsToVerify` against
  `factsChecked` and exits 2, and `/api/run` answers 409. The weekly job passes
  `--skip-facts` explicitly, so any bypass is visible in the log.
- **Report a publish that did not happen.** The checkout is synced with origin *before*
  anything is written; the episode is only marked `published` once `git push` succeeds.
  A failed push leaves it `committed`, exits non-zero, and the studio says so. Press
  Publish again to retry; the built files are reused.
- **Commit the whole working tree.** Publishing stages only what it produces. The voice
  reference, theme tracks, research projects and browser downloads are gitignored: this
  is a public repo.
- **Run a page from a folder anyone can write to.** Files in drafts, projects, posts and
  the ig out folder are served inline only when they are media, PDF, JSON or text.
  `.html` and `.svg` download instead, with nosniff, so a planted page cannot run in the
  studio's own origin and use its write access.
- **Lock an episode after a crash.** A `tts` folder that has not changed for half an hour,
  or that holds `failed.txt`, is reported as a stopped render, not a running one. The
  episode shows what went wrong and offers to start again, and the render resumes from
  the paragraphs already voiced.

## Community: what stops the endpoint being an email cannon

`/api/community/follow` is public and every call sends real mail, so a send is claimed
with one conditional UPDATE on `cts_members.last_mail_at`: one mail per address per ten
minutes, and two simultaneous requests cannot both win the row. The answer to the caller
is the same either way, so nothing is revealed about who is already a member.

    node automation/community/test-cooldown.mjs   # writes one throwaway .invalid member and deletes it

That test hits the live database, so it is deliberately not part of `npm test`.
(`npm run test:community` is the community zone's unit tests, which touch no database.)

## Recovering from the two failures that actually happen

- **The voice render died.** Open the episode. The red panel says why. "Start the voice
  again" re-uses every paragraph already rendered, so a five-hour job that died at hour
  four finishes in minutes.
- **The push failed.** Publish says so and the episode stays `committed`. Fix the repo
  (usually `git status` shows a conflict from the six-hourly CI sync), then press Publish
  again: it skips the build and just pushes.
