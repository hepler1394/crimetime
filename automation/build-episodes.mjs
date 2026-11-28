#!/usr/bin/env node
// Generates episodes.html + /episodes/*.html from episodes.json (the imported
// feed), and refreshes the homepage HOME-EPISODES + HOME-STATS regions.
// Uses the shared 2026 shell (automation/shell.mjs) — the design lives there.
// Run: node automation/build-episodes.mjs

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { SITE, APPLE, esc, head, header, footer, tape, scripts, mark, summaryOf, followForm, caseFileForm } from "./shell.mjs";
import { canonicalCases } from "./case-canon.mjs";
import { thumb } from "./thumbs.mjs";

// Transcript for a slug (automation/transcripts/<slug>.json), if it exists.
async function loadTranscript(slug) {
  try {
    return JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), "transcripts", `${slug}.json`), "utf8"));
  } catch { return null; }
}

const fmtTs = (t) => {
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
};

// Group Whisper segments into readable paragraphs (silence gap or length break).
function transcriptParas(segments) {
  const paras = [];
  let buf = [], start = segments[0]?.start || 0, lastEnd = segments[0]?.start || 0;
  const flush = () => {
    if (buf.length) paras.push({ start, text: buf.join(" ") });
    buf = [];
  };
  for (const s of segments) {
    if (buf.length && (s.start - lastEnd > 2.5 || buf.join(" ").length > 480)) flush();
    if (!buf.length) start = s.start;
    buf.push(s.text);
    lastEnd = s.end;
  }
  flush();
  return paras;
}

function transcriptBlock(t) {
  if (!t?.segments?.length) return "";
  const paras = transcriptParas(t.segments);
  return `
        <details class="transcript" id="transcript">
            <summary><i class="fas fa-file-lines" aria-hidden="true"></i> Read the full transcript <span class="kbd-hint">(${paras.length} sections &middot; tap any line to jump the player there)</span></summary>
            <p class="kbd-hint" style="margin:0.8rem 0 1rem;">${esc(t.note || "Auto-transcribed; may contain minor errors.")}</p>
${paras.map((p) => `            <p class="transcript-para" data-t="${Math.floor(p.start)}"><span class="transcript-ts">${fmtTs(p.start)}</span> ${esc(p.text)}</p>`).join("\n")}
        </details>`;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const fmtDate = (iso) =>
  iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "";
const fmtDur = (d) => (d ? d.replace(/^00:/, "") : "");
const epUrl = (ep) => `/episodes/${ep.slug}.html`;
const trunc = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s);

// summaryOf (shell.mjs) drops the "Hey everyone, Cory here." opening from cards, meta
// descriptions and JSON-LD. The episode page itself still prints the description whole.
// Cut on a word boundary for a meta description; .slice(0, 200) ended mid-word.
function clip(t, n = 155) {
  if (t.length <= n) return t;
  const cut = t.slice(0, n), sp = cut.lastIndexOf(" ");
  return `${(sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.–-]+$/, "")}…`;
}

// Case pages, from the snapshot build-cases.mjs keeps. Only a case whose episode exists is
// published (indexed, linked); the same rule as build-cases.mjs.
// A case with several rows in the database is one page (case-canon.mjs): the episode points
// at that page, whichever row it was linked to.
let caseByEpisode = {};
try {
  const here = dirname(fileURLToPath(import.meta.url));
  const live = JSON.parse(await readFile(join(here, "cases-live.json"), "utf8"));
  const published = JSON.parse(await readFile(join(here, "episodes.json"), "utf8")).episodes || [];
  caseByEpisode = canonicalCases(live.cases || [], published).byEpisode;
} catch { /* no snapshot: no case links */ }

// Words that say which case an episode is about, for "More from this case" ordering.
const STOP = new Set("the a an and of in on at to for from with family murder murders case cases update part years thirty eight names brothers disappearance interrogation apartment".split(" "));
const keyWords = (t) => new Set(String(t).toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));

