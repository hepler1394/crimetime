#!/usr/bin/env python3
"""Offline acceptance diagnostic: exact publisher, toy repository, file-only Git."""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent.parent if Path(__file__).parent.name == "acceptance" else Path(__file__).resolve().parent
SLUG = "fictional-release-fixture"
DRAFT = "fictional-fixture"
DATE = "2026-01-01"
OLD_AUDIO = f"/audio/{SLUG}-r6.mp3"
NEW_AUDIO = f"/audio/{SLUG}-r7.mp3"
OLD = {
    "guid": f"cts-studio-{SLUG}", "slug": SLUG, "title": "Reviewed public title",
    "date": DATE, "pubDate": "Thu, 01 Jan 2026 13:00:00 GMT", "duration": "00:00:17",
    "description": "Reviewed public description with source attribution.",
    "audio": OLD_AUDIO, "audioType": "audio/mpeg", "audioBytes": 12,
    "image": f"/images/episodes/{SLUG}.jpg", "link": "", "explicit": False,
    "source": "studio", "keywords": ["reviewed"], "caseSlug": "reviewed-case",
}
DIRS = ["audio", "images/episodes", "images/thumbs", "images/cases",
        "automation/transcripts", "transcripts", "episodes", "cases", "blog-posts"]
FILES = ["automation/cases-live.json", "automation/search-index.json",
         "automation/status.json", "automation/improvements.md", "episodes.html",
         "cases.html", "blog.html", "blog-feed.xml", "feed.xml", "sitemap.xml", "index.html"]
NEW_BYTES = b"fictional revised bytes -- not audio"
OLD_BYTES = b"old fixture!"
STUB_BUILD = """
import { readFile, writeFile } from 'node:fs/promises';
if (process.env.FIXTURE_BUILD_FAIL === '1') process.exit(9);
const data = JSON.parse(await readFile(new URL('./episodes.json', import.meta.url), 'utf8'));
await writeFile(new URL('../feed.xml', import.meta.url), JSON.stringify(data.episodes));
"""
STUB_LEDGER = """
import { appendFile } from 'node:fs/promises';
export const logImprovement = (s) => appendFile(new URL('./improvements.md', import.meta.url), s+'\\n');
"""

def put(p: Path, s: str | bytes):
    p.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(s, bytes): p.write_bytes(s)
    else: p.write_text(s, encoding="utf-8")

def jput(p: Path, data):
    put(p, json.dumps(data, indent=2) + "\n")

