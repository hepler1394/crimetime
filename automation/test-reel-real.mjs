// Tests for the real-material weekly reel: the source allowlist, the hold rule when there is
// not enough real material, the audit-before-use gate, and the checks on what it narrates.
//   node --test automation/test-reel-real.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { officialSource, republicationRestriction, kindOf } from "./reel-real/allowlist.mjs";
import { candidates, checkSelection, sentences, scriptSentences, matchOnPage, indexPage, shortHook, repairHookText, trimToFit, WORDS, modelSelection, heuristicSelection } from "./reel-real/select.mjs";
import { reelReady } from "./reel-real/gate.mjs";
import { chooseCover, coverText, coverSources, quotesOnMaterial, coverLine, coverDocs } from "./reel-real/cover.mjs";
import { filingRank, linksIn, tidyTitle, genericTitle, mergeSameFiles } from "./reel-real/material.mjs";
import { holdReason } from "./episode-reel-real.mjs";
import { libraryPathFor } from "./reel-real/prepare.mjs";
import { measure, master } from "./reel-real/loudness.mjs";
import { spawnSync } from "node:child_process";

/* ------------------------------------------------------------ allowlist */
test("government, police and court hosts are official", () => {
  for (const u of ["https://www.in.gov/isp/files/Delphi_MotionFix.mp4", "https://isp.idaho.gov/moscow/", "https://www.ci.moscow.id.us/1165/Kohberger-Investigation-Documents",
    "https://coi.isc.idaho.gov/docs/CR29-22-2805/122922+Criminal+Complaint.pdf", "https://vault.fbi.gov/x", "https://www.justice.gov/opa/pr/x", "https://allensuperiorcourt.us/delphi/", "https://co.latah.id.us/x"])
    assert.equal(officialSource(u).ok, true, u);
});
test("news, platforms and encyclopedias are refused", () => {
  for (const u of ["https://www.cnn.com/2022/video.mp4", "https://www.foxnews.com/x", "https://www.courttv.com/x", "https://lawandcrime.com/x", "https://www.youtube.com/watch?v=abc",
    "https://en.wikipedia.org/wiki/x", "https://www.biography.com/crime/x", "https://legalunitedstates.com/x", "https://example.com/file.pdf"])
    assert.equal(officialSource(u).ok, false, u);
});
test("a file host counts only when an official page links to it", () => {
  const drive = "https://drive.google.com/file/d/1KkXYQnHeBz8N6vO9Vjw_ESlMWmA1gvWD/view";
  assert.equal(officialSource(drive).ok, false);
  assert.equal(officialSource(drive, "https://allensuperiorcourt.us/delphi/").ok, true);
  assert.equal(officialSource(drive, "https://www.nbcnews.com/x").ok, false);
});
test("a release page that restricts reuse is caught; a government copyright footer is not", () => {
  assert.ok(republicationRestriction("<p>The videos are not intended for republication or broadcast without the express consent of the Indiana State Police.</p>"));
  assert.ok(republicationRestriction("This footage may not be reproduced or rebroadcast."));
  assert.equal(republicationRestriction("<footer>Copyright 2026 State of Indiana. All rights reserved.</footer><p>Download the video below.</p>"), null);
});
test("file kinds", () => {
  assert.equal(kindOf("https://x.gov/a.PDF"), "document");
  assert.equal(kindOf("https://x.gov/a.mp4"), "video");
  assert.equal(kindOf("https://x.gov/a.wav"), "audio");
  assert.equal(kindOf("https://x.gov/page"), null);
});
test("filings that are the record outrank the motions around them", () => {
  assert.ok(filingRank("https://coi.isc.idaho.gov/docs/CR29-22-2805/122922+Affidavit+-+Exhibit+A+-+Statement+of+Brett-Payne.pdf") > filingRank("https://coi.isc.idaho.gov/docs/x/111424-Motion-Supress-Memorandum-Support-Arrest-Warrant.pdf"));
  assert.ok(filingRank("x/Criminal+Complaint.pdf") > 0);
});
test("filings listed as JSON inside a court page are found", () => {
  const html = `<script>[{"title": "Criminal Complaint", "link": "https://coi.isc.idaho.gov/docs/CR29/122922+Criminal+Complaint.pdf"}]</script>`;
  const l = linksIn(html, "https://coi.isc.idaho.gov/docs/Cases/CR29.html");
  assert.equal(l.length, 1);
  assert.equal(l[0].text, "Criminal Complaint");
});

