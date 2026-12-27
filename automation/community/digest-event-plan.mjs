// Advisory, forward-only digest planner. No DB reads, writes, mail, or cron hooks.
// Callers must provide already-windowed approved rows and trusted reviewed identities
// tied to exact row versions. Never infer a historical receipt from last_digest_at.
import { canonicalSlug } from "../case-canon.mjs";

const text = (value) => typeof value === "string" && value.trim() !== "";
function isoDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
function sourceUrl(value) {
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}

// A reviewed identity is separate from an article's stored/report date. A changed
// headline, link, case, or summary invalidates the exact review binding. No fuzzy
// matching of court outcomes, dates or speakers; independent evidence is required.
function eventKey(row, review) {
  if (!review || review.reviewed !== true || !text(row.id) || !sourceUrl(row.url) || review.rowId !== row.id ||
      review.caseSlug !== row.case_slug || review.url !== row.url ||
      review.title !== row.title || review.summary !== row.summary ||
      review.storedDate !== row.happened_on || !text(review.eventId) ||
      !isoDay(review.eventDate) || !text(review.kind) || !text(review.actor) ||
      !text(review.outcome) || !sourceUrl(review.evidenceUrl)) return null;
  return JSON.stringify([
    canonicalSlug(row.case_slug), review.eventId, review.eventDate,
    review.kind, review.actor, review.outcome,
  ]);
}

function acceptedKeys(memberId, receipts) {
  const keys = new Set();
  for (const receipt of receipts) {
    // Provider acceptance is not proof of an inbox delivery. Uncertain, dry-run,
    // rejected or other-member receipts must never suppress a candidate.
    if (receipt.memberId !== memberId || receipt.state !== "provider_accepted" ||
        receipt.dry !== false || !text(receipt.providerId) ||
        !Array.isArray(receipt.eventKeys)) continue;
    for (const key of receipt.eventKeys) if (text(key)) keys.add(key);
  }
  return keys;
}

/** Returns reviewable groups, not actual email text or send instructions.
 * Unknown/unbound identities stay separate in unresolved, never suppressed.
 * Already accepted groups preserve their new corroborating links for the case page.
 * Receipt snapshots must come from the exact accepted message, not its approval cutoff.
 */
export function planReviewedDigestEvents({ member, follows, eligibleRows, reviewedById, receipts = [] }) {
  const result = { newEvents: [], alreadyAccepted: [], unresolved: [], eligible: false };
  if (!member || !text(member.id) || !member.confirmed_at || member.unsubscribed_at !== null) return result;
  result.eligible = true;
  const watched = new Set(follows.map(canonicalSlug));
  const accepted = acceptedKeys(member.id, receipts);
  const groups = new Map();
  for (const row of eligibleRows) {
    if (row.status !== "approved" || !watched.has(canonicalSlug(row.case_slug))) continue;
    const review = reviewedById.get(row.id);
    const key = eventKey(row, review);
    if (!key) { result.unresolved.push(row); continue; }
    if (!groups.has(key)) groups.set(key, {
      key, caseSlug: canonicalSlug(row.case_slug), eventDate: review.eventDate,
      kind: review.kind, actor: review.actor, outcome: review.outcome,
      reports: [], links: [],
    });
    const group = groups.get(key);
    group.reports.push(row);
    for (const link of [{url: row.url, source: row.source}, {url: review.evidenceUrl, source: "Reviewed source evidence"}]) {
      if (sourceUrl(link.url) && !group.links.some((existing) => existing.url === link.url)) group.links.push(link);
    }
  }
  const sorted = [...groups.values()].sort((a, b) => b.eventDate.localeCompare(a.eventDate) || a.key.localeCompare(b.key));
  for (const group of sorted) {
    (accepted.has(group.key) ? result.alreadyAccepted : result.newEvents).push(group);
  }
  return result;
}