class Fixture:
    def __init__(self, work: Path, source: Path, existing=False):
        self.work, self.repo, self.remote = work, work / "repo", work / "remote.git"
        self.repo.mkdir(parents=True)
        (work / "home").mkdir()
        (work / "template").mkdir()
        # Do not inherit Git configuration, service tokens, hooks or credentials.
        self.env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TMP", "TEMP") if k in os.environ}
        self.env.update(HOME=str(work / "home"), USERPROFILE=str(work / "home"),
            GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_COUNT="0",
            GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="file",
            GIT_TEMPLATE_DIR=str(work / "template"), GIT_OPTIONAL_LOCKS="0")
        self.git("init", "--bare", "--initial-branch=main", str(self.remote), cwd=work)
        self.git("init", "--initial-branch=main", cwd=self.repo)
        self.git("config", "user.email", "fixture@example.invalid")
        self.git("config", "user.name", "Offline Fixture")
        self.git("config", "commit.gpgSign", "false")
        self.git("remote", "add", "origin", str(self.remote))
        for name in ("episode-publish.mjs", "episodes-merge.mjs"):
            put(self.repo / "automation" / name, (source / "automation" / name).read_bytes())
        put(self.repo / "automation/ledger.mjs", STUB_LEDGER)
        put(self.repo / "automation/script-transcript.mjs", "export const SCRIPT_NOTE='fixture transcript';\n")
        put(self.repo / "automation/community/sync-cases.mjs", "process.exit(0);\n")
        put(self.repo / "automation/build-all.mjs", STUB_BUILD)
        put(self.repo / "automation/check-links.mjs", "process.exit(0);\n")
        for d in DIRS: put(self.repo / d / ".fixture", "fixture directory\n")
        for f in FILES: put(self.repo / f, "fixture generated file\n")
        put(self.repo / ".gitignore", "automation/studio/drafts/\n")
        put(self.repo / "DEV.md", "reviewed base\n")
        put(self.repo / "blog-posts/hold.html", "reviewed article base\n")
        jput(self.repo / "automation/studio-episodes.json", {"episodes": [OLD] if existing else []})
        jput(self.repo / "automation/episodes.json", {"episodes": [OLD] if existing else []})
        jput(self.repo / "feed.xml", [OLD] if existing else [])
        if existing:
            put(self.repo / OLD_AUDIO.lstrip("/"), OLD_BYTES)
            put(self.repo / OLD["image"].lstrip("/"), b"reviewed cover")
        self.draft = self.repo / "automation/studio/drafts" / DRAFT
        jput(self.draft / "episode.json", {
            "status": "draft", "slug": SLUG, "title": "Stale draft title",
            "description": "Stale draft description", "keywords": ["stale"], "caseSlug": "stale-case",
            "publishDate": DATE, "duration": "00:00:18", "files": {"artDate": DATE},
            "factsToVerify": [], "factsChecked": [],
            "audioAudit": {"at": "2099-01-01T00:00:00Z", "clean": True},
        })
        put(self.draft / "episode.mp3", NEW_BYTES)
        put(self.draft / "cover.jpg", b"new toy cover")
        jput(self.draft / "transcript.json", {"note": "fixture transcript", "segments": []})
        self.git("add", "-A")
        self.git("commit", "-m", "Fixture base")
        self.git("push", "-u", "origin", "main")
        self.base = self.git("rev-parse", "HEAD")
        self.before = self.snapshot()
        self.draft_before = self.state()

    def run(self, argv, cwd=None, extra=None):
        env = dict(self.env)
        env.update(extra or {})
        return subprocess.run(argv, cwd=cwd or self.repo, env=env, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    def git(self, *args, cwd=None, allow_failure=False):
        r = self.run(["git", *args], cwd)
        if r.returncode and not allow_failure: raise RuntimeError(f"local fixture git {args}: {r.stderr}")
        return r.stdout.strip()
    def publish(self, *args, fail_build=False):
        r = self.run(["node", "automation/episode-publish.mjs", DRAFT, "--json", *args],
                     extra={"FIXTURE_BUILD_FAIL": "1"} if fail_build else {})
        try: result = json.loads(r.stdout.splitlines()[-1])
        except (IndexError, json.JSONDecodeError): raise RuntimeError(f"publisher fixture crashed: {r.stderr}\n{r.stdout}")
        return r.returncode, result
    def state(self): return json.loads((self.draft/"episode.json").read_text())
    def remote_head(self, branch="main"): return self.git("--git-dir", str(self.remote), "rev-parse", f"refs/heads/{branch}")
    def remote_file(self, p, branch="main"):
        return self.git("--git-dir", str(self.remote), "show", f"refs/heads/{branch}:{p}")
    def remote_rows(self): return json.loads(self.remote_file("automation/studio-episodes.json"))["episodes"]
    def snapshot(self):
        return {p.relative_to(self.repo).as_posix(): p.read_bytes() for p in self.repo.rglob("*")
            if p.is_file() and ".git" not in p.relative_to(self.repo).parts and
            p.relative_to(self.repo).parts[:3] != ("automation", "studio", "drafts")}
    def unchanged(self): return self.snapshot() == self.before and self.state() == self.draft_before

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--strict", action="store_true", help="fail if desired acceptance behavior is missing")
    ap.add_argument("--source-root", type=Path, default=ROOT, help="read publisher and merge module from this checkout")
    arg=ap.parse_args()
    checks=[]
    def check(name, passes, detail):
        checks.append(bool(passes))
        print(f"{'PASS' if passes else 'GAP ':4} | {name} | {detail}")
    with tempfile.TemporaryDirectory(prefix="cts-publisher-acceptance-") as t:
        root=Path(t)
        def fixture(name, existing=False): return Fixture(root/name, arg.source_root.resolve(), existing)
        f=fixture("empty-retry")
        code,r=f.publish("--push-only")
        check("Unregistered retry must not report publication", code!=0 and not f.state().get("pushed") and f.remote_head()==f.base,
              f"exit={code}, status={f.state()['status']}, bytes={r.get('bytes')}, rows={len(f.remote_rows())}")
        f=fixture("missing-replacement")
        code,r=f.publish("--replace-audio")
        check("Missing replacement must fail before changing files", code!=0 and f.unchanged() and f.remote_head()==f.base,
              f"exit={code}, source unchanged={f.snapshot()==f.before}")
        f=fixture("failed-build",True)
        code,r=f.publish("--replace-audio",fail_build=True)
        check("Failed build leaves original catalogue and enclosure untouched", code!=0 and f.unchanged() and f.remote_head()==f.base,
              f"exit={code}, old enclosure exists={(f.repo/OLD_AUDIO.lstrip('/')).exists()}, catalogue unchanged={f.snapshot().get('automation/studio-episodes.json')==f.before['automation/studio-episodes.json']}")
        f=fixture("staged")
        put(f.repo/"DEV.md","unrelated staged agent edit\n"); f.git("add","DEV.md")
        code,r=f.publish()
        check("Unrelated pre-staged change cannot be bundled", f.git("show","HEAD:DEV.md")=="reviewed base" and (f.repo/"DEV.md").read_text().startswith("unrelated"),
              f"exit={code}, committed unrelated={f.git('show','HEAD:DEV.md')!='reviewed base'}")
        f=fixture("unstaged")
        put(f.repo/"blog-posts/hold.html","unreviewed held content\n")
        code,r=f.publish()
        check("Unrelated unstaged file inside broad stage directory cannot be bundled",
              f.git("show","HEAD:blog-posts/hold.html")=="reviewed article base" and (f.repo/"blog-posts/hold.html").read_text().startswith("unreviewed"),
              f"exit={code}, committed unrelated={f.git('show','HEAD:blog-posts/hold.html')!='reviewed article base'}")
        f=fixture("wrong-upstream")
        f.git("switch","-c","other");f.git("push","-u","origin","other")
        code,r=f.publish("--push-only")
        check("Wrong branch/upstream is not a successful retry", code!=0 and not f.state().get("pushed") and f.remote_head()==f.base,
              f"exit={code}, status={f.state()['status']}")
        f=fixture("unrelated-ahead")
        put(f.repo/"DEV.md","unreviewed committed agent edit\n");f.git("add","DEV.md");f.git("commit","-m","Unrelated agent work")
        code,r=f.publish("--push-only")
        check("Retry cannot send unrelated ahead commits", code!=0 and f.remote_head()==f.base,
              f"exit={code}, remote moved={f.remote_head()!=f.base}")
        f=fixture("clean")
        code,r=f.publish()
        local=f.git("rev-parse","HEAD")
        row=json.loads((f.repo/"automation/studio-episodes.json").read_text())["episodes"][0]
        check("Clean local commit creates intended enclosure, not a remote release", code==0 and local!=f.base and
              f.remote_head()==f.base and row["guid"]==f"cts-studio-{SLUG}" and row["audioBytes"]==len(NEW_BYTES) and f.state()["status"]=="committed",
              f"exit={code}, local ahead={local!=f.base}, remote unchanged={f.remote_head()==f.base}")
        code,r=f.publish("--push-only")
        check("Genuine retry sends exact already-built candidate to intended local upstream", code==0 and f.remote_head()==local
              and f.remote_rows()==[row] and json.loads(f.remote_file("feed.xml"))==[row],
              f"exit={code}, remote matches pending commit={f.remote_head()==local}; toy feed, not live evidence")
        check("Genuine retry reports actual enclosure and nonzero length", r.get("audio")==row["audio"] and r.get("bytes")==row["audioBytes"],
              f"reported bytes={r.get('bytes')}, committed bytes={row['audioBytes']}")
        check("Git receipt is not a verified live-feed publication",
              f.state().get("pushed") is True and f.state().get("status")!="published",
              f"Git remote matches candidate, state={f.state().get('status')}; live feed not queried")
        already=f.state()
        already["publishedAt"]="2026-01-01T13:00:00.000Z"
        jput(f.draft/"episode.json",already)
        code,r=f.publish("--push-only")
        check("Already-remote retry is idempotent and preserves publication time",
              f.remote_head()==local and f.state().get("publishedAt")==already["publishedAt"],
              f"exit={code}, time preserved={f.state().get('publishedAt')==already['publishedAt']}")
        f=fixture("replace",True)
        code,r=f.publish("--replace-audio")
        row=json.loads((f.repo/"automation/studio-episodes.json").read_text())["episodes"][0]
        check("Clean replacement keeps episode GUID and publication date", code==0 and all(row[k]==OLD[k] for k in ("guid","date","pubDate")) and row["audio"]==NEW_AUDIO,
              f"exit={code}, audio={row['audio']}")
        check("Audio-only replacement preserves reviewed public title, summary, keywords and case",
              all(row[k]==OLD[k] for k in ("title","description","keywords","caseSlug","image")),
              f"metadata changed={[k for k in ('title','description','keywords','caseSlug','image') if row[k]!=OLD[k]]}")
        local=f.git("rev-parse","HEAD")
        code,r=f.publish("--replace-audio","--push-only")
        check("Replacement retry sends recorded r7, never invents r8 or loses bytes",
              code==0 and f.remote_head()==local and r.get("audio")==NEW_AUDIO and r.get("bytes")==len(NEW_BYTES),
              f"remote matches={f.remote_head()==local}, reported audio={r.get('audio')}, bytes={r.get('bytes')}")
    print(f"{sum(checks)}/{len(checks)} acceptance checks pass; local-only file Git, stub build/case sync, fictional bytes.")
    return 1 if arg.strict and not all(checks) else 0

if __name__=="__main__":
    raise SystemExit(main())