/* ---------------------------------------------------------- episode cards */
const durSeconds = (d) => {
  if (!d) return 0;
  const parts = String(d).split(":").map(Number);
  return parts.reduce((n, x) => n * 60 + (x || 0), 0);
};
const durISO = (d) => {
  const s = durSeconds(d);
  return s ? `PT${Math.floor(s / 60)}M${s % 60}S` : undefined;
};
// The running time on the <audio> element, in seconds. js/effects.js shows it in the player
// before any audio is fetched (every player is preload="none") and seeks against it.
const durAttr = (ep) => (durSeconds(ep.duration) ? ` data-duration="${durSeconds(ep.duration)}"` : "");

function gridCard(p, ep) {
  return `                <article class="episode-card" data-categories="true-crime" data-date="${esc(ep.date || "")}" data-seconds="${durSeconds(ep.duration)}">
                    <a href="${epUrl(ep)}" aria-label="${esc(ep.title)}"><img src="${esc(ep.card || ep.image)}" alt="Cover art: ${esc(ep.title)}" class="episode-image" loading="lazy" decoding="async" width="600" height="600"></a>
                    <div class="episode-content">
                        <div class="episode-badges">
                            <span class="episode-badge">True Crime</span>
                            ${ep.duration ? `<span class="episode-badge"><i class="far fa-clock" aria-hidden="true"></i> ${esc(fmtDur(ep.duration))}</span>` : ""}
                        </div>
                        <h3 class="episode-title"><a href="${epUrl(ep)}" style="color:inherit;text-decoration:none;">${esc(ep.title)}</a></h3>
                        <p class="episode-date"><i class="far fa-calendar-alt" aria-hidden="true"></i> ${esc(fmtDate(ep.date))}</p>
                        <p class="episode-description">${esc(trunc(summaryOf(ep.description), 220))}</p>
                        <audio preload="none" controls${durAttr(ep)}>
                            <source src="${esc(ep.audio)}" type="${esc(ep.audioType)}">
                        </audio>
                        <div class="episode-actions">
                            <a href="${epUrl(ep)}" class="btn btn-primary btn-sm">Open Case</a>
                            <div class="episode-stats">
                                <a href="${ep.spotifyUrl || p.spotifyUrl}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none;">${mark("spotify", 16)} Spotify</a>
                                <a href="${APPLE}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none;">${mark("applepodcasts", 16)} Apple</a>
                            </div>
                        </div>
                    </div>
                </article>`;
}

/* ------------------------------------------------------------- episodes.html */
function page({ podcast: p, episodes }) {
  const sorted = [...episodes].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const itemsLd = `\n    <script type="application/ld+json">\n${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: sorted.map((ep, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: { "@type": "PodcastEpisode", name: ep.title, url: `${SITE}/episodes/${ep.slug}.html`, datePublished: ep.date },
    })),
  }, null, 2)}\n    </script>\n    <script type="application/ld+json">\n${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
      { "@type": "ListItem", position: 2, name: "Episodes", item: `${SITE}/episodes.html` },
    ],
  })}\n    </script>`;

  return `${head({
    title: "Episodes | CrimeTimeSnacks • A True Crime Podcast",
    description: "Every episode of CrimeTimeSnacks — true crime cases explored in detail. Listen here, on Spotify, or on Apple Podcasts.",
    canonicalPath: "/episodes.html",
    extraHead: itemsLd,
  })}
<body>
${header("episodes")}
    <main id="main-content">
    <section class="page-hero">
        <div class="container">
            <p class="eyebrow" style="justify-content:center;">${esc(String(episodes.length))} Episodes on File</p>
            <h1 class="page-title">The Case <span class="text-red">Files</span></h1>
            <p>Every case, explored in detail. Press play right here, or take it to Apple Podcasts or Spotify.</p>
        </div>
    </section>

${tape()}

    <section class="container" style="padding-top:1rem;">
        <div class="episodes-toolbar">
            <div class="search-container">
                <input type="search" id="episode-search" aria-label="Search episodes" placeholder="Search cases">
                <button aria-label="Search"><i class="fas fa-search" aria-hidden="true"></i></button>
            </div>
            <div style="display:flex;align-items:center;gap:0.8rem;">
                <label for="episode-sort" class="kbd-hint">Sort</label>
                <select id="episode-sort" aria-label="Sort episodes">
                    <option value="new">Newest first</option>
                    <option value="old">Oldest first</option>
                    <option value="long">Longest</option>
                    <option value="short">Shortest</option>
                </select>
            </div>
        </div>
        <h2 class="sr-only">All episodes</h2>
        <div class="episode-grid" id="episode-grid">
${sorted.map((ep) => gridCard(p, ep)).join("\n")}
        </div>
        <p id="episode-empty" style="display:none;color:var(--cts-muted);text-align:center;padding:2.5rem 0;">No cases match that search.</p>
    </section>
    </main>

${footer({ spotifyUrl: p.spotifyUrl })}

${scripts()}
    <script>
    (function () {
        var grid = document.getElementById('episode-grid');
        var cards = Array.prototype.slice.call(grid.querySelectorAll('.episode-card'));
        var box = document.getElementById('episode-search');
        var sort = document.getElementById('episode-sort');
        var empty = document.getElementById('episode-empty');
        function apply() {
            var q = (box.value || '').toLowerCase();
            var mode = sort.value;
            var visible = 0;
            cards.sort(function (a, b) {
                var da = a.getAttribute('data-date') || '', db = b.getAttribute('data-date') || '';
                var sa = parseInt(a.getAttribute('data-seconds') || '0', 10), sb = parseInt(b.getAttribute('data-seconds') || '0', 10);
                if (mode === 'old') return da.localeCompare(db);
                if (mode === 'long') return sb - sa;
                if (mode === 'short') return sa - sb;
                return db.localeCompare(da);
            }).forEach(function (c) {
                grid.appendChild(c);
                var hit = !q || c.textContent.toLowerCase().indexOf(q) > -1;
                c.style.display = hit ? '' : 'none';
                if (hit) visible++;
            });
            empty.style.display = visible ? 'none' : '';
        }
        box.addEventListener('input', apply);
        sort.addEventListener('change', apply);
    })();
    </script>
</body>
</html>
`;
}

