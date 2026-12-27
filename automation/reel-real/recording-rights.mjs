// A government host is provenance, not an asset-specific reuse decision.
// Review must be recorded on the individual media URL. This evaluates recorded evidence;
// it cannot decide legal rights or infer permission from a public download.
// Restriction wins even if evidence is present. Unknown is a review hold, not an allegation.
import { officialSource, republicationRestriction } from "./allowlist.mjs";

const text = (value) => String(value || "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
const BASES = new Set(["public-domain", "license", "permission"]);
const hold = (why) => ({ decision: "review", why });

export async function recordingRights(candidate, { seed, readPage, mediaLinks }) {
  const evidence = seed?.rightsEvidence;
  const via = candidate.via || seed?.via;
  if (!via || !officialSource(via).ok) return hold("no verified official paired release page for this recording");
  let pg;
  try { pg = await readPage(via); } catch { return hold("paired release page could not be checked"); }
  if (!pg?.ok || !pg.text || pg.binary || pg.archived) return hold("paired release page not available for a current reuse check");
  if (!officialSource(pg.url || via).ok) return hold("paired release page redirected to an unverified host");
  const restriction = republicationRestriction(pg.text);
  if (restriction) return { decision: "refuse", why: `the page restricts reuse: "${restriction}"` };
  // No implicit grant from absence of a restriction or a government download. In particular
  // separately attributed footage needs its own reviewed basis, not the host's general policy.
  if (!evidence || evidence.assetUrl !== candidate.url || evidence.pageUrl !== via ||
      !BASES.has(evidence.basis) || text(evidence.quote).length < 20) {
    return hold("asset-specific reuse basis not recorded; separately credited or unknown footage needs review");
  }
  if (/(?:video|footage|recording|audio)[^.]{0,80}(?:provided by|courtesy of|credited to)|(?:courtesy of|video credit:|footage credit:)/i.test(text(pg.text)) &&
      /not otherwise attributed|unless otherwise (?:credited|attributed)/i.test(text(evidence.quote))) {
    return hold("the general reuse policy does not resolve separately attributed footage");
  }
  if (!text(pg.text).includes(text(evidence.quote))) return hold("the recorded reuse statement is not on the paired page");
  if (!mediaLinks(pg.text, pg.url || via).some((l) => l.url === candidate.url)) {
    return hold("the paired release page does not link this exact recording");
  }
  return { decision: "clear", evidence: { assetUrl: evidence.assetUrl, pageUrl: via, basis: evidence.basis, quote: text(evidence.quote) } };
}
