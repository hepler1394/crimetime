// The clock times a document records, for the minute-by-minute format. Words are the document's own
// ([x0, y0, x1, y1, text], as words.json holds them); a time is read from the words in order, so a
// page's "4:04 a.m." comes back with the range of words to highlight.
//
// Read as times: "4:04 a.m.", "4:04 AM", "4 a.m.", "16:04", "04:04", "1604 hours". A time with seconds
// ("16:39:16") reads as its hour and minute. Not times: a score ("3:2"), a verse ("John 3:16": a bare
// one-digit hour needs a word like "at" or "by" before it).

const TIME = /(?<![\w:.])(?:(?<h>\d{1,2}):(?<m>\d{2})(?::\d{2})?(?!\d)(?:\s*(?<ap>[ap])\.?\s?m\b\.?)?|(?<mil>\d{4})\s*(?:hours|hrs)\b|(?<h2>\d{1,2})\s*(?<ap2>[ap])\.?\s?m\b\.?)/gi;
const LEADS = new Set(["at", "about", "around", "by", "until", "till", "from", "to", "before", "after", "approximately", "since", "near", "and", "between"]);

const twelve = (h, ap) => (h % 12) + (/^p/i.test(ap) ? 12 : 0);

// The times in a string: [{ at, end, text, minutes }] with character offsets.
function scan(str) {
  const out = [];
  for (const m of str.matchAll(TIME)) {
    const g = m.groups;
    let minutes = null;
    if (g.h != null) {
      const h = +g.h, mi = +g.m;
      if (mi > 59) continue;
      if (g.ap) { if (h < 1 || h > 12) continue; minutes = twelve(h, g.ap) * 60 + mi; }
      else {
        if (h > 23) continue;
        // A bare one-digit hour is a time only after a word that introduces one ("at 4:04").
        if (g.h.length === 1) { const lead = /(\w+)\W*$/.exec(str.slice(0, m.index)); if (!lead || !LEADS.has(lead[1].toLowerCase())) continue; }
        minutes = h * 60 + mi;
      }
    } else if (g.mil != null) {
      const h = +g.mil.slice(0, 2), mi = +g.mil.slice(2);
      if (h > 23 || mi > 59) continue;
      minutes = h * 60 + mi;
    } else {
      const h = +g.h2;
      if (h < 1 || h > 12) continue;
      minutes = twelve(h, g.ap2) * 60;
    }
    out.push({ at: m.index, end: m.index + m[0].length, text: m[0], minutes });
  }
  return out;
}

/** timesIn(text) -> minutes since midnight of every time the text states, in order. */
export const timesIn = (text) => scan(String(text || "")).map((t) => t.minutes);

/**
 * findTimes(words) -> { from, to, text, minutes }[]
 * `from` and `to` are indexes of the first and last word of the time on the page.
 */
export function findTimes(words) {
  const starts = [];
  let str = "";
  words.forEach((w, i) => { if (i) str += " "; starts.push(str.length); str += String(w[4]); });
  const wordAt = (pos) => { let k = 0; for (let i = 0; i < starts.length; i++) if (starts[i] <= pos) k = i; return k; };
  return scan(str).map((t) => ({ from: wordAt(t.at), to: wordAt(t.end - 1), text: t.text, minutes: t.minutes }));
}

/**
 * timeline(documents) -> { doc, beats: { page, from, to, text, minutes }[] } | null
 * The document with the most distinct times, its beats in document order (page by page) with a time
 * already given dropped; null when no document has four.
 */
export function timeline(documents) {
  let best = null;
  for (const doc of documents || []) {
    const beats = [], seen = new Set();
    const pages = Object.keys(doc.wordsByPage || {}).map(Number).sort((a, b) => a - b);
    for (const page of pages) {
      for (const t of findTimes(doc.wordsByPage[String(page)].words || [])) {
        if (seen.has(t.minutes)) continue;
        seen.add(t.minutes);
        beats.push({ page, from: t.from, to: t.to, text: t.text, minutes: t.minutes });
      }
    }
    if (!best || beats.length > best.beats.length) best = { doc, beats };
  }
  return best && best.beats.length >= 4 ? best : null;
}