/* --------------------------------------------------------- episode pages */
function episodeLd(p, ep) {
  const ld = {
    "@context": "https://schema.org",
    "@type": "PodcastEpisode",
    name: ep.title,
    datePublished: ep.date,
    description: clip(summaryOf(ep.excerpt || ep.description), 300),
    timeRequired: durISO(ep.duration),
    duration: durISO(ep.duration),
    image: /^https?:/.test(ep.image || "") ? ep.image : `${SITE}${ep.image}`,
    // Absolute: a bare "/audio/x.mp3" is not a URL to a structured-data reader.
    associatedMedia: { "@type": "MediaObject", contentUrl: /^https?:/.test(ep.audio || "") ? ep.audio : `${SITE}${ep.audio}`, encodingFormat: ep.audioType || "audio/mpeg", duration: durISO(ep.duration) },
    partOfSeries: { "@type": "PodcastSeries", name: "CrimeTimeSnacks", url: `${SITE}/`, webFeed: `${SITE}/feed.xml` },
    author: { "@type": "Person", name: p.author || "Cory" },
    inLanguage: "en",
    url: `${SITE}${epUrl(ep)}`,
  };
  const crumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
      { "@type": "ListItem", position: 2, name: "Episodes", item: `${SITE}/episodes.html` },
      { "@type": "ListItem", position: 3, name: ep.title, item: `${SITE}${epUrl(ep)}` },
    ],
  };
  return `\n    <script type="application/ld+json">\n${JSON.stringify(ld, null, 2)}\n    </script>\n    <script type="application/ld+json">\n${JSON.stringify(crumbs)}\n    </script>`;
}

function shareRow(url, title) {
  return `        <div class="share-row">
            <span class="label">Share this case</span>
            <button class="share-btn" data-copy="${esc(url)}"><i class="fas fa-link" aria-hidden="true"></i> Copy Link</button>
            <a class="share-btn" href="https://twitter.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}" target="_blank" rel="noopener"><i class="fab fa-x-twitter" aria-hidden="true"></i> Post</a>
            <a class="share-btn" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}" target="_blank" rel="noopener"><i class="fab fa-facebook-f" aria-hidden="true"></i> Share</a>
            <a class="share-btn" href="mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(url)}"><i class="fas fa-envelope" aria-hidden="true"></i> Email</a>
        </div>`;
}

