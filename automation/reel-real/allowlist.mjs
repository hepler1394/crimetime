// Which sources a real-material reel may use. Everything on screen in the weekly reel is the
// record itself: footage, audio and documents released by police, prosecutors, the FBI, courts
// or another arm of government, and public aerial imagery. A news network's broadcast is never
// used, and neither is anything whose release page says it may not be republished.
//
// The rule is a host allowlist, not a denylist: a source is refused unless its host is
// government or a court. Files on a general file host (Google Drive, Box, SharePoint) count
// only when an allowlisted page links to them, as the Allen Superior Court's unsealed Delphi
// records do; `via` carries that page.

// Hosts that are government by their name.
const GOV_SUFFIX = [
  /\.gov$/, /\.mil$/, /\.fed\.us$/,
  // US states, counties and cities on .us: ci.moscow.id.us, co.latah.id.us, courts.state.ny.us
  /(^|\.)(ci|co|city|county|state|courts?|cityof[a-z-]+|townof[a-z-]+)\.[a-z-]+\.[a-z]{2}\.us$/,
  /(^|\.)state\.[a-z]{2}\.us$/,
  // Other countries' government domains.
  /\.gov\.[a-z]{2}$/, /\.gc\.ca$/, /\.police\.uk$/, /\.judiciary\.uk$/, /\.parliament\.uk$/, /\.gouv\.[a-z]{2}$/, /\.govt\.nz$/,
];

// Official sites without a government suffix, named one by one: a court, a prosecutor or an
// agency that publishes its own record on its own domain. Add to this list by hand, with the
// office named, after reading the site.
export const OFFICIAL_HOSTS = {
  "allensuperiorcourt.us": "Allen Superior Court (Indiana), unsealed Delphi records",
  "uscourts.gov": "United States Courts",
  "supremecourt.gov": "Supreme Court of the United States",
  "nycourts.gov": "New York State Unified Court System",
  "courts.ca.gov": "Judicial Branch of California",
  "echr.coe.int": "European Court of Human Rights", // HUDOC, the Court's own judgments and press releases
  "sccourts.org": "South Carolina Judicial Branch", // the state court system's own site: Supreme Court opinions and orders
  "latahcountyid.gov": "Latah County, Idaho",
  "fbi.gov": "Federal Bureau of Investigation",
  "justice.gov": "U.S. Department of Justice",
  "vault.fbi.gov": "FBI Records: The Vault",
  "archives.gov": "U.S. National Archives",
  "catalog.archives.gov": "U.S. National Archives catalog",
  // Prosecutors and counties that publish on .org or .com rather than .gov.
  "nassauda.org": "Nassau County District Attorney (New York)",
  "suffolkcountyda.org": "Suffolk County District Attorney (New York)",
  "manhattanda.org": "Manhattan District Attorney",
  "queensda.org": "Queens County District Attorney",
  "brooklynda.org": "Kings County District Attorney",
  "sacda.org": "Sacramento County District Attorney",
  "sdcda.org": "San Diego County District Attorney",
  "weldgov.com": "Weld County, Colorado",
  "miamisao.com": "Miami-Dade State Attorney's Office",
  // Checked 2026-12-11: each is linked from its government's own .gov page.
  "weldda.com": "Weld County District Attorney (Colorado)", // weld.gov's District Attorney page redirects here
  "stanislaus-da.org": "Stanislaus County District Attorney (California)", // linked from stancounty.com
  "sedgwickcounty.org": "Sedgwick County, Kansas", // hosted the 18th Judicial District DA's Rader pages
  "firstda.co": "Colorado First Judicial District Attorney", // linked from jeffco.us
  "lapdonline.org": "Los Angeles Police Department", // linked from lacity.gov's directory
  "hawaiipolice.com": "Hawaii Police Department (media archive)", // links its successor, hawaiipolice.gov
  // Checked 2026-12-15: the State of Indiana's orthoimagery services, linked from
  // in.gov/gis/geoinsights/posts/indianas-imagery-services; the service itself says "Access to Indiana
  // Geographic Information Office Orthoimagery is governed by Creative Commons 0 (CC0)". Leaf-off,
  // 3 to 6 inch: the Monon High Bridge deck and the trail show, where NAIP's leaf-on 0.6 m does not.
  "di-ingov.img.arcgis.com": "Indiana Geographic Information Office orthoimagery (CC0)",
};

