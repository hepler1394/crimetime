// node --test automation/test-audio-compare.mjs
// The cases are the real ones from the Petito audit on 2026-09-18, plus the false alarms that
// had to be tuned out before the audit could be a publish gate.
import test from "node:test";
import assert from "node:assert/strict";
import { compareWords, tokens } from "./audio-compare.mjs";
import { spoken } from "./pronounce.mjs";

// Turn a sentence into the word list the ASR helper returns. "[x]" marks a low-confidence word.
const heard = (s) => s.split(/\s+/).map((w, i) => ({ w: w.replace(/[\[\]]/g, ""), s: i * 0.3, p: /^\[/.test(w) ? 0.01 : 0.95 }));
const kinds = (script, said, ok) => compareWords([script], heard(said), ok).findings.map((f) => f.kind);

test("a clean read finds nothing", () => {
  assert.deepEqual(kinds("He made unauthorized withdrawals using her Capital One debit card.", "He made unauthorized withdrawals using her Capital One debit card."), []);
});
test("Capital One read as Capra One is caught", () => {
  assert.deepEqual(kinds("withdrawals using Petito's Capital One debit card. He took out more", "withdrawals using Petito's Capra One debit card. He took out more"), ["MISHEARD"]);
});
test("a stuttered extra word at low confidence is an artifact", () => {
  assert.deepEqual(kinds("a federal warrant for intent to defraud. He was accused of making", "a federal warrant for intent to defraud. [fraud,] he was accused of making"), ["ARTIFACT"]);
});
test("a confident extra word is the model's business, not a stutter", () => {
  assert.deepEqual(kinds("they drove away on the highway together", "they drove away on the the highway together"), []);
});
test("three dropped words in a row are caught", () => {
  assert.deepEqual(kinds("The medical examiner confirmed she was killed by blunt force injuries to her head", "The medical examiner confirmed she was killed to her head"), ["DROPPED"]);
});
test("a surname heard as a common word is spelling, not a glitch", () => {
  assert.deepEqual(kinds("police took Laundrie to a local hotel for the night", "police took laundry to a local hotel for the night"), []);
});
test("a name suffix the transcriber abbreviates is the same words", () => {
  // Murdaugh, 2026-09-24: held on "the third" heard as "iii" and "junior" heard as "jr".
  assert.deepEqual(kinds("Randolph Murdaugh the Third died peacefully at his home", "Randolph Murdaugh III died peacefully at his home"), []);
  assert.deepEqual(kinds("from his own father, Randolph Junior, who retired", "from his own father, Randolph Jr., who retired"), []);
  // A real slip next to a suffix is still caught.
  assert.deepEqual(kinds("Randolph Murdaugh the Third died peacefully", "Randolph Murdaugh III dried peacefully"), ["MISHEARD"]);
});
test("numbers, plurals and joined words are not findings", () => {
  assert.deepEqual(kinds("He took out more than a thousand dollars that week", "He took out more than $1,000 that week"), []);
  assert.deepEqual(kinds("sobbing in the passenger seat of the van", "sobbing in the passengers seat of the van"), []);
  assert.deepEqual(kinds("part of the vanlife movement that summer", "part of the van life movement that summer"), []);
});
test("a past tense folded into the next word is speech, not a glitch", () => {
  assert.deepEqual(kinds("They planned to spend four months visiting state and national parks", "They plan to spend four months visiting state and national parks"), []);
  assert.deepEqual(kinds("Police separated them for the night and drove away", "Police separate them for the night and drove away"), []);
});
test("names the transcriber spells its own way are not findings", () => {
  assert.deepEqual(kinds("Officer Scott Coonts arrived at the house that afternoon", "Officer Scott Koontz arrived at the house that afternoon"), []);
  assert.deepEqual(kinds("They arrived at the Cervi 319 worksite that night", "They arrived at the Servi 319 worksite that night"), []);
  assert.deepEqual(kinds("he had driven them from the house to the site", "he had driven them for the house to the site"), []);
  assert.deepEqual(kinds("It was Sharon's partner, Ron Grantski, who ultimately dialed 911.", "It was Sharon's partner, Ron Gransky, who ultimately dialed 911."), []);
  assert.deepEqual(kinds("It was Sharon's partner, Ron Grantski, who ultimately dialed 911.", "It was Sharon's partner, Ron Gratsky, who ultimately dialed 911."), ["MISHEARD"]);
});
test("a run of names is judged word by word", () => {
  const script = "Ethan Chapin, Madison Mogen, Xana Kernodle, and Kaylee Goncalves were all killed in the attack";
  assert.deepEqual(kinds(script, "Ethan Chapin, Madison Mogan, Zana Kernodle, and Kaley Goncalves were all killed in the attack", ["Xana"]), []);
  assert.deepEqual(kinds(script, "Ethan Chapman, Madison Mogan, Zana Knodel, and Kalyan Calvez were all killed in the attack", ["Xana"]), ["MISHEARD"]);
});
test("a garbled last word of a paragraph is still caught", () => {
  assert.deepEqual(kinds("On November 23, authorities announced their conclusion.", "On November 23rd, he announced their conclusion."), ["MISHEARD"]);
});
test("audioOk lets a name through", () => {
  assert.deepEqual(kinds("She worked at a Publix supermarket in North Port", "She worked at a public supermarket in North Port"), ["MISHEARD"]);
  assert.deepEqual(kinds("She worked at a Publix supermarket in North Port", "She worked at a public supermarket in North Port", ["Publix"]), []);
});
// Every case below is a real finding that held a finished episode on 2026-09-20. All ten were
// the transcriber spelling a word its own way, and between them they cost two episodes a day.
test("a silent letter is a spelling, not a mispronunciation", () => {
  // Turner Guilford KNIGHT Correctional Center, written "night". The clone says it correctly.
  assert.deepEqual(kinds("she stayed in the Turner Guilford Knight Correctional Center that year", "she stayed in the Turner Guilford night Correctional Center that year"), []);
  assert.deepEqual(kinds("the detective who wrote the note that night", "the detective who wrote the note that knight"), []);
});
test("Stephen and Steven are the same name out loud", () => {
  assert.deepEqual(kinds("One writer who has followed the case for years, Stephen Singular, said so", "One writer who has followed the case for years, Steven Singular, said so"), []);
  assert.deepEqual(kinds("the report filed by Detective Redfearn that afternoon", "the report filed by Detective Redfern that afternoon"), []);
});
test("a reduced pronunciation is speech, not a defect", () => {
  assert.deepEqual(kinds("Stop on that for a second, because April 1 is the whole case in miniature", "Stop on that for a second, cause April 1 is the whole case in miniature"), []);
});
test("a small word flipped next to a name is still just a small word", () => {
  // "Clenney's account to police" written "Clenny's account of police": the name was the only
  // reason the run was reported at all.
  assert.deepEqual(kinds("Clenney's account to police was that he shoved her", "Clenny's account of police was that he shoved her"), []);
});
test("a possessive the transcriber ran together is covered by the allow list", () => {
  assert.deepEqual(kinds("material from a mixed blood sample on JonBenét's underwear", "material from a mixed blood sample on JonBenese underwear", ["JonBenet"]), []);
});
test("a name that contains a number is still checked", () => {
  // tokens() maps "One" to "1", and the rule that forgives however a number was spelled used to
  // throw away the whole difference with it. "Capital One" read as "Capstone Mutual" produced
  // nothing at all - the exact shape of the failure this gate exists for. Found on 2026-09-21
  // by staging defects into the Petito audio and checking they survived.
  assert.deepEqual(kinds("he made withdrawals using Capstone Mutual debit card and left", "he made withdrawals using Capital One debit card and left"), ["MISHEARD"]);
  // And a difference that really is only about how a number was written is still forgiven.
  assert.deepEqual(kinds("He took out more than a thousand dollars that week", "He took out more than $1,000 that week"), []);
  assert.deepEqual(kinds("the Turner Guilford Knight Correctional Center on Sixth Street", "the Turner Guilford night Correctional Center on 6th Street"), []);
  // Forms tokens() has no digit for, and the wreckage of "a.m." after the punctuation goes.
  assert.deepEqual(kinds("four women in their twenties named Shannan and Megan", "four women in their 20s named Shannon and Megan"), []);
  assert.deepEqual(kinds("victims ranged from their twenties to their mid forties", "victims ranged from their 20s to their mid 40s"), []);
  assert.deepEqual(kinds("at 3:00 a.m. Xana and Ethan returned", "at 3 am Zana and Ethan returned"), []);
});
test("a surname the transcriber has never seen is not a mispronunciation", () => {
  // One episode produced "Kohberger" as "cobreter", "kolberger" and "koberter". One consonant
  // out of a long word is forgiven; two is not, which is what keeps Capital and Capra apart.
  assert.deepEqual(kinds("prosecutors said Kohberger drove past the house that night", "prosecutors said cobreter drove past the house that night"), []);
  assert.deepEqual(kinds("the sample showed centimorgans shared with the suspect", "the sample showed cinamorgans shared with the suspect"), []);
  assert.deepEqual(kinds("a Denver reporter named Tomas Hoppough covered it", "a Denver reporter named Thomas Hoppow covered it"), []);
});
test("the mispronunciation that started all of this is still caught", () => {
  // If any of the rules above ever swallow this, the gate is worthless.
  assert.deepEqual(kinds("withdrawals using Petito's Capital One debit card. He took out more", "withdrawals using Petito's Capra One debit card. He took out more"), ["MISHEARD"]);
  assert.deepEqual(kinds("She worked at a Publix supermarket in North Port", "She worked at a public supermarket in North Port"), ["MISHEARD"]);
});
test("a finding carries the seconds a second listen needs", () => {
  const f = compareWords(["withdrawals using Petito's Capital One debit card"], heard("withdrawals using Petito's Capra One debit card")).findings[0];
  assert.equal(f.kind, "MISHEARD");
  assert.ok(Array.isArray(f.seconds) && f.seconds.length === 2, "seconds span");
  assert.equal(f.said, "capital");
  assert.equal(f.heard, "capra");
});
test("an accented name stays one word", () => {
  // "JonBenét's" used to come apart into "jonben" and "ts", because the strip that
  // removes punctuation turned the accented letter into a space. The audit then
  // reported the script saying "jonben ts" on every episode about her.
  assert.deepEqual(tokens("JonBenét's"), ["jonbenets"]);
  assert.deepEqual(tokens("JonBenét"), ["jonbenet"]);
  assert.deepEqual(kinds("The DNA came from JonBenét's underwear", "The DNA came from JonBenet's underwear"), []);
});
test("a respelled name passes only as itself", () => {
  // Until 2026-10-06 every name in pronunciations.json went on the blanket allow list, so it
  // passed however it was heard: Golden State Killer audited clean saying "Rockland" for Rocklin.
  // The script is voiced as spoken(text), so that is what the audit compares against.
  const line = (name) => `He studied police science at Sierra College in ${name} and graduated with honors that spring`;
  const k = (said) => compareWords([spoken(line("Rocklin"))], heard(line(said))).findings.map((f) => f.kind);
  assert.deepEqual(k("Rocklin"), []);
  assert.deepEqual(k("Rocklinn"), []);
  assert.deepEqual(k("Rockland"), ["MISHEARD"]);
  const m = (said) => compareWords([spoken("They drove out to the Murdaugh property at Moselle that night")], heard(`They drove out to the ${said} property at Moselle that night`)).findings.map((f) => f.kind);
  assert.deepEqual(m("Murdaugh"), []);
  assert.deepEqual(m("Murdock"), []);
  assert.deepEqual(m("Murdaw"), ["MISHEARD"]);
});

// 2026-12-21: Colleton County is said CALL-tun where it is, and the clone said it three ways in the
// Murdaugh episode. Voiced "Callton", the name said right comes back "Callton", "Calton" or, from
// large-v3-turbo, "Carlton" (it wrote that for counsel at the state Supreme Court too). "Carlton"
// is on the name's "heard" list; it is not a pass for any other name.
test("a name's heard spellings pass for that name only", () => {
  const line = (name) => `In July 2022, a ${name} County grand jury indicted Alex on two counts of murder`;
  assert.equal(spoken(line("Colleton")), line("Callton"));
  const k = (said) => compareWords([spoken(line("Colleton"))], heard(line(said))).findings.map((f) => f.kind);
  assert.deepEqual(k("Colleton"), []);
  assert.deepEqual(k("Callton"), []);
  assert.deepEqual(k("Calton"), []);
  assert.deepEqual(k("Carlton"), []);
  assert.deepEqual(k("Charlton"), ["MISHEARD"]);
  const r = (said) => compareWords([spoken("He studied at Sierra College in Rocklin that spring")], heard(`He studied at Sierra College in ${said} that spring`)).findings.map((f) => f.kind);
  assert.deepEqual(r("Carlton"), ["MISHEARD"]);
});

// 2026-11-09: The Touch DNA of JonBenet sat unpublished for two weeks on three of these. The
// pronunciation list maps "JonBenet" to "JonBenét", which is the same token, and registering
// that as an alias sent the name down the strict branch where "John Benet" can never pass.
test("JonBenet written as John Benet by the transcriber is not a finding", () => {
  assert.deepEqual(kinds("the night JonBenet was found in the basement of the house", "the night John Benet was found in the basement of the house"), []);
  assert.deepEqual(kinds("investigators on the JonBenet Ramsey case said that Smit was wrong", "investigators on the John Benet Ramsey case said that Smit was wrong"), []);
});
// 2026-11-23: both re-voiced episodes rendered clean and were held on these, confirmed on the
// second listen because the transcriber writes them the same way every time.
test("a case name written the lawyer's way is not a finding", () => {
  assert.deepEqual(kinds("In a defamation lawsuit called Wolf versus Ramsey, Judge Julie Carnes wrote that", "In a defamation lawsuit called Wolf vs Ramsey, Judge Julie Carnes wrote that"), []);
  assert.deepEqual(kinds("The motion relied on a Supreme Court case, Brady versus Maryland. Under Brady", "The motion relied on a Supreme Court case, Brady v Maryland. Under Brady"), []);
  assert.deepEqual(kinds("The motion relied on a Supreme Court case, Brady versus Maryland. Under Brady", "The motion relied on a Supreme Court case, Brady murder Maryland. Under Brady"), ["MISHEARD"]);
});
test("sch in a name can be sh: Pasch heard as Pash is not a finding, Pasch heard as Patch is", () => {
  assert.deepEqual(kinds("She was interred beside her half-sister, Elizabeth Pasch Ramsey, who had died", "She was interred beside her half-sister, Elizabeth Pash Ramsey, who had died"), []);
  assert.deepEqual(kinds("She was interred beside her half-sister, Elizabeth Pasch Ramsey, who had died", "She was interred beside her half-sister, Elizabeth Park Ramsey, who had died"), ["MISHEARD"]);
});
test("half of JonBenet going missing is still caught", () => {
  assert.deepEqual(kinds("it had no effect on the JonBenet investigation. The State Bureau took over", "it had no effect on the Jon The State Bureau took over"), ["MISHEARD"]);
});
test("a real respelling stays strict: Murdaugh said as Murdaw is still wrong", () => {
  assert.deepEqual(kinds(spoken("Alex Murdaugh was at the kennels that night"), "Alex Murdaw was at the kennels that night"), ["MISHEARD"]);
});

test("a dollar sign is the word dollars", () => {
  // Petito rewrite, 2026-12-02: held on "three million dollars to Nichole" heard "$3 million to Nicole".
  assert.deepEqual(kinds("resulted in an award of three million dollars to Nichole Schmidt, the administrator", "resulted in an award of $3 million to Nicole Schmidt, the administrator"), []);
  assert.deepEqual(kinds("a transfer of seven hundred dollars was made from her account", "a transfer of $700 was made from her account"), []);
  // A real slip next to the amount is still caught.
  assert.deepEqual(kinds("three million dollars to Nichole Schmidt, the administrator of the estate", "$3 million to Nicole Schmidt, the investigator of the estate"), ["MISHEARD"]);
});
test("a respelled name next to a word the transcriber joined is judged by its sound", () => {
  // Kohberger, 2026-12-03: "Goncalves' former long-time boyfriend" (voiced "Gonsalvez") heard as
  // "Gonsalves' former longtime" by large-v3-turbo. Right name, and "long time" written as one word,
  // but the counts no longer lined up, so the strict name branch held it on a second listen.
  const line = "made several unanswered calls to Goncalves' former long-time boyfriend, a fellow student.";
  const k = (said) => compareWords([spoken(line)], heard(said)).findings.map((f) => f.kind);
  assert.deepEqual(k("made several unanswered calls to Gonsalves' former longtime boyfriend, a fellow student."), []);
  assert.deepEqual(k("made several unanswered calls to Gonsalvezs former longtime boyfriend, a fellow student."), []);
  // The name itself stays strict: no v is not the name.
  assert.deepEqual(k("made several unanswered calls to Gonzalez's former longtime boyfriend, a fellow student."), ["MISHEARD"]);
  assert.deepEqual(k("made several unanswered calls to Consalves' former longtime boyfriend, a fellow student."), ["MISHEARD"]);
});

test("a clock time voiced in the thousands is caught, said right it is not", () => {
  // Laci, 2026-12-15: "8:30 p.m." was voiced "eight thousand thirty" and heard "8 ,030 p .m.".
  const script = spoken("Later that evening, around 8:30 p.m., Sharon Rocha spoke with her daughter on the phone.");
  assert.match(script, /eight thirty p\.m\./);
  assert.notDeepEqual(kinds(script, "Later that evening, around 8 ,030 p .m., Sharon Rocha spoke with her daughter on the phone."), []);
  assert.notDeepEqual(kinds(script, "Later that evening, around 8,030 p.m., Sharon Rocha spoke with her daughter on the phone."), []);
  assert.notDeepEqual(kinds(script, "Later that evening, around eight thousand thirty p.m., Sharon Rocha spoke with her daughter on the phone."), []);
  assert.deepEqual(kinds(script, "Later that evening, around 8:30 p.m., Sharon Rocha spoke with her daughter on the phone."), []);
  assert.deepEqual(kinds(script, "Later that evening, around 8.30 p.m., Sharon Rocha spoke with her daughter on the phone."), []);
  assert.deepEqual(kinds(script, "Later that evening, around eight thirty p.m., Sharon Rocha spoke with her daughter on the phone."), []);
  // A real thousand in the script is still only spelling.
  assert.deepEqual(kinds("police had more than 1,600 people in their index", "police had more than 1600 people in their index"), []);
  assert.deepEqual(kinds("police had more than 1,600 people in their index", "police had more than one thousand six hundred people in their index"), []);
});

test("a time said right but written glued is not a finding; a misread one glued is", () => {
  const script = spoken("Around 10:30 that night, Warwick saw Alex carry a sleeping JJ upstairs.");
  assert.deepEqual(kinds(script, "Around 1030 that night, Warwick saw Alex carry a sleeping JJ upstairs."), []);
  const s2 = spoken("Detectives believe it happened between 4:00 and 4:25 a.m. that morning.");
  assert.notDeepEqual(kinds(s2, "Detectives believe it happened between 4 ,000 and 4,025 a.m. that morning."), []);
  assert.deepEqual(kinds(s2, "Detectives believe it happened between 4 and 4:25 a.m. that morning."), []);
  // A year the transcriber heard as extra words is not a time.
  assert.deepEqual(kinds("Police had Chad and Lori in custody by the summer of 2020, and", "Police had Chad and Lori in custody by the summer of 2020, and"), []);
});
test("a different year is caught, the same year written alike is not", () => {
  const script = "Valerie in 2000. Jessica in 2003. Maureen in 2007. Melissa in 2009. Then Megan and Amber";
  assert.notDeepEqual(kinds(script, "Valerie in 2000. Jessica in 2007. Maureen in 2007. Then Megan and Amber"), []);
  assert.deepEqual(kinds(script, "Valerie in 2000. Jessica in 2003. Maureen in 2007. Melissa in 2009. Then Megan and Amber"), []);
  assert.deepEqual(kinds("he was arrested in 2023 and charged", "he was arrested in 2023 and charged"), []);
});
test("a different amount, age or count is caught; the same number written another way is not", () => {
  const k = (s, h) => kinds(spoken(s), h);
  assert.notDeepEqual(k("She had saved $4,000 for the trip west.", "She had saved $400 for the trip west."), []);
  assert.notDeepEqual(k("He was 25 years old when he was arrested.", "He was 35 years old when he was arrested."), []);
  assert.notDeepEqual(k("Police interviewed 1,600 people that winter.", "Police interviewed 600 people that winter."), []);
  for (const h of ["She had saved $4,000 for the trip west.", "She had saved four thousand dollars for the trip west.", "She had saved 4 000 for the trip west."])
    assert.deepEqual(k("She had saved $4,000 for the trip west.", h), [], h);
  for (const h of ["Police interviewed 1600 people that winter.", "Police interviewed sixteen hundred people that winter.", "Police interviewed one thousand six hundred people that winter."])
    assert.deepEqual(k("Police interviewed 1,600 people that winter.", h), [], h);
  assert.deepEqual(k("It was 10:06 p.m. when the call came in.", "It was 10:06 p.m. when the call came in."), []);
  assert.deepEqual(k("It was 10:06 p.m. when the call came in.", "It was 1006 p.m. when the call came in."), []);
  assert.deepEqual(k("It was 4:00 a.m. when the call came in.", "It was 4:00 a.m. when the call came in."), []);
  assert.deepEqual(k("In 2024 the board met again.", "In twenty twenty-four the board met again."), []);
  assert.deepEqual(k("She was in her twenties then.", "She was in her 20s then."), []);
  assert.deepEqual(k("The ring cost $3.5 million in all.", "The ring cost $3.5 million in all."), []);
  assert.deepEqual(k("He waited for four hours that night.", "He waited for for hours that night."), []);
});

test("numbers split by the transcriber, said in words, or cut by the aligner are one number", () => {
  const k = (s, h) => kinds(spoken(s), h);
  assert.deepEqual(k("He must serve at least 175 years before parole.", "He must serve at least one hundred and seventy-five years before parole."), []);
  assert.deepEqual(k("It cost them a hundred and seventy-seven thousand dollars that year.", "It cost them $177 ,000 that year."), []);
  assert.deepEqual(k("He was charged in 2023 with a thirty-seventh count.", "He was charged in 2023 with a 37th count."), []);
  assert.deepEqual(k("Police had more than 1,600 names on the list.", "Police had more than 1 600 names on the list."), []);
  // A time read in the thousands with p.m. stuck to it, as faster-whisper writes it.
  assert.notDeepEqual(k("The timestamp on that video is 8:44 p.m. that night.", "The timestamp on that video is 8 ,044pm that night."), []);
  // An inserted number with nothing against it is the stray-sound rule's, not this one's.
  assert.deepEqual(k("Because he died in December 2019, he was never charged.", "Because he died in December 2019, he was never charged."), []);
});

// 2026-12-16: the decimal point went with the punctuation, so "6.5" heard as "65" and "$1.82" as
// "$182" read as the same digits written together.
test("a decimal that lost its point is a different number", () => {
  assert.deepEqual(kinds("He was 6.5 miles from the house.", "He was 65 miles from the house."), ["MISHEARD"]);
  assert.deepEqual(kinds("The stock fell to $1.82 a share.", "The stock fell to $182 a share."), ["MISHEARD"]);
  assert.deepEqual(kinds("The DNA was 1.6 percent of the sample.", "The DNA was 16 percent of the sample."), ["MISHEARD"]);
});
test("a decimal written apart, said in words, or in millions is still itself", () => {
  for (const h of ["He was 6.5 miles from the house.", "He was 6 .5 miles from the house.", "He was six point five miles from the house."])
    assert.deepEqual(kinds("He was 6.5 miles from the house.", h), [], h);
  for (const h of ["The casino paid $5.32 million that year.", "The casino paid 5.32 million dollars that year.", "The casino paid five point three two million dollars that year.", "The casino paid $5,320,000 that year."])
    assert.deepEqual(kinds("The casino paid $5.32 million that year.", h), [], h);
  assert.deepEqual(kinds(spoken("At 2:13 p.m., her phone recorded a man."), "At 2 .13pm, her phone recorded a man."), []);
  assert.deepEqual(kinds("He owned a .22-caliber rifle.", "He owned a 22 caliber rifle."), []);
  assert.deepEqual(kinds("He owned a .22-caliber rifle.", "He owned a .22 caliber rifle."), []);
});
test("a decimal the transcriber split into two words is one number", () => {
  assert.deepEqual(kinds("It sold for 3.9 million dollars to buyers.", "It sold for $3 .9 million to buyers."), []);
  assert.deepEqual(kinds("It shared only 70.7 centimorgans of DNA.", "It shared only 70 .7 centimorgans of DNA."), []);
  assert.deepEqual(kinds("He cashed in about 5.32 million dollars at the casino.", "He cashed in about $532 million at the casino."), ["MISHEARD"]);
});
test("a clock time the transcriber wrote with a point is still the time", () => {
  assert.deepEqual(kinds(spoken("At 2:07 p.m., Libby posted a photo."), "At 2 .07pm, Libby posted a photo."), []);
  assert.deepEqual(kinds(spoken("At 2:13 p.m., her phone recorded a man."), "At 2 .13pm, her phone recorded a man."), []);
});
test("a decimal is voiced in words and judged against what was heard", () => {
  assert.equal(spoken("about 5.32 million dollars"), "about five point three two million dollars");
  assert.equal(spoken("a .22-caliber rifle for $1.82"), "a .22-caliber rifle for $1.82");
  assert.deepEqual(kinds(spoken("He cashed in about 5.32 million dollars at the casino."), "He cashed in about $5.32 million at the casino."), []);
  assert.deepEqual(kinds(spoken("He cashed in about 5.32 million dollars at the casino."), "He cashed in about $532 million at the casino."), ["MISHEARD"]);
  assert.deepEqual(kinds(spoken("It shared only 70.7 centimorgans of DNA."), "It shared only 70 .7 centimorgans of DNA."), []);
});
test("a time with seconds is said in words and heard as itself", () => {
  const script = "The time on that call is 11:55:42 a.m. She asked for help.";
  assert.equal(spoken(script), "The time on that call is eleven fifty-five a.m. and forty-two seconds. She asked for help.");
  assert.deepEqual(kinds(spoken(script), "The time on that call is 11:55 a.m. and 42 seconds. She asked for help."), []);
  assert.deepEqual(kinds(spoken(script), "The time on that call is eleven fifty-five a.m. and forty-two seconds. She asked for help."), []);
  assert.notDeepEqual(kinds(spoken(script), "The time on that call is 11,055 a.m. and 42 seconds. She asked for help."), []);
});
// 2026-12-16: Bradley held three takes running on "he'd lost 5.1 million" - said right every time.
// The script has no "dollars"; the transcriber wrote "$5 .1 million", and the "dollars" its "$"
// stands for was judged a word the clone added. "he'd" heard as "he" is the same kind of thing.
test("a dollar sign the transcriber added is not a word the clone said", () => {
  const script = "They said he'd lost 5.1 million. That number was wrong.";
  assert.deepEqual(kinds(spoken(script), "They said he'd lost $5 .1 million. That number was wrong."), []);
  assert.deepEqual(kinds(spoken(script), "They said he lost $5 .1 million. That number was wrong."), []);
  assert.deepEqual(kinds(spoken(script), "They said he'd lost $5.1 million. That number was wrong."), []);
  assert.deepEqual(kinds(spoken(script), "They said he'd lost $51 million. That number was wrong."), ["MISHEARD"]);
  assert.deepEqual(kinds(spoken(script), "They said he'd won $5 .1 million. That number was wrong."), ["MISHEARD"]);
});
// 2026-12-16: Murdaugh held on "1,772-acre" (heard "1 007 72") and ".286" (heard "28.6"): both went
// to the clone as digits. Both are voiced in words now, and a leading-point number is judged by value.
test("a grouped number and a leading-point number are voiced in words", () => {
  assert.equal(spoken("They shared a massive 1,772-acre estate."), "They shared a massive one thousand seven hundred seventy-two-acre estate.");
  assert.equal(spoken("There were 1,600 names on it."), "There were one thousand six hundred names on it.");
  assert.equal(spoken("Paul had a blood alcohol content of .286. That is more"), "Paul had a blood alcohol content of point two eight six. That is more");
  for (const s of ["He paid $4,000 for it.", "a .22-caliber rifle for $1.82", "a .300 Blackout rifle", "a .45 ACP round", "a .38 Special revolver", "ran 1,234.5 miles", "the 1,772nd day"])
    assert.equal(spoken(s), s, s);
});
test("a leading-point number is heard as itself, not as a different value", () => {
  const script = spoken("The case file shows Paul had a blood alcohol content of .286. That is more than three times the limit.");
  for (const h of [".286.", "0.286.", "point two eight six.", "point 286."])
    assert.deepEqual(kinds(script, `The case file shows Paul had a blood alcohol content of ${h} That is more than three times the limit.`), [], h);
  assert.deepEqual(kinds(script, "The case file shows Paul had a blood alcohol content of 28.6. That is more than three times the limit."), ["MISHEARD"]);
});
test("a grouped number said in words is heard as itself, a dropped group is not", () => {
  const script = spoken("They shared a massive 1,772-acre estate in a small community called Islandton.");
  for (const h of ["1,772-acre", "1772 acre", "one thousand seven hundred seventy-two acre", "seventeen hundred seventy-two acre"])
    assert.deepEqual(kinds(script, `They shared a massive ${h} estate in a small community called Islandton.`), [], h);
  for (const h of ["1,007 72 acre", "772 acre"])
    assert.deepEqual(kinds(script, `They shared a massive ${h} estate in a small community called Islandton.`), ["MISHEARD"], h);
});