test("a document credit from a file name drops the upload hash and reads the date", () => {
  assert.equal(tidyTitle("12-19-22-Moscow-Homicide-Update-23ba7f.pdf"), "Moscow Homicide Update, December 19, 2022");
  assert.equal(tidyTitle("Criminal Complaint.pdf"), "Criminal Complaint");
});

/* ------------------------------------------------------------ material matching and the hold rule */
const page = (text) => ({ w: 2400, h: 3000, words: text.split(" ").map((w, i) => [i * 10, 100, i * 10 + 9, 120, w, 0, Math.floor(i / 12)]) });
const SCRIPT = [
  "Who was the man on the bridge? Nobody could say for years.",
  "Investigators also found an unspent forty-caliber round within two feet of one of the bodies. It was a cold day.",
  "A jury convicted Allen of both murders in November 2024. His appeal is pending.",
];
const DOC = { id: "doc1", title: "Probable Cause Affidavit", wordsByPage: { 2: page("Investigators located an unspent .40 caliber round within two feet of Abigail Williams body, and it was collected as evidence by the Indiana State Police") } };

test("a document line that says what the sentence says is matched; an unrelated sentence is not", () => {
  const P = indexPage(DOC.wordsByPage[2].words);
  assert.ok(matchOnPage(SCRIPT[1].split(". ")[0] + ".", P));
  assert.equal(matchOnPage("It was a cold day in Delphi that February.", P), null);
});
test("the reel is held with no official document or footage", () => {
  const material = { documents: [], footage: [], refused: [{}], notUsed: [] };
  const c = candidates(SCRIPT, material, []);
  assert.match(holdReason(c, material), /no official footage, audio or document/);
});
test("the reel is held when the material exists but the script never says what it shows", () => {
  const material = { documents: [{ id: "doc1", title: "Order", wordsByPage: { 1: page("The motion to continue the status conference is granted and the hearing is reset") } }], footage: [], refused: [], notUsed: [] };
  const c = candidates(SCRIPT, material, [{ id: "place1", names: ["Delphi"] }]);
  assert.match(holdReason(c, material), /no line of the script says what any of them shows/);
});
test("a place alone is not enough material", () => {
  const material = { documents: [], footage: [], refused: [], notUsed: [] };
  const c = candidates(["They met at the Monon High Bridge in Delphi, Indiana, that afternoon."], material, [{ id: "place1", names: ["Monon High Bridge"] }]);
  assert.ok(c[0].places.length);
  assert.ok(holdReason(c, material));
});
test("one document line the script reads is enough to build", () => {
  const material = { documents: [DOC], footage: [], refused: [], notUsed: [] };
  const c = candidates(SCRIPT, material, []);
  assert.equal(holdReason(c, material), null);
});

/* ------------------------------------------------------------ selection checks */
test("sentences split on full stops, not on a.m. or initials", () => {
  assert.deepEqual(sentences("At 2:13 p.m. she recorded it. Richard M. Allen was there."), ["At 2:13 p.m. she recorded it.", "Richard M. Allen was there."]);
});
test("a selection must be the script's own sentences, real material under each, and the accused's status", () => {
  const material = { documents: [DOC], footage: [], refused: [], notUsed: [] };
  const c = candidates(SCRIPT, material, []);
  const status = c.find((x) => x.status), round = c.find((x) => x.docs.length), q = c.find((x) => x.question);
  assert.ok(status && round && q);
  const pad = (lines) => ({ lines, hookText: "" });
  // Too short is caught too; here the rules that matter are named.
  assert.ok(checkSelection(pad([q.n, round.n]), c).some((b) => /accused stands/.test(b)));
  assert.ok(checkSelection(pad([q.n, c.find((x) => /cold day/.test(x.text)).n, status.n]), c).some((b) => /nothing real/.test(b)));
  assert.ok(checkSelection({ lines: [q.n, round.n, status.n], hookText: "Who killed them all?" }, c).some((b) => /not words of the script/.test(b)));
  assert.ok(checkSelection(pad([999]), c).some((b) => /not in the script/.test(b)));
  const back = candidates(["That happened in a rented house in Moscow, Idaho, late that night.", ...SCRIPT], material, []);
  assert.ok(checkSelection({ lines: [back[0].n], hookText: "" }, back).some((b) => /points back/.test(b)));
  const about = candidates(["You've probably heard the headline version of what happened in Moscow, Idaho.", ...SCRIPT], material, []);
  assert.ok(checkSelection({ lines: [about[0].n], hookText: "" }, about).some((b) => /talks about the story/.test(b)));
  // A hook cut together with the sentence before it is heard from that sentence.
  const joined = candidates(SCRIPT, material, []).map((x) => (x.n === q.n ? { ...x, joinPrevText: "You’ve probably heard the headline version of what happened." } : x));
  assert.ok(checkSelection({ lines: [q.n, round.n, status.n], hookText: "" }, joined).some((b) => /talks about the story/.test(b)));
  // The script's own typographic apostrophe, as in The Plea.
  const curly = candidates(["You’ve probably heard the headline version of what happened in Moscow, Idaho.", ...SCRIPT], material, []);
  assert.ok(checkSelection({ lines: [curly[0].n], hookText: "" }, curly).some((b) => /talks about the story/.test(b)));
});