function relatedCard(ep) {
  return `                <a class="episode-card" href="${epUrl(ep)}" style="text-decoration:none;color:inherit;">
                    <img src="${esc(ep.card || ep.image)}" alt="" class="episode-image episode-image--strip" loading="lazy" decoding="async" width="640" height="640">
                    <div class="episode-content" style="padding:1rem 1.1rem;">
                        <h3 class="episode-title" style="font-size:1rem;">${esc(ep.title)}</h3>
                        <p class="episode-date"><i class="far fa-calendar-alt" aria-hidden="true"></i> ${esc(fmtDate(ep.date))}</p>
                    </div>
                </a>`;
}

// Under the player and the show notes: follow this case by email, in place, rather than a
// link to a page with a form on it. An episode with no case page gets the Sunday email.
function followBand(kase) {
  if (kase) return `        <div class="follow-band">
            <p class="follow-band-lead"><strong>Follow this case.</strong> Court dates, rulings and arrests by email, each checked against the article that reports it. One email a week at most. <a href="/cases/${esc(kase.slug)}.html">Open the case file</a></p>
            ${followForm(kase.slug, kase.aliases)}
        </div>`;
  return `        <div class="follow-band">
            <p class="follow-band-lead"><strong>The Case File.</strong> New episodes and blog posts in one email on Sunday. Nothing else, and one click to leave.</p>
            ${caseFileForm()}
        </div>`;
}

function episodePage(p, ep, sorted, transcript) {
  const desc = clip(summaryOf(ep.excerpt || ep.description || ""));
  const idx = sorted.findIndex((e) => e.slug === ep.slug);
  const prev = sorted[idx + 1]; // older
  const next = sorted[idx - 1]; // newer
  // Other episodes on the same case first (three JonBenet, two each on Moscow, Watts,
  // Menendez and Delphi), then the newest. It used to be the newest three regardless.
  const mine = keyWords(ep.title);
  const others = sorted.filter((e) => e.slug !== ep.slug);
  const same = others.filter((e) => [...keyWords(e.title)].some((w) => mine.has(w)));
  const related = [...same, ...others.filter((e) => !same.includes(e))].slice(0, 3);
  const kase = caseByEpisode[ep.slug];
  // Search titles: the bare episode name says nothing about what the page is. Keep it
  // under about 60 characters, where Google cuts.
  const bare = ep.title.replace(/^CrimeTimeSnacks:\s*/i, "");
  const longTitle = `${bare} | CrimeTimeSnacks True Crime Podcast`;

  return `${head({
    title: longTitle.length <= 62 ? longTitle : `${bare} | CrimeTimeSnacks`,
    description: desc,
    canonicalPath: epUrl(ep),
    ogImage: ep.image,
    ogType: "article",
    extraHead: episodeLd(p, ep),
  })}
<body>
${header("episodes")}
    <main id="main-content">
    <section class="episode-header">
        <div class="container">
            <div class="episode-badges" style="justify-content:center;display:flex;margin-bottom:0.9rem;">
                <span class="episode-badge">True Crime</span>
                ${ep.duration ? `<span class="episode-badge"><i class="far fa-clock" aria-hidden="true"></i> ${esc(fmtDur(ep.duration))}</span>` : ""}
            </div>
            <h1>${esc(ep.title)}</h1>
            <p class="episode-date" style="justify-content:center;margin-top:0.7rem;"><i class="far fa-calendar-alt" aria-hidden="true"></i> ${esc(fmtDate(ep.date))} &nbsp;&middot;&nbsp; ${esc(p.author)}</p>
        </div>
    </section>

    <div class="container" style="max-width:820px;margin:2.6rem auto;">
        <img src="${esc(ep.hero || ep.image)}" alt="Cover art: ${esc(ep.title)}" width="960" height="960" decoding="async" style="width:100%;height:auto;max-width:440px;display:block;margin:0 auto 2rem;border-radius:16px;border:1px solid var(--cts-line-strong);box-shadow:var(--shadow-2);">
        <audio preload="none" controls${durAttr(ep)}>
            <source src="${esc(ep.audio)}" type="${esc(ep.audioType)}">
        </audio>
        <div style="display:flex;gap:0.75rem;flex-wrap:wrap;margin:1.4rem 0 2rem;">
            <a href="${ep.spotifyUrl || p.spotifyUrl}" target="_blank" rel="noopener" class="btn btn-primary">${mark("spotify", 16)} Listen on Spotify</a>
            <a href="${APPLE}" target="_blank" rel="noopener" class="btn btn-secondary">${mark("applepodcasts", 16)} Apple Podcasts</a>
        </div>
        <p style="color:var(--cts-muted);line-height:1.85;font-size:1.02rem;">${esc(ep.description)}</p>
${followBand(kase)}
${transcriptBlock(transcript)}
${shareRow(`${SITE}${epUrl(ep)}`, `${ep.title} — CrimeTimeSnacks`)}
        <div class="episode-nav">
            ${prev ? `<a href="${epUrl(prev)}" class="btn btn-secondary btn-sm"><i class="fas fa-arrow-left" aria-hidden="true"></i> ${esc(trunc(prev.title, 26))}</a>` : "<span></span>"}
            <a href="/episodes.html" class="btn btn-secondary btn-sm">All Episodes</a>
            ${next ? `<a href="${epUrl(next)}" class="btn btn-secondary btn-sm">${esc(trunc(next.title, 26))} <i class="fas fa-arrow-right" aria-hidden="true"></i></a>` : "<span></span>"}
        </div>
    </div>

    <section class="container" style="margin-top:3.4rem;">
        <div class="section-head">
            <span class="file-no">Related</span>
            <h2>More Cases</h2>
            <span class="rule" aria-hidden="true"></span>
        </div>
        <div class="episode-grid" style="margin-top:1rem;">
${related.map(relatedCard).join("\n")}
        </div>
    </section>
    </main>

${footer({ spotifyUrl: p.spotifyUrl })}

${scripts(kase ? ["/js/community.js"] : [])}
</body>
</html>
`;
}

