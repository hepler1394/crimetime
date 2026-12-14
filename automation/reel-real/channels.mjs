// The video channels a footage hunt may search. A channel is accepted only after a page on an
// official site (reel-real/allowlist.mjs, OFFICIAL_HOSTS or a government suffix) was read and
// found to link it. Recorded by hand, like OFFICIAL_HOSTS, with the office named, the page that
// links it and the date it was read. Nothing else is ever hunted: footage-hunt.mjs asks
// officialChannel() before it lists an upload.
//
// Key: the channel's URL as the agency's page links it, https://www.youtube.com/channel/UC... or
// https://www.youtube.com/@handle. A handle is case-insensitive, a channel id is not.
// office: the public name of the office, the only thing a credit or caption prints. No parentheses.
// note (optional): which department the channel serves or how the channel was found, in parentheses. Never printed.
// match (optional): lower-case phrases that name the agency in a research file, when the office
// name alone would not be how the research writes it.
// 2026-12-14, first pass over the 23 published episodes (Task 8). Each channel's own description
// and its five most recent uploads were read for a reuse restriction; none of these has one. The
// per-upload check still runs when an upload is added (footage.mjs --add refuses a description
// that limits reuse). Notes for the hunt:
//  - South Carolina Attorney General: posts full interviews that ran on news networks; the hunt
//    drops any upload whose title names a network.
//  - Sacramento DA: yt-dlp's channel listing was met with YouTube's "sign in to confirm you are
//    not a bot" on 2026-12-14. Not worked around; the hunt reports the failed listing and moves on.
//  - Frederick and Nassau: the agency's /youtube page is its own redirect to the channel.
export const OFFICIAL_CHANNELS = {
  "https://www.youtube.com/@theidahostatepolice": { office: "Idaho State Police", linkedFrom: "https://isp.idaho.gov/", checked: "2026-12-14", match: ["idaho state police"] },
  "https://www.youtube.com/user/INAttorneyGeneral": { office: "Office of the Indiana Attorney General", linkedFrom: "https://www.in.gov/attorneygeneral/", checked: "2026-12-14", match: ["indiana attorney general"] },
  "https://www.youtube.com/user/bouldercoloradogov": { office: "City of Boulder, Colorado", note: "(Boulder Police Department)", linkedFrom: "https://bouldercolorado.gov/government/departments/police", checked: "2026-12-14", match: ["boulder police department"] },
  "https://www.youtube.com/user/BoulderCounty": { office: "Boulder County, Colorado", note: "(government channel, linked from the District Attorney's page)", linkedFrom: "https://bouldercounty.gov/district-attorney/", checked: "2026-12-14", match: ["boulder county district attorney","boulder district attorney"] },
  "https://www.youtube.com/channel/UCL-vb0KegWSClGV82jziLUQ": { office: "Weld County District Attorney", note: "(Colorado)", linkedFrom: "https://www.weldda.com/Home", checked: "2026-12-14", match: ["weld county district attorney","weld county sheriff"] },
  "https://www.youtube.com/channel/UCMtFH0wMHojFBh7rWQ_WoDA": { office: "Town of Frederick, Colorado", note: "(Frederick Police Department)", linkedFrom: "https://www.frederickco.gov/", checked: "2026-12-14", match: ["frederick police department"] },
  "https://www.youtube.com/channel/UCHB8cait_FfEot5KlJpWG3A": { office: "New Hampshire State Police", linkedFrom: "https://www.nhsp.dos.nh.gov/", checked: "2026-12-14", match: ["new hampshire state police"] },
  "https://www.youtube.com/user/MiamiSAO": { office: "Miami-Dade State Attorney's Office", linkedFrom: "https://miamisao.com/", checked: "2026-12-14", match: ["miami-dade state attorney","miami-dade county state attorney"] },
  "https://www.youtube.com/user/CityofMiamiGov": { office: "City of Miami", note: "(Miami Police Department)", linkedFrom: "https://www.miami.gov/Home", checked: "2026-12-14", match: ["miami police department"] },
  "https://www.youtube.com/channel/UCi0AEGcHEB460WW_VC1g6NA": { office: "Sacramento County District Attorney", linkedFrom: "https://sacda.org/", checked: "2026-12-14", match: ["sacramento county district attorney"] },
  "https://www.youtube.com/@LADAOffice": { office: "Los Angeles County District Attorney", linkedFrom: "https://da.lacounty.gov/", checked: "2026-12-14", match: ["los angeles county district attorney"] },
  "https://www.youtube.com/channel/UCBMm4Cu_TtVmYlsje2X_Ecw": { office: "South Carolina Attorney General", linkedFrom: "https://www.scag.gov/", checked: "2026-12-14", match: ["south carolina attorney general"] },
  "https://www.youtube.com/@MoabCityGovernment": { office: "Moab City, Utah", note: "(Moab City Police Department)", linkedFrom: "https://www.moabcity.gov/", checked: "2026-12-14", match: ["moab city police department"] },
  "https://www.youtube.com/user/SedgwickCountyKS": { office: "Sedgwick County, Kansas", note: "(Sedgwick County Sheriff's Office)", linkedFrom: "https://www.sedgwickcounty.org/", checked: "2026-12-14", match: ["sedgwick county sheriff"] },
  "https://www.youtube.com/TheJusticeDepartment": { office: "U.S. Department of Justice", linkedFrom: "https://www.justice.gov/social-media", checked: "2026-12-14", match: ["u.s. department of justice","justice department"] },
  "https://www.youtube.com/user/NassauCountyDA": { office: "Nassau County District Attorney", note: "(New York)", linkedFrom: "https://www.nassauda.org/youtube", checked: "2026-12-14", match: ["nassau county district attorney"] },
  "https://www.youtube.com/channel/UCo_Cs5Hn4r5rdArhSPz6XIQ": { office: "Maryland Office of the Attorney General", linkedFrom: "https://oag.maryland.gov/Pages/oag.aspx", checked: "2026-12-14", match: ["maryland attorney general"] },
  "https://www.youtube.com/channel/UCBpS2BUTSg2f2xwKwV5lTfg": { office: "Hawaii Police Department", note: "(Hawaii Island)", linkedFrom: "https://www.hawaiipolice.gov/", checked: "2026-12-14", match: ["hawaii police department"] },
};