// File hosts an official page may link its releases to. Never accepted on their own.
const FILE_HOSTS = [/^drive\.google\.com$/, /^drive\.usercontent\.google\.com$/, /^docs\.google\.com$/, /(^|\.)box\.com$/, /(^|\.)sharepoint\.com$/, /(^|\.)civicplus\.com$/, /(^|\.)justfoia\.com$/, /(^|\.)nextrequest\.com$/, /(^|\.)govqa\.us$/];

// Named so the reason is plain when one of these turns up in the research. All of them are
// refused anyway, because none is on the allowlist.
const NEWS = /(^|\.)(cnn|foxnews|nbcnews|abcnews\.go|abcnews|cbsnews|nytimes|washingtonpost|usatoday|courttv|lawandcrime|people|dailymail|nypost|newsweek|apnews|reuters|bbc|theguardian|insider|businessinsider|independent|thesun|today|nbc[a-z0-9]*|abc[a-z0-9]*|cbs[a-z0-9]*|fox[a-z0-9]*|ktla|kiro7|khq|kxly|krem|idahostatesman|spokesman|wthr|wishtv|indystar|jconline|wlfi)\.(com|org|co\.uk|net)$/;
const SOCIAL = /(^|\.)(youtube|youtu|facebook|fb|instagram|tiktok|twitter|x|reddit|vimeo|rumble|dailymotion|threads)\.(com|be|net)$/;
const ENCYCLOPEDIA = /(^|\.)(wikipedia|wikimedia|wikidata|britannica|fandom|biography|murderpedia)\.(org|com)$/;

const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };

// { ok, host, office, reason }
export function officialSource(url, via = null) {
  const host = hostOf(url);
  if (!host) return { ok: false, host, reason: "not a URL" };
  if (!/^https?:$/.test(new URL(url).protocol)) return { ok: false, host, reason: "not http(s)" };
  const named = OFFICIAL_HOSTS[host] || Object.entries(OFFICIAL_HOSTS).find(([h]) => host.endsWith("." + h))?.[1];
  if (named) return { ok: true, host, office: named };
  if (GOV_SUFFIX.some((re) => re.test(host))) return { ok: true, host, office: host };
  if (FILE_HOSTS.some((re) => re.test(host))) {
    if (via) { const v = officialSource(via); if (v.ok) return { ok: true, host, office: `${v.office} (file linked from ${v.host})`, via }; }
    return { ok: false, host, reason: "a file host, and no official page links to this file" };
  }
  if (NEWS.test(host)) return { ok: false, host, reason: "a news organisation; its broadcast is its own, not the public record" };
  if (SOCIAL.test(host)) return { ok: false, host, reason: "a video or social platform; only files on the agency's own site are used" };
  if (ENCYCLOPEDIA.test(host)) return { ok: false, host, reason: "a secondary source, not the record" };
  return { ok: false, host, reason: "not a government, police, prosecutor or court site" };
}

// A release page that limits reuse. The Indiana State Police's YouTube channel says its videos
// "are not intended for republication or broadcast without the express consent" of ISP, while
// the in.gov download page for the same Delphi video asked the public to download it; so the
// check is made on the page each file came from.
const RESTRICTIONS = [
  /not (intended|to be used|authori[sz]ed|permitted) for (re-?)?(publication|broadcast|distribution|use)/i,
  /may not be (re-?)?(produced|published|broadcast|distributed|posted|used|copied)/i,
  /(re-?)?(publication|broadcast|distribution|reproduction)[^.]{0,40}(is|are) (strictly )?prohibited/i,
  /without (the )?(express|prior|written)[^.]{0,30}(consent|permission)/i,
  /all rights reserved/i,
  /for (law enforcement|official|internal) use only/i,
  /(no|not for) (commercial|media) (use|reproduction)/i,
];