/* ------------------------------- homepage regions (spotlight + recent grid) */
function homeRecentCard(p, ep) {
  return `                <div class="episode-card" data-categories="true-crime">
                    <a href="${epUrl(ep)}" aria-label="${esc(ep.title)}"><img src="${esc(ep.card || ep.image)}" alt="${esc(ep.title)}" class="episode-image" loading="lazy" decoding="async"></a>
                    <div class="episode-content">
                        <div class="episode-badges">
                            <span class="episode-badge">True Crime</span>
                            ${ep.duration ? `<span class="episode-badge"><i class="far fa-clock" aria-hidden="true"></i> ${esc(fmtDur(ep.duration))}</span>` : ""}
                        </div>
                        <h3 class="episode-title">${esc(ep.title)}</h3>
                        <p class="episode-date"><i class="far fa-calendar-alt" aria-hidden="true"></i> ${esc(fmtDate(ep.date))}</p>
                        <p class="episode-description">${esc(trunc(summaryOf(ep.description), 150))}</p>
                        <div class="episode-actions">
                            <a href="${epUrl(ep)}" class="btn btn-primary btn-sm">Listen Now</a>
                            <div class="episode-stats"><span><i class="far fa-clock" aria-hidden="true"></i> ${esc(fmtDur(ep.duration))}</span></div>
                        </div>
                    </div>
                </div>`;
}

