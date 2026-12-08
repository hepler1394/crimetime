// node --test automation/test-quiz-check.mjs
// Mocks only: no model, no network, no files outside this one.
import test from "node:test";
import assert from "node:assert/strict";
import { yearClaims, indexSource, untiedYears, checkQuestion, checkQuiz } from "./quiz-check.mjs";

// The record as the primary sources give it (Sheppard v. Maxwell, 384 U.S. 333; the Cleveland
// State Sheppard archive): the trial ended in 1954, Kirk's affidavit is 1955.
const SHEPPARD = `Marilyn Sheppard was killed in her bedroom in Bay Village, Ohio, on July 4, 1954. The trial of Dr. Sam Sheppard began in October 1954 and ended with his conviction on December 21, 1954. After the verdict, the defense hired Dr. Paul Kirk, a criminalist at Berkeley, to examine the bedroom. In 1955 Paul Kirk signed an affidavit setting out his reading of the bloodstains, including his opinion that the attacker was left-handed. The affidavit was filed with a motion for a new trial, which was denied. In 1966 the Supreme Court ruled in Sheppard v. Maxwell that pretrial publicity had denied him a fair trial, and he was acquitted at a retrial that year.`;

const asPublished = {
  q: "Which landmark 1955 murder trial brought modern bloodstain pattern analysis into American courtrooms through Dr. Paul Kirk?",
  options: ["The Lindbergh kidnapping trial", "The Sam Sheppard trial", "The Boston Strangler trial", "The Jeffrey MacDonald trial"],
  answer: 1,
  explain: "Dr. Paul Kirk's 1955 affidavit in the Sam Sheppard case showed the killer was likely left-handed based on blood distribution.",
};
const corrected = {
  q: "Which case did Dr. Paul Kirk analyze in a 1955 post-trial affidavit?",
  options: ["The Lindbergh kidnapping case", "The Sam Sheppard case", "The Boston Strangler case", "The Jeffrey MacDonald case"],
  answer: 1,
  explain: "The original Sheppard trial ended in 1954. Kirk examined the bedroom afterward for the defense and set out his reading of the bloodstains in a 1955 affidavit, including his opinion that the attacker was left-handed. That was Kirk's interpretation, not proof.",
};

test("regression 2026-12-08: a year in the source is not enough, it must be tied to the event", () => {
  const index = indexSource(SHEPPARD);
  // 1955 is in the source, and so is every name. The old kind of check passes this.
  assert.ok(index.found("1955") && index.found("Paul Kirk") && index.found("Sam Sheppard"));
  const reasons = checkQuestion(asPublished, index);
  assert.ok(reasons.includes("1955 is in the source, but not in a sentence about the trial the question ties it to"), reasons.join(" | "));
});

test("the corrected question passes: 1954 with the trial, 1955 with the affidavit", () => {
  assert.deepEqual(checkQuestion(corrected, indexSource(SHEPPARD)), []);
});

test("post-trial and pretrial are not the trial", () => {
  assert.deepEqual(yearClaims("Kirk analyzed the case in a 1955 post-trial affidavit."), [{ year: "1955", kinds: ["affidavit"] }]);
});

test("each year takes the events of its own clause; a clause with no year lends its events to the nearest one", () => {
  assert.deepEqual(yearClaims("Convicted in 1954, he was acquitted at a retrial in 1966."), [
    { year: "1954", kinds: ["conviction"] },
    { year: "1966", kinds: ["retrial", "acquittal"] },
  ]);
  assert.deepEqual(yearClaims("In 1955, Kirk signed an affidavit."), [{ year: "1955", kinds: ["affidavit"] }]);
  assert.deepEqual(untiedYears("Convicted in 1954, he was acquitted at a retrial in 1966.", indexSource(SHEPPARD)), []);
});

test("regression 2026-12-08: the Zodiac excerpt's 1968 is a year of the attacks, not of the ciphers", () => {
  const zodiac = `The Zodiac murdered five known victims in the San Francisco Bay Area between December 1968 and October 1969. Letters postmarked July 31, 1969 carried the three parts of the first cipher. A letter postmarked April 20, 1970 contained a 13-character cipher, and a letter postmarked June 26, 1970 contained a 32-character cipher.`;
  const index = indexSource(zodiac);
  const bad = untiedYears("Between 1968 and 1969, an unidentified serial killer sent four cryptograms to Bay Area newspapers.", index);
  assert.deepEqual(bad.map((b) => b.year), ["1968"]);
  assert.deepEqual(untiedYears("In 1969 and 1970, an unidentified serial killer sent four cryptograms to Bay Area newspapers.", index), []);
});

test("a year the source never gives, and a name it never gives, are both reasons", () => {
  const q = { q: "Who prosecuted the 1957 trial?", options: ["John Mahon", "a", "b", "c"], answer: 0, explain: "" };
  const reasons = checkQuestion(q, indexSource(SHEPPARD));
  assert.deepEqual(reasons, ["not in the source: 1957, Mahon"]);
  assert.deepEqual(untiedYears("The trial was held in 1957.", indexSource(SHEPPARD)).map((u) => u.reason), ["1957 is not in the source"]);
});

test("a year beside no recognised event needs a source sentence that shares the claim's words", () => {
  const index = indexSource(SHEPPARD);
  assert.deepEqual(untiedYears("The defense hired a Berkeley criminalist in 1954.", index).length, 1);
  assert.deepEqual(untiedYears("The bedroom in Bay Village was the scene in 1954.", index), []);
});

test("wrong options are not claims", () => {
  const q = { ...corrected, options: ["The Zebra case of 1973", "The Sam Sheppard case", "x", "y"] };
  assert.deepEqual(checkQuestion(q, indexSource(SHEPPARD)), []);
});

test("a quiz drops its unsupported questions and is held whole below three", () => {
  const filler = (n) => ({ q: `What did the defense hire a criminalist to examine (${n})?`, options: ["The bedroom", "a", "b", "c"], answer: 0, explain: "" });
  const mixed = checkQuiz({ questions: [asPublished, corrected, filler(1), filler(2)] }, SHEPPARD);
  assert.equal(mixed.ok, true);
  assert.equal(mixed.kept.length, 3);
  assert.equal(mixed.held.length, 1);
  assert.equal(mixed.held[0].q, asPublished.q);
  const thin = checkQuiz({ questions: [asPublished, corrected, filler(1)] }, SHEPPARD);
  assert.equal(thin.ok, false);
  assert.match(thin.why, /only 2 of 3/);
});

test("no source, no quiz", () => {
  const r = checkQuiz({ questions: [corrected] }, "");
  assert.equal(r.ok, false);
  assert.equal(r.why, "no source to check against");
});