// Channels read and refused, so the next pass does not read them again. The sentence is the
// one republicationRestriction() found, on the page named.
export const REFUSED_CHANNELS = [
  {
    channel: "https://www.youtube.com/channel/UCu5Bg1KjBd7H1GxgkuV3YJA",
    office: "Indiana State Police",
    linkedFrom: "https://www.in.gov/isp/",
    page: "https://www.youtube.com/watch?v=0katc1l2XaY",
    sentence: "The videos are not intended for republication or broadcast without the express consent of the Indiana State Police.",
    checked: "2026-12-14",
    note: "On every upload's description, not just one video. The Delphi video the reel uses comes from the in.gov download page that asked the public to download it (reel-real/allowlist.mjs).",
  },
];

// Official sites that could not be read on the date, and why. A site that refuses an automated
// read (403, 429, a challenge page) is not worked around; it stays here until someone reads it
// by hand or its robots rules change.
export const NOT_REACHED = [
  { site: "https://cbi.colorado.gov/", why: "403 to an ordinary fetch (Colorado Bureau of Investigation)", checked: "2026-12-14" },
  { site: "https://www.suffolkcountyda.org/", why: "403 to an ordinary fetch (Suffolk County District Attorney)", checked: "2026-12-14" },
  { site: "https://www.suffolkcountyny.gov/", why: "403 to an ordinary fetch (Suffolk County Police Department's county site)", checked: "2026-12-14" },
  { site: "https://www.wichita.gov/", why: "403 to an ordinary fetch (Wichita Police Department)", checked: "2026-12-14" },
  { site: "https://www.fbi.gov/", why: "403 to an ordinary fetch, on the home page, /news/videos and vault.fbi.gov", checked: "2026-12-14" },
  { site: "https://allensuperiorcourt.us/", why: "403 to an ordinary fetch, after its redirect to allencounty.in.gov (Allen Superior Court)", checked: "2026-12-14" },
  { site: "https://www.mdcourts.gov/", why: "403 to an ordinary fetch (Maryland Judiciary)", checked: "2026-12-14" },
  { site: "https://www.sfpd.gov/", why: "the fetch failed with no response (San Francisco Police Department)", checked: "2026-12-14" },
];

// Official pages read that link no channel of the agency's own, or link one that cannot be
// attributed. Read again only when the site changes.
export const NOT_LINKED = [
  { page: "https://www.ci.moscow.id.us/", why: "no video channel linked (Moscow Police Department)" },
  { page: "https://latahcountyid.gov/sheriff/", why: "no video channel linked (Latah County Sheriff and prosecutor)" },
  { page: "https://www.ag.idaho.gov/newsroom/", why: "no video channel linked (Idaho Attorney General)" },
  { page: "https://isc.idaho.gov/", why: "no video channel linked (Idaho Supreme Court)" },
  { page: "https://www.in.gov/courts/", why: "no video channel linked (Indiana courts)" },
  { page: "https://www.doj.nh.gov/resources/multimedia", why: "no video channel linked (New Hampshire Department of Justice)" },
  { page: "https://www.kbi.ks.gov/information-center/news/", why: "no video channel linked (Kansas Bureau of Investigation)" },
  { page: "https://www.cityofvallejo.net/", why: "no video channel linked (Vallejo Police Department's city site)" },
  { page: "https://www.modestogov.com/", why: "no video channel linked (Modesto Police Department's city site)" },
  { page: "https://www.beverlyhills.org/", why: "no video channel linked (Beverly Hills Police Department's city site)" },
  { page: "https://www.stancounty.com/social.shtm", why: "links nine channels without saying whose they are; none attributed to the District Attorney" },
  { page: "https://www.lapdonline.org/critical-incident-videos/", why: "links a playlist of critical incident videos, not a channel, and none about a published case" },
  { page: "https://www.sacsheriff.com/", why: "links the Sacramento County Sheriff's channels, but sacsheriff.com is not an official host in allowlist.mjs" },
];

const clean = (url) => {
  let u;
  try { u = new URL(String(url).trim()); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return "";
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  // /channel/UC.. and /@handle name the channel; /videos, /streams or /featured after it do not.
  const head = parts[0] || "";
  const keep = /^@/.test(head) ? [head.toLowerCase()] : /^(channel|c|user)$/i.test(head) && parts[1] ? [head.toLowerCase(), /^channel$/i.test(head) ? parts[1] : parts[1].toLowerCase()] : parts;
  return `https://${host}/${keep.join("/")}`;
};

const NORMALISED = (table) => new Map(Object.entries(table).map(([url, e]) => [clean(url), e]));

// { ok, office } for a channel somebody recorded, { ok: false, reason } for any other.
export function officialChannel(url, table = OFFICIAL_CHANNELS) {
  const key = clean(url);
  if (!key) return { ok: false, reason: "not a channel URL" };
  const hit = NORMALISED(table).get(key);
  if (!hit) return { ok: false, reason: "not recorded in OFFICIAL_CHANNELS: no official page has been read linking it" };
  return { ok: true, office: hit.office, ...(hit.note ? { note: hit.note } : {}) };
}

export const channelKey = clean;