// The latest episode sits directly under the hero, where the hero's play button starts it
// (js/main.js, data-play). Until 2026-11-21 it came after the 23-row episode index, and the
// button only scrolled to it.
function latestBlock({ podcast: p, episodes }) {
  const latest = [...episodes].sort((a, b) => (b.date || "").localeCompare(a.date || ""))[0];
  return `    <!-- HOME-LATEST:START (auto-filled by automation/build-episodes.mjs) -->
    <!-- Latest Episode Section -->
    <section id="latest-episode" class="container" style="margin-top:4.2rem;scroll-margin-top:6rem;">
        <div class="section-head">
            <span class="file-no">File 01</span>
            <h2>Latest Episode</h2>
            <span class="rule" aria-hidden="true"></span>
        </div>
        <article class="spotlight">
            <div class="spotlight-media">
                <img src="${esc(latest.hero || latest.image)}" alt="${esc(latest.title)}" loading="lazy" decoding="async">
            </div>
            <div class="spotlight-body">
                <div class="episode-badges">
                    <span class="episode-badge">True Crime</span>
                    ${latest.duration ? `<span class="episode-badge"><i class="far fa-clock" aria-hidden="true"></i> ${esc(fmtDur(latest.duration))}</span>` : ""}
                </div>
                <h3>${esc(latest.title)}</h3>
                <p class="episode-date"><i class="far fa-calendar-alt" aria-hidden="true"></i> ${esc(fmtDate(latest.date))}</p>
                <p class="episode-description">${esc(latest.description)}</p>
                <audio preload="none" controls${durAttr(latest)}>
                    <source src="${esc(latest.audio)}" type="${esc(latest.audioType)}">
                </audio>
                <div style="display:flex;gap:0.75rem;flex-wrap:wrap;">
                    <a href="${latest.spotifyUrl || p.spotifyUrl}" target="_blank" rel="noopener" class="btn btn-primary">${mark("spotify", 16)} Listen on Spotify</a>
                    <a href="${APPLE}" target="_blank" rel="noopener" class="btn btn-secondary">${mark("applepodcasts", 16)} Apple Podcasts</a>
                </div>
            </div>
        </article>
    </section>
    <!-- HOME-LATEST:END -->`;
}

function homeBlock({ podcast: p, episodes }) {
  const sorted = [...episodes].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const recent = sorted.slice(1, 4);
  return `    <!-- HOME-EPISODES:START (auto-filled by automation/build-episodes.mjs) -->
    <!-- Crime Scene Tape -->
    <div class="crime-scene-tape" aria-hidden="true"></div>

    <!-- Recent Episodes Section -->
    <section class="container">
        <div class="section-head">
            <span class="file-no">File 03</span>
            <h2>Recent Episodes</h2>
            <span class="rule" aria-hidden="true"></span>
        </div>
        <div class="episode-grid">
${recent.map((ep) => homeRecentCard(p, ep)).join("\n")}
        </div>
        <div style="text-align: center; margin-top: 2rem;">
            <a href="/episodes.html" class="btn btn-secondary">View All Episodes</a>
        </div>
    </section>
    <!-- HOME-EPISODES:END -->`;
}

// Only numbers the site can stand behind. Until 2026-09-24 this row said "5.0 Listener
// Rated" on the strength of one Apple Podcasts rating, "1x/wk New Episode" over a feed with
// a seventeen-month gap in it, and "17+ Cases Covered" where 17 was the episode count.
function statsBlock(data, transcribed) {
  const eps = data.episodes || [];
  const since = eps.map((e) => (e.date || "").slice(0, 4)).filter(Boolean).sort()[0] || new Date().getFullYear();
  return `                <!-- HOME-STATS:START (auto-filled by automation/build-episodes.mjs) -->
                <div class="stat-row">
                    <div class="stat"><div class="stat-num"><span>${eps.length}</span></div><div class="stat-label">Episodes</div></div>
                    <div class="stat"><div class="stat-num"><span>${transcribed}</span></div><div class="stat-label">Full Transcripts</div></div>
                    <div class="stat"><div class="stat-num"><span>${since}</span></div><div class="stat-label">On the Air Since</div></div>
                    <div class="stat"><div class="stat-num"><span>0</span></div><div class="stat-label">Ads</div></div>
                </div>
                <!-- HOME-STATS:END -->`;
}

// File 01 on the homepage. Until 2026-10-06 it was a row of category filters (Murder,
// Unsolved, Serial Killers...) wired to cards that carried no categories: every button hid
// all three recent episodes and showed nothing in their place. A plain index of every
// episode does what the row promised and gives each episode page a link from the homepage.
const shortDate = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "");
function indexBlock({ episodes }) {
  const sorted = [...episodes].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return `        <!-- HOME-INDEX:START (auto-filled by automation/build-episodes.mjs) -->
        <ol class="case-index" reversed style="counter-reset:docket ${sorted.length + 1}">
${sorted.map((ep) => `            <li><a href="${epUrl(ep)}"><span class="ci-title">${esc(ep.title)}</span><span class="ci-meta"><time datetime="${esc(ep.date || "")}">${esc(shortDate(ep.date))}</time>${ep.duration ? ` &middot; ${esc(fmtDur(ep.duration))}` : ""}</span></a></li>`).join("\n")}
        </ol>
        <p class="case-index-more"><a href="/episodes.html">All ${sorted.length} episodes, with search and sort <i class="fas fa-arrow-right" aria-hidden="true"></i></a></p>
        <!-- HOME-INDEX:END -->`;
}