// Court boilerplate that is not about reuse, taken out before the check: a California Supreme
// Court opinion's "Counsel who argued in Supreme Court (not intended for publication with
// opinion)", a brief's "Affidavits or declarations may not be used in evidence" (People v.
// Peterson filings, 2026-12-11).
const COURT_BOILERPLATE = /not intended for publication with (the )?opinion|may not be used (in|as) evidence|may not be used against/gi;

// The sentence that restricts, or null.
export function republicationRestriction(text) {
  const plain = String(text || "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ")
    .replace(COURT_BOILERPLATE, " ");
  for (const re of RESTRICTIONS) {
    const m = re.exec(plain);
    if (!m) continue;
    const a = Math.max(0, plain.lastIndexOf(".", m.index) + 1), b = plain.indexOf(".", m.index + m[0].length);
    const sentence = plain.slice(a, b < 0 ? undefined : b + 1).trim();
    // "All rights reserved" in a site footer ("Copyright 2026 State of Indiana. All rights reserved.")
    // does not limit a public record released on that page; it counts only said of the material.
    if (/all rights reserved/i.test(m[0])) {
      const ctx = plain.slice(Math.max(0, m.index - 160), m.index + 200);
      if (/(copyright|©)/i.test(ctx) && /(state|city|county|commonwealth|government|department|office|police|sheriff|court|\.gov)/i.test(ctx)) continue;
      if (!/(video|footage|audio|recording|image|photo)/i.test(ctx)) continue;
    }
    return sentence.slice(0, 300);
  }
  return null;
}

// Media and documents by file type.
export const kindOf = (url, contentType = "") => {
  const p = (() => { try { return new URL(url).pathname.toLowerCase(); } catch { return String(url).toLowerCase(); } })();
  const ct = String(contentType).toLowerCase();
  if (/\.pdf$/.test(p) || ct.includes("application/pdf")) return "document";
  if (/\.(mp4|mov|m4v|webm|avi|wmv)$/.test(p) || ct.startsWith("video/")) return "video";
  if (/\.(wav|mp3|m4a|aac|ogg|wma)$/.test(p) || ct.startsWith("audio/")) return "audio";
  return null;
};

// A readable name for the office a host belongs to, for the on-screen credit.
const HOST_NAMES = [
  [/(^|\.)isc\.idaho\.gov$/, "Idaho Supreme Court"], [/(^|\.)isp\.idaho\.gov$/, "Idaho State Police"],
  [/(^|\.)in\.gov$/, "State of Indiana"], [/(^|\.)fbi\.gov$/, "FBI"], [/(^|\.)justice\.gov$/, "U.S. Department of Justice"],
  [/(^|\.)uscourts\.gov$/, "U.S. Courts"], [/(^|\.)archives\.gov$/, "National Archives"],
];
export function officeName(url, fallback = "") {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return fallback; }
  for (const [re, name] of HOST_NAMES) if (re.test(host)) return name;
  if (OFFICIAL_HOSTS[host]) return OFFICIAL_HOSTS[host].split(",")[0];
  const us = /^(ci|city|co|county)\.([a-z-]+)\.([a-z]{2})\.us$/.exec(host);
  if (us) { const nm = us[2].replace(/-/g, " ").replace(/(^| )[a-z]/g, (c) => c.toUpperCase()); return /^c(o|ounty)$/.test(us[1]) ? `${nm} County, ${us[3].toUpperCase()}` : `City of ${nm}, ${us[3].toUpperCase()}`; }
  const cty = /^([a-z]+)county\.([a-z]{2})\.gov$/.exec(host);
  if (cty) return `${cty[1][0].toUpperCase()}${cty[1].slice(1)} County, ${cty[2].toUpperCase()}`;
  const gov = /^([a-z0-9-]+)\.([a-z]{2})\.gov$/.exec(host);
  if (gov) return `${gov[1].toUpperCase()}, ${gov[2].toUpperCase()}`;
  return fallback || host;
}
