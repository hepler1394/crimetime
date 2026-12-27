import test from "node:test";
import assert from "node:assert/strict";
import { planReviewedDigestEvents } from "./community/digest-event-plan.mjs";

// Entirely fictional case developments and recipients. Same two-week shape as the
// identified regression; no inbox metadata, recipient information, or real article.
const member = { id: "fixture-member", confirmed_at: "2026-12-01", unsubscribed_at: null };
const caseSlug = "the-delphi-murder-case-2017"; // existing alias mapping, not a real update
const follows = [caseSlug];
const row = (id, date, title, slug = caseSlug) => ({
  id, case_slug: slug, happened_on: date, title, summary: "Fictional fixture.",
  status: "approved", url: "https://example.test/report/" + id, source: "Fixture " + id,
});
const ruling = { eventId: "fixture-docket-1-order", eventDate: "2026-12-18", kind: "court-order", actor: "Fixture court", outcome: "reversed", evidenceUrl: "https://example.test/order/1" };
const family = { eventId: "fixture-family-statement", eventDate: "2026-12-21", kind: "statement", actor: "Fixture family", outcome: "response", evidenceUrl: "https://example.test/statement/family" };
const police = { eventId: "fixture-police-statement", eventDate: "2026-12-18", kind: "statement", actor: "Fixture police", outcome: "response", evidenceUrl: "https://example.test/statement/police" };
const review = (r, identity) => ({...identity, reviewed: true, rowId: r.id, caseSlug: r.case_slug, url: r.url, title: r.title, summary: r.summary, storedDate: r.happened_on});
const weekOne = [row("w1a", "2026-12-18", "Fixture ruling reversed"), row("w1b", "2026-12-18", "Fixture court orders further proceedings", "delphi-the-appeal")];
const weekTwo = [
  row("w2a", "2026-12-24", "Fixture family speaks again in report"),
  row("w2b", "2026-12-21", "Fixture statement recapped"),
  row("w2c", "2026-12-21", "Fixture ruling recap"),
  row("w2d", "2026-12-18", "Fixture police response"),
  row("w2e", "2026-12-18", "Fixture second report of order"),
];
const mapping = new Map([...weekOne.map(r => [r.id, review(r, ruling)]),
  ...weekTwo.map((r, i) => [r.id, review(r, [family, family, ruling, police, ruling][i])])]);
const plan = (rows, extra = {}) => planReviewedDigestEvents({
  member, follows, eligibleRows: rows, reviewedById: mapping, ...extra,
});
const first = plan(weekOne);
const receipt = { memberId: member.id, state: "provider_accepted", dry: false, providerId: "fixture-msg", eventKeys: first.newEvents.map(g => g.key) };

test("first eligible follower gets one reviewed ruling with both source links across aliases", () => {
  assert.equal(first.newEvents.length, 1);
  assert.equal(first.newEvents[0].reports.length, 2);
  assert.equal(first.newEvents[0].eventDate, ruling.eventDate);
  assert.equal(first.newEvents[0].links.length, 3);
});
test("returning follower gets two genuine new developments, not the previously accepted ruling", () => {
  const p = plan(weekTwo, { receipts: [receipt] });
  assert.deepEqual(p.newEvents.map(g => g.kind), ["statement", "statement"]);
  assert.deepEqual(p.newEvents.map(g => g.actor), [family.actor, police.actor]);
  assert.equal(p.newEvents[0].reports.length, 2);
  assert.equal(p.newEvents[0].eventDate, "2026-12-21");
  assert.equal(p.alreadyAccepted.length, 1);
  assert.equal(p.alreadyAccepted[0].links.length, 3);
  assert.equal(p.unresolved.length, 0);
});
test("no historical receipts means no backfilled assumption based on another reader or approval time", () => {
  const p = plan(weekTwo, { member: {...member, last_digest_at:"2026-12-20"}, receipts:[{...receipt, memberId:"other-fixture"}] });
  assert.equal(p.newEvents.length, 3);
  assert.equal(p.alreadyAccepted.length, 0);
});
test("failed, dry, uncertain or missing-provider receipts never suppress", () => {
  const receipts = [{...receipt,state:"failed"}, {...receipt,dry:true}, {...receipt,state:"unknown"}, {...receipt,providerId:""}, {...receipt,dry:undefined}];
  assert.equal(plan(weekTwo, {receipts}).newEvents.length, 3);
});
test("distinct later ruling and contradictory outcome cannot merge even if event ID repeats", () => {
  const later = row("later","2026-12-23","Fixture later order");
  const contrary = row("contrary","2026-12-18","Fixture contrary ruling");
  const reviewedById = new Map(mapping);
  reviewedById.set(later.id, review(later,{...ruling,eventDate:"2026-12-23"}));
  reviewedById.set(contrary.id, review(contrary,{...ruling,outcome:"affirmed"}));
  const p = plan([...weekTwo,later,contrary],{reviewedById,receipts:[receipt]});
  assert.equal(p.newEvents.length,4);
  assert.equal(p.alreadyAccepted.length,1);
});
test("different same-day court orders remain distinct", () => {
  const other = row("other","2026-12-18","Fixture separate order");
  const reviewedById = new Map(mapping).set(other.id,review(other,{...ruling,eventId:"fixture-docket-2-order"}));
  assert.equal(plan([...weekOne,other],{reviewedById}).newEvents.length,2);
});
test("missing or stale review and invalid event dates stay visible as unresolved", () => {
  const missing = row("unmapped","2026-12-18","Fixture unknown");
  const changed = {...weekTwo[0],summary:"Changed fictional summary."};
  const bad = row("bad","2026-12-18","Fixture invalid date");
  const reviewedById = new Map(mapping).set(bad.id,review(bad,{...ruling,eventDate:"2026-02-30"}));
  const p = plan([missing,changed,bad],{reviewedById,receipts:[receipt]});
  assert.deepEqual(p.unresolved,[missing,changed,bad]);
  assert.equal(p.alreadyAccepted.length,0);
});
test("unconfirmed, unsubscribed, unrelated or unapproved rows do not become candidates", () => {
  assert.equal(plan(weekTwo,{member:{...member,confirmed_at:null}}).eligible,false);
  assert.equal(plan(weekTwo,{member:{...member,unsubscribed_at:undefined}}).eligible,false);
  assert.equal(plan(weekTwo,{member:{...member,unsubscribed_at:"2026-12-26"}}).newEvents.length,0);
  assert.deepEqual(plan(weekTwo,{follows:[]}).newEvents,[]);
  assert.deepEqual(plan(weekTwo.map(r=>({...r,status:"pending"}))).unresolved,[]);
});
test("a receipt of this new plan suppresses its reviewed events only on a later accepted replay", () => {
  const p = plan(weekTwo,{receipts:[receipt]});
  const next = {...receipt,providerId:"next-fixture-msg",eventKeys:p.newEvents.map(g=>g.key)};
  const replay = plan(weekTwo,{receipts:[receipt,next]});
  assert.equal(replay.newEvents.length,0);
  assert.equal(replay.alreadyAccepted.length,3);
});

test("review must bind to a stable row ID and usable article link", () => {
  const noId = {...weekOne[0],id:undefined};
  const noUrl = {...weekOne[1],url:"not a URL"};
  const reviewedById = new Map([[undefined,review(noId,ruling)],[noUrl.id,review(noUrl,ruling)]]);
  const p = plan([noId,noUrl],{reviewedById,receipts:[receipt]});
  assert.deepEqual(p.unresolved,[noId,noUrl]);
  assert.equal(p.alreadyAccepted.length,0);
});
