#!/usr/bin/env node
// One-time-ish normalizer: gives the hand-written root pages the same 2026
// header as the generated pages (shared shell), and ensures main.js/effects.js
// are loaded. Idempotent — safe to re-run.
// Run: node automation/normalize-shell.mjs

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { header, footer, CSS, ANALYTICS_SRC, analyticsTag } from "./shell.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

// page file -> active nav key
const PAGES = {
  "index.html": "home",
  "about.html": "about",
  "contact.html": "contact",
  // Not "home": the Listen page underlined Home in the nav until 2026-11-27. It has no nav
  // item of its own (the red Listen button is its link), so nothing is marked current.
  "listen.html": "",
  "live.html": "live",
  "404.html": "",
  // These three kept a pre-"Cases" header and the old footer until 2026-10-06.
  "privacy.html": "",
  "terms.html": "",
  "dashboard.html": "",
};

let changed = 0;
for (const [file, active] of Object.entries(PAGES)) {
  const path = join(ROOT, file);
  let html;
  try { html = await readFile(path, "utf8"); } catch { continue; }

  // Replace skip-link + header with the canonical shell header.
  const canonical = header(active);
  let out = html.replace(
    /[ \t]*<a href="#main-content" class="skip-link">[\s\S]*?<\/header>/,
    canonical
  );
  if (out === html) {
    out = html.replace(/<header>[\s\S]*?<\/header>/, canonical.replace(/^[\s\S]*?<header>/, "<header>"));
  }

  // The footer too. The hand-written pages carried their own copy, which still said
  // "Researched, written, and hosted by Cory" after the About page and the shared footer
  // had been corrected to say what is automated, and had no Cases or Corrections link.
  out = out.replace(/[ \t]*<footer class="footer">[\s\S]*?<\/footer>/, footer({}));

  // Same stylesheet cache-buster as the generated pages, so a CSS change reaches both.
  out = out.replace(/\/css\/style\.css(\?v=[^"']*)?(?=["'])/g, CSS);

  // Ensure the script pair is loaded.
  if (!/src="\/?js\/main\.js"/.test(out)) {
    out = out.replace(/<\/body>/i, '    <script src="/js/main.js"></script>\n</body>');
  }
  if (!/src="\/?js\/effects\.js"/.test(out)) {
    out = out.replace(/<\/body>/i, '    <script src="/js/effects.js"></script>\n</body>');
  }
  // account.js swaps "Sign in" for the member's handle; every generated page loads it.
  if (!/src="\/?js\/account\.js"/.test(out)) {
    out = out.replace(/<\/body>/i, '    <script src="/js/account.js"></script>\n</body>');
  }

  // Web Analytics, the same tag scripts() puts on every generated page. Any earlier copy is
  // removed first so turning ANALYTICS_SRC off, or changing it, reaches these pages too.
  out = out.replace(/[ \t]*<script>window\.va = [^\n]*<\/script>\n[ \t]*<script defer src="[^"]*"><\/script>\n/g, "");
  if (ANALYTICS_SRC) out = out.replace(/<\/body>/i, `${analyticsTag()}\n</body>`);

  if (out !== html) { await writeFile(path, out, "utf8"); changed++; console.log(`normalized ${file}`); }
}
console.log(`Done. ${changed} page(s) updated.`);