test("the status line is the one the episode ends on, not an earlier one", () => {
  const filler = Array.from({ length: 12 }, (_, i) => `Detectives spoke to witness number ${i + 1} that week.`);
  const c = candidates(["He was charged with four counts of murder and denied bond.", ...filler, "He pleaded guilty in July 2025 and was sentenced to life without parole."], { documents: [], footage: [], refused: [], notUsed: [] }, []);
  assert.equal(c[0].status, false);
  assert.equal(c[c.length - 1].status, true);
});

/* ------------------------------------------------------------ audit-before-use gate */
test("nothing uses a reel the audit has not passed since it was built", () => {
  const dir = mkdtempSync(join(tmpdir(), "reelgate-"));
  try {
    mkdirSync(join(dir, "reel-real"));
    const reel = join(dir, "reel-real", "reel.mp4");
    writeFileSync(reel, "x");
    const t = new Date("2026-12-09T10:00:00Z");
    utimesSync(reel, t, t);
    const ep = (reelReal) => ({ id: "x", reelReal });
    assert.equal(reelReady(dir, { id: "x" }).legacy, true);
    assert.equal(reelReady(dir, { id: "x" }).ok, false);
    assert.match(reelReady(dir, ep({ status: "held", held: "no material" })).reason, /held/);
    assert.match(reelReady(dir, ep({ status: "built", reel: "reel-real/reel.mp4" })).reason, /not been audited/);
    assert.match(reelReady(dir, ep({ status: "built", reel: "reel-real/reel.mp4", audit: { at: "2026-12-09T09:00:00Z", clean: true } })).reason, /rebuilt after its audit/);
    assert.match(reelReady(dir, ep({ status: "built", reel: "reel-real/reel.mp4", audit: { at: "2026-12-09T11:00:00Z", clean: false, findings: 2 } })).reason, /found 2/);
    assert.equal(reelReady(dir, ep({ status: "built", reel: "reel-real/reel.mp4", audit: { at: "2026-12-09T11:00:00Z", clean: true } })).ok, true);
    rmSync(reel);
    assert.match(reelReady(dir, ep({ status: "built", reel: "reel-real/reel.mp4", audit: { at: "2026-12-09T11:00:00Z", clean: true } })).reason, /missing/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ------------------------------------------------------------ covers */
test("a cover is not the same kind or colour as the one beside it", () => {
  const prev = [{ kind: "document", style: "bottom" }, { kind: "aerial", style: "top" }, { kind: "titlecard", style: "titlecard" }];
  const c = chooseCover(["footage", "document", "aerial"], prev);
  assert.notEqual(c.kind, "document");
  assert.notEqual(c.style, "bottom");
  const only = chooseCover(["document"], prev);
  assert.equal(only.kind, "document");
  assert.notEqual(only.style, "bottom");
});
test("cover text is the hook's own words, short enough for a thumbnail", () => {
  // A belief stays a belief: the attribution is kept, never cut to a bare claim.
  assert.equal(coverText("Detectives believe all four murders happened between 4:00 and 4:25 a.m."), "Detectives believe all four murders happened between 4:00 and 4:25 a.m.");
  assert.ok(!/^Was the one/.test(coverText("Prosecutors alleged in a filing on Tuesday, after months of hearings, that he was the one who did it")));
  assert.equal(coverText("So why did it take five years?"), "So why did it take five years?");
  const t = coverText("He told police he was on the trail that afternoon, so why did it take five years?");
  assert.ok(t.length <= 90 && "he told police he was on the trail that afternoon, so why did it take five years?".includes(t.replace(/\.\.\.$/, "").toLowerCase()));
});

test("the on-screen hook starts where a sentence or clause starts, never mid-clause", () => {
  const line = "You've probably heard the headline version of what happened in Moscow, Idaho. In the early morning hours of November 13, 2022, four University of Idaho students were fatally stabbed in their off-campus rental house on King Road.";
  assert.equal(shortHook(line), "four University of Idaho students were fatally stabbed in their off-campus rental house on King Road.");
  assert.equal(repairHookText("students were fatally stabbed in their off-campus rental house on King Road.", line), shortHook(line));
  assert.equal(repairHookText("You've probably heard the headline version of what happened in Moscow, Idaho.", line), "You've probably heard the headline version of what happened in Moscow, Idaho.");
  assert.equal(repairHookText("So why did it take five years?", "He was on the trail that afternoon. So why did it take five years?"), "So why did it take five years?");
  assert.ok(/^Four University/.test(coverText(shortHook(line))));
});

test("the cover credit says what the picture is, so a quote over a page is not read as the page's", () => {
  const s = coverSources({ documents: [{ title: "Affidavit", office: "Idaho Supreme Court" }], footage: [{ kind: "video", officeName: "Indiana State Police" }], place: { label: "King Road" } });
  assert.equal(s.document, "Document: Affidavit, Idaho Supreme Court");
  assert.equal(s.footage, "Video: Indiana State Police");
  assert.equal(s.aerial, "Aerial: King Road");
  assert.deepEqual(coverSources({}), { footage: "", document: "", aerial: "" });
});

test("a cover shows words in quotation marks only when its picture prints them", () => {
  const affidavitPage = "the homicides occurred between 4:00 a.m. and 4:25 a.m. Investigators found a latent shoe print";
  const quote = "Fry said: \"We cannot say that there is no threat to the community.\"";
  assert.equal(quotesOnMaterial("\"We cannot say that there is no threat to the community.\"", affidavitPage), false);
  assert.equal(quotesOnMaterial("\"The homicides occurred between 4:00 a.m. and 4:25 a.m.\"", affidavitPage), true);
  assert.equal(quotesOnMaterial("So why did it take five years?", ""), true);
  // Over the affidavit, the quote gives way to the sentence heard under that page.
  const doc = coverLine({ hook: quote, frame: { line: "Detectives believe all four murders happened between 4:00 and 4:25 a.m." }, printed: affidavitPage });
  assert.equal(doc.text, "Detectives believe all four murders happened between 4:00 and 4:25 a.m.");
  // Footage and aerial frames print nothing, so a quotation never goes over them.
  assert.equal(coverLine({ hook: "\"No threat.\"", frame: {}, printed: "" }), null);
  // A page that prints the quoted words may carry them.
  assert.equal(coverLine({ hook: "\"We cannot say that there is no threat to the community.\"", frame: {}, printed: "Chief Fry: We cannot say that there is no threat to the community." }).from, "\"We cannot say that there is no threat to the community.\"");
});

test("court boilerplate is not a reuse restriction; a real one still is", () => {
  assert.equal(republicationRestriction("Counsel who argued in Supreme Court (not intended for publication with opinion): John Doe."), null);
  assert.equal(republicationRestriction("Affidavits or declarations may not be used in evidence unless the court orders it."), null);
  assert.ok(republicationRestriction("Counsel (not intended for publication with opinion). This video may not be republished without written consent."));
  for (const u of ["https://www.weldda.com/News/x", "https://www.stanislaus-da.org/pdf/a.pdf", "https://www.lapdonline.org/newsroom/x/", "https://firstda.co/news-update/x/"]) assert.ok(officialSource(u).ok, u);
  // HUDOC, the European Court of Human Rights' own case database, is a court host (d5a0605); a news site is not.
  assert.ok(officialSource("https://hudoc.echr.coe.int/fre?i=001-189422").ok);
  assert.equal(officialSource("https://www.nbcnews.com/news/us-news/x").ok, false);
});

test("someone's words are never the first thing heard, nor a cover over a picture that does not print them", () => {
  const par = "Her stepmother said she always loved taking photos. \"She would take videos of us doing things. So I think that's something she always really enjoyed to do. So why not try to make it as a career?\" She left for the trip in July 2021.";
  const s = scriptSentences([par]);
  assert.deepEqual(s.map((x) => x.inQuote), [false, true, true, true, false]);
  const material = { documents: [DOC], footage: [], refused: [], notUsed: [] };
  const c = candidates([par, ...SCRIPT], material, []);
  const quoted = c.find((x) => /^So I think/.test(x.text)), status = c.find((x) => x.status), round = c.find((x) => x.docs.length);
  assert.ok(checkSelection({ lines: [quoted.n, round.n, status.n], hookText: "" }, c).some((b) => /quotation/.test(b)));
  assert.equal(coverLine({ hook: "So why not try to make it as a career?\"", frame: {}, printed: "" }), null);
});

test("a selection that is only too long is trimmed to fit, keeping the hook and the status line", () => {
  const mk = (n, words, extra = {}) => ({ n, words, text: `s${n}`, docs: [{ score: n / 10, distinctive: 0, title: "t", page: 1 }], footage: [], places: [], material: true, status: false, ...extra });
  const cands = [mk(1, 20), mk(2, 30), mk(3, 30), mk(4, 30), mk(5, 30), mk(6, 20, { status: true })];
  const sel = trimToFit({ lines: [1, 2, 3, 4, 5, 6], hookText: "" }, cands);
  const words = sel.lines.reduce((a, n) => a + cands[n - 1].words, 0);
  assert.ok(words <= WORDS.max && words >= WORDS.min, String(words));
  assert.equal(sel.lines[0], 1);
  assert.ok(sel.lines.includes(6));
  assert.ok(!sel.lines.includes(2), "the weakest middle line goes first");
});

test("a hook that opens on So carries on from a line never heard", () => {
  const cands = candidates(["So what did that DNA show, and what did it not show?", "The lab report on the long johns was filed in 2008 by the Bode Technology Group."], { documents: [], footage: [] }, []);
  assert.ok(checkSelection({ lines: [cands[0].n], hookText: "" }, cands).some((b) => /points back/.test(b)));
});

test("titles keep an apostrophe and its lower-case s", () => {
  assert.equal(tidyTitle("detectives looking for young woman's disappearance"), "Detectives Looking For Young Woman's Disappearance");
  assert.ok(!linksIn('<a href="/a.pdf">Young Woman&#039;s Alert</a>', "https://www.lapdonline.org/x").some((l) => /&#/.test(l.text)));
});

test("the on-screen hook never opens on a clause that leans on what came before", () => {
  const line = "Courtney Taylor Clenney was born in Midland, Texas, in April 1996, and her family moved to Austin when she was seven.";
  assert.equal(shortHook(line), line);
  assert.equal(repairHookText("and her family moved to Austin when she was seven.", line), line);
  assert.equal(repairHookText("in April 1996, and her family moved to Austin when she was seven.", line), line);
});

test("a long hook is never cut to a run of words mid-clause, on screen or on the cover", () => {
  const watts = "At approximately 1:48 in the morning, her friend and colleague Nickole Utoft Atkinson drove her home from the airport and dropped her at the house in Frederick.";
  assert.equal(shortHook(watts), "her friend and colleague Nickole Utoft Atkinson drove her home from the airport and dropped her at the house in Frederick.");
  assert.ok(!/^(In April|Texas|And her)/.test(coverText("Courtney Taylor Clenney was born in Midland, Texas, in April 1996, and her family moved to Austin when she was seven.")));
});

test("a clause after a comma opens the on-screen hook only when it opens on its subject", () => {
  const line = "She got out, moved over into the passenger's seat so he could drive, and asked him, \"Why do you have to be so mean?\"";
  assert.equal(repairHookText("moved over into the passenger's seat so he could drive, and asked him, \"Why do you have to be so mean?\"", line), line);
});

test("a model pick that opens on a leaning line or runs long is repaired, not thrown away", async () => {
  const mk = (n, words, text, extra = {}) => ({ n, words, text, docs: [{ score: 0.5, distinctive: 0, title: "t", page: 1, excerpt: "" }], footage: [], places: [], material: true, status: false, question: false, ...extra });
  const cands = [
    mk(1, 12, "But the case never reached a courtroom, and the grand jury's vote stayed sealed."),
    mk(2, 14, "The Boulder Police Department says the investigation into JonBenet Ramsey's death is still open."),
    mk(3, 30, "x"), mk(4, 30, "x"), mk(5, 30, "x"), mk(6, 30, "x"),
    mk(7, 20, "No one has been charged in her death.", { status: true }),
  ];
  const chat = async () => ({ text: JSON.stringify({ lines: [1, 2, 3, 4, 5, 6, 7], hookText: "But the case never reached a courtroom," }), provider: "test" });
  const sel = await modelSelection({ title: "t" }, cands, { chat, loadConfig: async () => ({}), say: () => {} });
  assert.ok(sel, "repaired");
  assert.equal(sel.lines[0], 2);
  assert.ok(sel.lines.includes(7));
  assert.deepEqual(checkSelection(sel, cands), []);
});

test("the heuristic pick takes the shortest status line when none is short", () => {
  const mk = (n, words, text, extra = {}) => ({ n, words, text, docs: [{ score: 0.5, distinctive: 0 }], footage: [], places: [], material: true, status: false, question: false, ...extra });
  const cands = [mk(1, 14, "The Boulder Police Department says the investigation is still open."), mk(2, 30, "a"), mk(3, 30, "b"), mk(4, 30, "c"), mk(5, 40, "d", { status: true, material: false }), mk(6, 34, "e", { status: true, material: false })];
  const sel = heuristicSelection(cands);
  assert.ok(sel.lines.includes(6));
});

test("the kicker over the hook is a title, never a slug", async () => {
  const { kickerOf } = await import("./reel-real/build.mjs");
  assert.equal(kickerOf({ caseTitle: "courtney-clenney-and-the-killing-of-christian-obumseli-in-mi", title: "The Miami Apartment Stabbing" }), "The Miami Apartment Stabbing");
});

test("the cover credit names the document in the picture, not the first in the list", () => {
  const docs = [{ title: "Complaint And Information", office: "Weld County District Court", sha256: "10fa325cd537aaaa" }, { title: "Chris Watts Admits To Killing", office: "Weld County District Attorney", sha256: "62d91c46c030bbbb" }];
  const frame = { words: "D:\\drafts\\x\\reel-real\\work\\docs\\62d91c46c030\\words.json" };
  assert.equal(coverSources({ documents: coverDocs(docs, frame) }).document, "Document: Chris Watts Admits To Killing, Weld County District Attorney");
  assert.equal(coverDocs(docs, null)[0], docs[0]);
});

test("the cover takes a whole line from the reel before one cut with an ellipsis", () => {
  const hook = "At approximately 1:48 in the morning, her friend and colleague Nickole Utoft Atkinson drove her home from the airport and dropped her at the house in Frederick.";
  const r = coverLine({ hook, frame: { line: "Shanann Watts was fifteen weeks pregnant." }, printed: "", lines: [] });
  assert.equal(r.text, "Shanann Watts was fifteen weeks pregnant.");
  assert.ok(coverLine({ hook, frame: {}, printed: "", lines: [] }).text.endsWith("..."));
});

test("a cover from a joined line is its closing whole sentences, never a clause cut at a date", () => {
  const t = coverText("Here is the detail I cannot get past. She was arrested on August 10, 2022. Her sentencing was August 10, 2026.");
  assert.equal(t, "She was arrested on August 10, 2022. Her sentencing was August 10, 2026.");
  assert.equal(shortHook("Here is the detail I cannot get past, which is a long way of saying it. She was arrested on August 10, 2022. Her sentencing was August 10, 2026, four years later."), "Her sentencing was August 10, 2026, four years later.");
});

test("a cover line other than the hook has to read cold", () => {
  const hook = "In early 1997, the Boulder County District Attorney's office brought a veteran homicide detective named Lou Smit out of retirement to look at the case fresh.";
  const r = coverLine({ hook, frame: { line: "By then a new District Attorney, Mary Lacy, had taken the case away from the police." }, printed: "", lines: ["Lou Smit believed an intruder killed JonBenet."] });
  assert.equal(r.text, "Lou Smit believed an intruder killed JonBenet.");
});

test("libraryPathFor finds the library under the canonical slug, then a hand-made alias folder", () => {
  const root = join("fake", "footage");
  const canon = join(root, "erik-and-lyle-the-menendez-brothers", "sources.json");
  const alias = join(root, "menendez-the-parole-years", "sources.json");
  const ep = { caseSlug: "menendez-the-parole-years" };
  assert.equal(libraryPathFor(ep, root, (p) => p === canon), canon);
  assert.equal(libraryPathFor(ep, root, (p) => p === alias), alias);
  assert.equal(libraryPathFor(ep, root, (p) => p === canon || p === alias), canon);
  assert.equal(libraryPathFor({ caseSlug: "gabby-petito" }, root, () => false), null);
  const seen = [];
  libraryPathFor({ slug: "x" }, root, (p) => { seen.push(p); return false; });
  assert.deepEqual(seen, [join(root, "x", "sources.json")]);
});

/* ------------------------------------------------------------ one document is one piece of material */
test("genericTitle names the link texts that name nothing", () => {
  for (const t of ["Download", " download ", "PDF", "Click here", "", "Read more."]) assert.equal(genericTitle(t), true, JSON.stringify(t));
  for (const t of ["Affidavit", "Download Policy Manual"]) assert.equal(genericTitle(t), false, t);
});

test("mergeSameFiles collapses the same bytes into the first entry and keeps the real title", () => {
  const sha = "7af58f357069" + "0".repeat(52);
  const a = { url: "https://x.gov/media/1/download", kind: "document", sha256: sha, linkText: "Download" };
  const b = { url: "https://x.gov/media/1/download?inline=", kind: "document", sha256: sha, linkText: "News Releases, 1996 To 2003" };
  const m = mergeSameFiles([a, b]);
  assert.equal(m.files.length, 1);
  assert.equal(m.files[0].url, a.url);
  assert.equal(m.files[0].linkText, b.linkText);
  assert.deepEqual(m.dropped, [{ what: b.url, why: `the same file as ${a.url}` }]);
  assert.equal(a.linkText, "Download", "the input is not mutated");
  assert.equal(mergeSameFiles([a, { ...b, sha256: "ff" + sha.slice(2) }]).files.length, 2, "different bytes");
  assert.equal(mergeSameFiles([{ ...a, sha256: undefined }, { ...b, sha256: undefined }]).files.length, 2, "no sha256");
  assert.equal(mergeSameFiles([a, { ...b, kind: "video" }]).files.length, 2, "different kind");
});

/* ------------------------------------------------------------ loudness mastering (real ffmpeg) */
const haveFfmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0;
const gen = (dir, name, graph, secs) => {
  const f = join(dir, name);
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-filter_complex", graph, "-map", "[o]", "-t", String(secs), "-ar", "48000", "-ac", "2", f], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return f;
};
// Speech-like: pink noise chopped by a syllable-rate envelope with gaps (high crest factor).
const speech = (secs, delay) => `anoisesrc=color=pink:r=48000:a=0.9:d=${secs},volume='0.5+0.5*sin(2*PI*4*t)':eval=frame,aformat=channel_layouts=stereo,adelay=${Math.round(delay * 1000)}|${Math.round(delay * 1000)}`;
const bed = (secs, db) => `anoisesrc=color=pink:r=48000:a=0.5:d=${secs},volume=${db}dB,aformat=channel_layouts=stereo`;
test("measure() reads a sine at a known level", { skip: !haveFfmpeg && "ffmpeg is not on PATH" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "loud-"));
  try {
    // A stereo sine at amplitude 0.1 (-20 dBFS peak, -23.01 dBFS RMS): integrated about -20 LUFS (two channels sum).
    const f = gen(dir, "sine.wav", "aevalsrc=0.1*sin(2*PI*1000*t)|0.1*sin(2*PI*1000*t):s=48000[o]", 6);
    const m = measure(f);
    assert.ok(Math.abs(m.I - -20.0) <= 0.5, `I ${m.I}`);
    assert.ok(Math.abs(m.TP - -20.0) <= 0.5, `TP ${m.TP}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
for (const [name, build] of [
  ["sparse (6 s of speech in 30 s over a quiet bed)", (d) => gen(d, "in.wav", `${speech(6, 2)}[s];${bed(30, -40)}[b];[s][b]amix=inputs=2:normalize=0:duration=longest[o]`, 30)],
  ["dense (30 s of continuous pink noise)", (d) => gen(d, "in.wav", `${bed(30, 0)}[o]`, 30)],
  ["short (15 s, speech for 11 s then bed)", (d) => gen(d, "in.wav", `${speech(11, 0)}[s];${bed(15, -40)}[b];[s][b]amix=inputs=2:normalize=0:duration=longest[o]`, 15)],
]) {
  test(`master() lands a ${name} at -14 LUFS with true peak at or under -1`, { skip: !haveFfmpeg && "ffmpeg is not on PATH" }, () => {
    const dir = mkdtempSync(join(tmpdir(), "loud-"));
    try {
      const inp = build(dir), out = join(dir, "out.wav");
      const before = measure(inp);
      const r = master(inp, out);
      const m = measure(out);
      console.log(`# ${name}: in ${before.I} LUFS / ${before.TP} dBTP -> out ${m.I} LUFS / ${m.TP} dBTP, ${r.passes} pass(es)`);
      assert.ok(m.I >= -14.5 && m.I <= -13.5, `I ${m.I}`);
      assert.ok(m.TP <= -1.0, `TP ${m.TP}`);
      assert.ok(r.passes >= 1 && r.passes <= 3);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test("a mastered dense mix stays at or under -1 dBTP after the mux's AAC 192k encode", { skip: !haveFfmpeg && "ffmpeg is not on PATH" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "loud-"));
  try {
    const inp = gen(dir, "in.wav", `${bed(30, 0)}[o]`, 30), out = join(dir, "out.wav"), mp4 = join(dir, "out.mp4");
    master(inp, out);
    const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=30", "-i", out, "-t", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", mp4], { encoding: "utf8", windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const m = measure(mp4);
    console.log(`# after AAC 192k in mp4: ${m.I} LUFS / ${m.TP} dBTP`);
    assert.ok(m.TP <= -1.0, `TP ${m.TP}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("master() refuses a bed-only mix that would need more than 20 dB of gain", { skip: !haveFfmpeg && "ffmpeg is not on PATH" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "loud-"));
  try {
    const inp = gen(dir, "in.wav", `${bed(30, -24)}[o]`, 30);
    const before = measure(inp);
    console.log(`# bed-only input: ${before.I} LUFS`);
    assert.throws(() => master(inp, join(dir, "out.wav")), /^Error: the mix measures -?[\d.]+ LUFS; reaching -14 would need \+[\d.]+ dB, so something in it is missing or silent$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ------------------------------------------------------------ mastering keeps time and float */
// Mono f32 samples of a file's first channel, as a Float32Array.
const samplesOf = (f) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", f, "-af", "pan=mono|c0=c0", "-f", "f32le", "-"], { windowsHide: true, maxBuffer: 512e6 });
  assert.equal(r.status, 0, String(r.stderr));
  const b = r.stdout;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 4)));
};
const genF32 = (dir, name, graph, secs) => {
  const f = join(dir, name);
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-filter_complex", graph, "-map", "[o]", "-t", String(secs), "-c:a", "pcm_f32le", "-ar", "48000", "-ac", "2", f], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return f;
};
test("master() keeps an onset where it was and the length the same", { skip: !haveFfmpeg && "ffmpeg is not on PATH" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "loud-"));
  try {
    // 1.0 s of silence, then a 1 kHz burst of 1 s, then silence to 4 s. The target and ceiling are set so the limiter bites and a second pass is needed.
    const inp = genF32(dir, "in.wav", "aevalsrc='if(between(t,1,2),0.1*sin(2*PI*1000*t),0)|if(between(t,1,2),0.1*sin(2*PI*1000*t),0)':s=48000[o]", 4);
    const out = join(dir, "out.wav");
    const r = master(inp, out, { target: -12, tp: -12 });
    assert.ok(r.passes >= 2, `needs at least two passes to prove the delay does not add up, got ${r.passes}`);
    const onset = (a) => a.findIndex((v) => Math.abs(v) > 0.01);
    const a = samplesOf(inp), b = samplesOf(out);
    const ia = onset(a);
    // the output is louder; find its onset at 5% of its own peak
    let pk = 0; for (const v of b) pk = Math.max(pk, Math.abs(v));
    const ib = b.findIndex((v) => Math.abs(v) > 0.05 * pk);
    assert.ok(ia > 40000, `input onset ${ia}`);
    assert.ok(Math.abs(ib - ia) <= 48, `onset moved from ${ia} to ${ib}`);
    assert.ok(Math.abs(b.length - a.length) <= 48, `length ${a.length} -> ${b.length}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("master() holds a float mix that peaks over full scale under the ceiling without clipping", { skip: !haveFfmpeg && "ffmpeg is not on PATH" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "loud-"));
  try {
    // A 1 kHz tone at +3 dBFS peak, in a float WAV (ffmpeg's volume on a float output keeps the overs).
    const inp = genF32(dir, "in.wav", "aevalsrc=0.5*sin(2*PI*1000*t)|0.5*sin(2*PI*1000*t):s=48000,volume=15dB:precision=float[o]", 6);
    let pk = 0; for (const v of samplesOf(inp)) pk = Math.max(pk, Math.abs(v));
    assert.ok(pk > 1.2, `the raw mix peaks at ${pk}, over full scale`);
    const out = join(dir, "out.wav");
    master(inp, out);
    const m = measure(out);
    assert.ok(m.TP <= -1.0, `TP ${m.TP}`);
    const b = samplesOf(out);
    let run = 0, longest = 0, top = 0;
    for (const v of b) top = Math.max(top, Math.abs(v));
    for (const v of b) { if (Math.abs(v) >= top * 0.999) { run++; longest = Math.max(longest, run); } else run = 0; }
    assert.ok(top < 0.95, `output peak ${top}`);
    assert.ok(longest < 4, `a flat run of ${longest} samples at the peak`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
