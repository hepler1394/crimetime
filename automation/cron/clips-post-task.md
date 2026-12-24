# Daily clip posting (the scheduled task's prompt)

Run from the main checkout of the crimetime repo (D:\Dev\GitHub\crimetime). Claude desktop scheduled
task on mainpc, daily at 17:30 America/Chicago; the slot itself is 18:00. This file is the prompt: the
task reads it and does what it says, in order. No emojis anywhere, in captions, Telegram lines or
files. Spec: docs/superpowers/specs/2026-12-13-short-video-formats-design.md, "Posting".

To tell Cory something (one plain line, no emojis), run from the repo root:
`node -e "import('./automation/notify-cory.mjs').then(m => m.notifyCory('<line>'))"`

## Rules that hold for every step

- Post only an item whose `format` is `moment`: a clip built by hand to the standard of the Petito clip Cory
  approved on 2026-12-17. Every other format is built automatically, and those are the clips he rejected on
  2026-12-15. An item of another format is left alone: not posted, not marked, nobody told.
- Never post a clip that `clips-post.mjs today` did not mark `ready`. The gate (`clipReady`,
  `reelReady`) is the only rule; do not work around it, rebuild a clip by hand, or pick another file.
- TikTok: the Chrome profile holds two accounts. The active handle must be `crimetimesnacks`. If it is
  anything else, stop, tell Cory with notifyCory, and post nothing. Never switch accounts, never sign out.
- A stop is recorded. Whenever a rule here stops a platform for an item (the wrong account or profile, a
  sign-in page, a page that will not load), mark `failed:<reason>` on every platform the stop kept from
  posting, before you stop (step 6), so the next run tries them again. A stop that ends the item for both
  platforms marks both, in one `mark` call (`--tiktok failed:<reason> --instagram failed:<reason>`): a
  TikTok wrong-account stop before anything was posted marks both, because Instagram is not tried either.
  A platform that was already posted keeps its link. A slot with nothing recorded is due on its own day
  only and would otherwise be lost.
- Instagram: the reel goes on the crimetimesnacks profile. All of Cory's Instagram profiles share one login in
  that Chrome, and other work leaves it on baseline_news. If it is on another profile, switch to
  crimetimesnacks for the post and switch back afterwards (Cory, 2026-12-15: "yes switch it and switch back").
  Switch the way the `instagram-profiles` skill says: match the switcher row on the exact lowercase username
  `crimetimesnacks`, never on a display name, never `coryhepla` (frozen); then confirm `ds_user_id` is
  37423818383 before anything is attached. Never sign out. If crimetimesnacks is not in the switcher or the
  switch does not take, stop that platform, mark it `failed:` and tell Cory. TikTok is different: it never
  switches (above).
- Never retry a post without first looking at the platform's own list of posts (below). A clip is never
  posted twice; the double post of 2026-12-09 is why.
- Never enter a password or a code. If a sign-in page appears, stop and tell Cory.

## Steps

1. Build nothing. Case-update clips are off since 2026-12-24 (they are automatic, and would go out on any
   day, unwatched): do not run `episode-clip.mjs --updates`, and do not start any render yourself.
2. Today's list. Run `node automation/clips-post.mjs today --json`. It lists, first, any slot from the
   last 7 days whose Instagram (or TikTok) post failed, with only the platforms still owed in
   `platforms`, then today's slot with both.
   - Exit 1 means the helper could not read the queue or the drafts: stop, post nothing, and tell Cory
     the error line it printed.
   - Exit 2 means nothing is ready. Still read the list: each item that is not ready and whose `notified`
     is false is told to Cory once, in one line with its `date`, `key` and `reason`; then run
     `node automation/clips-post.mjs mark <date> --notified` for it so no later run tells him again.
     Post nothing, and stop.
   - Exit 0: the same for any item in the list that is not ready (tell Cory once when `notified` is
     false, then mark `--notified`), and post the ready ones. A missed slot that is ready is still
     posted, for its owed platform only.
3. For each ready item, in order, post to each platform in its `platforms`. The item gives `upload` (the
   file under 10 MB), `cover` (a jpg), `caption` (the text, which already names the episode and credits
   the material, and ends with the line `Ref: <ref>`), `aiLabel` and `ref`, the clip's own reference.
4. TikTok, in Chrome.
   - Open tiktok.com/tiktokstudio/upload. On that page run
     `fetch('/passport/web/account/info/').then(r => r.json())` and read the handle from the response's
     `data.username` field. It must be `crimetimesnacks`; otherwise mark the item
     `--tiktok failed:wrong account <handle> --instagram failed:wrong account <handle>` (one `mark` call; Instagram
     is not tried either, so it is marked too, when it is in the item's `platforms`), stop and notify Cory (never switch).
   - Before uploading, open Studio's post list (tiktok.com/tiktokstudio/content) and look for the item's
     `ref` in the captions of the posts from the last 8 days (open a post to read its whole caption when
     the list cuts it short). The clip is already up only if a caption contains this `ref`; then do not
     post it again: take that post's link and go to `mark`. Two clips of one episode can open on the same
     sentence, so never match on the first line.
   - Attach `upload`, paste `caption`, and set the cover to `cover` if the page offers it.
   - When `aiLabel` is true, turn "AI-generated content" on in the post settings. When it is false (the
     on-camera clip, no cloned voice) leave it off.
   - Post. Take a screenshot and look for the "Video published" toast. No toast is not a failure yet:
     open the post list and look for the post. Retry only if it is not in the list.
   - The link is the post's URL from the post list. A failure is `failed:` and one short reason.
5. Instagram, in Chrome, as the reels have gone up since 2026-09.
   - Make the Chrome window visible first (restore it if it is minimized, bring it to the front). A video
     attach fails in a minimized window.
   - Read the active profile with the `instagram-profiles` skill and note which one it is. If it is not
     crimetimesnacks, switch to crimetimesnacks as the rule above says and confirm `ds_user_id` 37423818383.
   - Look at the profile's recent reels before any retry; if one's caption contains the item's `ref`, the
     clip is already there: take its link.
   - Create a reel: attach `upload`, set `cover` as the cover, paste `caption`. Share.
   - The link is the reel's permalink. If it fails, TikTok's post stands: the failure is `failed:` and a
     short reason, and the next run tries Instagram again before it posts anything new.
   - If you switched, switch back to the profile you found, after the last Instagram item (posted or failed),
     and confirm it by `ds_user_id`. If the switch back does not take, tell Cory which profile it is left on.
6. Mark each item as soon as its platforms are done, before the next item:
   `node automation/clips-post.mjs mark <date> --tiktok <url|failed:reason> --instagram <url|failed:reason>`
   Give only the platforms you attempted for that item (a retry of Instagram passes `--instagram` alone,
   so TikTok's link stays). The date is the item's `date`. A stop is marked the same way, with
   `failed:` and the reason. `mark` refuses to write `failed:` over a link already recorded; never pass
   `--force` unless Cory asked for it. Send Cory one line only when something failed, naming the clip
   and the reason.
7. Monday only. Read the view counts from TikTok Studio's content list (the account that is checked as
   above). Write one JSON file in the scratchpad: `{ "views": { "<canonical case slug>": <views> },
   "posted": ["<episode id>"] }`, views summed per case (a case with two reels carries their sum), and
   `posted` the episode ids of every weekly reel on the account. Do not guess an episode id: leave a reel
   out if it cannot be matched. Run `node automation/clips-post.mjs views --json <file>`. The next
   Monday build uses the new numbers.
8. Do not commit or push.