// The proof strip's runtime line, from the feed rather than a number typed once. It said
// "10-30 min" over an archive that runs from 0:57 to 28:22.
function lengthFact({ episodes }) {
  const mins = Math.max(...episodes.map((e) => durSeconds(e.duration) / 60).filter(Boolean));
  if (!Number.isFinite(mins)) return null;
  return `Snack-sized cases &middot; every one under ${Math.ceil(mins / 5) * 5 + (mins % 5 === 0 ? 5 : 0)} minutes`;
}

function replaceRegion(html, startMark, endMark, block) {
  const i = html.indexOf(startMark);
  const j = html.indexOf(endMark);
  if (i === -1 || j === -1) return null;
  const lineStart = html.lastIndexOf("\n", i) + 1;
  return html.slice(0, lineStart) + block + html.slice(j + endMark.length);
}

async function updateHome(data, transcribed = 0) {
  const indexPath = join(ROOT, "index.html");
  let html;
  try { html = await readFile(indexPath, "utf8"); } catch { return false; }

  const epi = replaceRegion(
    html,
    "<!-- HOME-EPISODES:START (auto-filled by automation/build-episodes.mjs) -->",
    "<!-- HOME-EPISODES:END -->",
    homeBlock(data)
  );
  if (epi) html = epi;

  const latest = replaceRegion(
    html,
    "<!-- HOME-LATEST:START (auto-filled by automation/build-episodes.mjs) -->",
    "<!-- HOME-LATEST:END -->",
    latestBlock(data)
  );
  if (latest) html = latest;
  else console.warn("home: no HOME-LATEST markers in index.html; the latest episode is not on the homepage");

  const stats = replaceRegion(
    html,
    "<!-- HOME-STATS:START (auto-filled by automation/build-episodes.mjs) -->",
    "<!-- HOME-STATS:END -->",
    statsBlock(data, transcribed)
  );
  if (stats) html = stats;

  const idx = replaceRegion(
    html,
    "<!-- HOME-INDEX:START (auto-filled by automation/build-episodes.mjs) -->",
    "<!-- HOME-INDEX:END -->",
    indexBlock(data)
  );
  if (idx) html = idx;

  const fact = lengthFact(data);
  if (fact) html = html.replace(/(<span class="marquee-item" data-fact="length">(?:<i[^>]*><\/i>)?\s*)[^<]*(<\/span>)/, `$1${fact}$2`);

  if (!epi && !stats) return false;
  await writeFile(indexPath, html, "utf8");
  return true;
}

const data = JSON.parse(await readFile(join(__dirname, "episodes.json"), "utf8"));
// Pages get web-sized covers (thumbs.mjs); ep.image stays the original for Open Graph and JSON-LD.
for (const ep of data.episodes) { ep.card = await thumb(ep.image, 640); ep.hero = await thumb(ep.image, 960); }
const sorted = [...data.episodes].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
await writeFile(join(ROOT, "episodes.html"), page(data), "utf8");
await mkdir(join(ROOT, "episodes"), { recursive: true });
let transcribed = 0;
for (const ep of data.episodes) {
  const transcript = await loadTranscript(ep.slug);
  if (transcript) transcribed++;
  await writeFile(join(ROOT, "episodes", `${ep.slug}.html`), episodePage(data.podcast, ep, sorted, transcript), "utf8");
}
const home = await updateHome(data, transcribed);
console.log(
  `episodes.html + ${data.episodes.length} episode pages generated (${transcribed} with transcripts).` +
    (home ? " Homepage episodes + stats refreshed." : " (home markers not found)")
);
