# Daily clip posting (the scheduled task's prompt)

Run from the main checkout of the crimetime repo (D:\Dev\GitHub\crimetime). Claude desktop scheduled
task on mainpc, daily at 17:30 America/Chicago; the slot itself is 18:00. This file is the prompt: the
task reads it and does what it says, in order. No emojis anywhere, in captions, Telegram lines or
files. Spec: docs/superpowers/specs/2026-12-13-short-video-formats-design.md, "Posting".

To tell Cory something (one plain line, no emojis), run from the repo root:
`node -e "import('./automation/notify-cory.mjs').then(m => m.notifyCory('<line>'))"`

## Rules that hold for every step

- Never post a clip that `clips-post.mjs today` did not mark `ready`. The gate (`clipReady`,
  `reelReady`) is the only rule; do not work around it, rebuild a clip by hand, or pick another file.
- TikTok: the Chrome profile holds two accounts. The active handle must be `crimetimesnacks`. If it is
  anything else, stop, tell Cory with notifyCory, and post nothing. Never switch accounts, never sign out.
- Instagram: the active profile must be the crimetimesnacks profile, checked with the
  `instagram-profiles` skill. If it is another profile, stop that platform, tell Cory, and never switch it.
- Never retry a post without first looking at the platform's own list of posts (below). A clip is never
  posted twice; the double post of 2026-12-09 is why.
- Never enter a password or a code. If a sign-in page appears, stop and tell Cory.

## Steps

1. Case updates. Run `node automation/episode-clip.mjs --updates`. It builds a clip for each update
   approved since yesterday, waits on any clone render or audit first, and builds nothing when none are
   eligible. Do not run it twice, and do not start another render yourself. If it reports a hold, carry
   on; the held clip is not in the queue.
2. Today's list. Run `node automation/clips-post.mjs today --json`. It lists, first, any slot from the
   last 7 days whose Instagram (or TikTok) post failed, with only the platforms still owed in
   `platforms`, then today's slot with both. Exit 2 means nothing is ready: stop. If today's slot is not
   ready, tell Cory once, with its `reason`, and post nothing for it. A missed slot that is ready is still
   posted, for its owed platform only.
3. For each ready item, in order, post to each platform in its `platforms`. The item gives `upload` (the
   file under 10 MB), `cover` (a jpg), `caption` (the text, which already names the episode and credits
   the material) and `aiLabel`.
4. TikTok, in Chrome.
   - Open tiktok.com/tiktokstudio/upload. On that page run
     `fetch('/passport/web/account/info/').then(r => r.json())` and read the handle. It must be
     `crimetimesnacks`; otherwise stop and notify Cory (never switch).
   - Before uploading, open Studio's post list (tiktok.com/tiktokstudio/content). If a post with this
     caption's first line already exists, today's clip is already up: do not post it again; take its link
     and go to `mark`.
   - Attach `upload`, paste `caption`, and set the cover to `cover` if the page offers it.
   - When `aiLabel` is true, turn "AI-generated content" on in the post settings. When it is false (the
     on-camera clip, no cloned voice) leave it off.
   - Post. Take a screenshot and look for the "Video published" toast. No toast is not a failure yet:
     open the post list and look for the post. Retry only if it is not in the list.
   - The link is the post's URL from the post list. A failure is `failed:` and one short reason.
5. Instagram, in Chrome, as the reels have gone up since 2026-09.
   - Make the Chrome window visible first (restore it if it is minimized, bring it to the front). A video
     attach fails in a minimized window.
   - Check the active profile with the `instagram-profiles` skill. It must be crimetimesnacks.
   - Look at the profile's recent reels before any retry; if the clip is already there, take its link.
   - Create a reel: attach `upload`, set `cover` as the cover, paste `caption`. Share.
   - The link is the reel's permalink. If it fails, TikTok's post stands: the failure is `failed:` and a
     short reason, and the next run tries Instagram again before it posts anything new.
6. Mark each item as soon as its platforms are done, before the next item:
   `node automation/clips-post.mjs mark <date> --tiktok <url|failed:reason> --instagram <url|failed:reason>`
   Give only the platforms you attempted for that item (a retry of Instagram passes `--instagram` alone,
   so TikTok's link stays). The date is the item's `date`. Send Cory one line only when something
   failed, naming the clip and the reason.
7. Monday only. Read the view counts from TikTok Studio's content list (the account that is checked as
   above). Write one JSON file in the scratchpad: `{ "views": { "<canonical case slug>": <views> },
   "posted": ["<episode id>"] }`, views summed per case (a case with two reels carries their sum), and
   `posted` the episode ids of every weekly reel on the account. Do not guess an episode id: leave a reel
   out if it cannot be matched. Run `node automation/clips-post.mjs views --json <file>`. The next
   Monday build uses the new numbers.
8. Do not commit or push.
