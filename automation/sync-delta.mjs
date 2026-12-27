// A read-only classifier for staged sync output. It does not change the working tree, commit,
// push, or declare a poll healthy. The workflow must independently record each collector result
// and its successful/failed check timestamps before using this gate to avoid a deployment.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const stampFields = {
  "automation/cases-live.json": [["fetched"]],
  "automation/fbi.json": [["meta", "updated"]],
  "automation/search-index.json": [["built"]],
  "automation/status.json": [["generated"], ["freshness","episodesJson"], ["freshness","blogJson"], ["freshness","fbiJson"], ["freshness","css"]],
};
const feeds = new Set(["feed.xml","blog-feed.xml"]);
const iso = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function withoutRunStamps(path, content) {
  if (feeds.has(path)) {
    const channel = content.indexOf("<channel>"), firstItem = content.search(/<item(?:\s|>)/);
    const channelEnd = content.indexOf("</channel>");
    const m = [...content.matchAll(/<lastBuildDate>([^<]+)<\/lastBuildDate>/g)];
    if (channel < 0 || channelEnd < channel || m.length !== 1 || m[0].index <= channel || m[0].index >= (firstItem < 0 ? channelEnd : firstItem) || !Number.isFinite(Date.parse(m[0][1])) || new Date(m[0][1]).toUTCString() !== m[0][1]) throw Error("invalid RSS channel timestamp");
    return content.slice(0,m[0].index)+"<lastBuildDate/>"+content.slice(m[0].index+m[0][0].length);
  }
  if (!Object.hasOwn(stampFields,path)) throw Error("unknown output path");
  const j=JSON.parse(content);
  for (const spec of stampFields[path]) {
    const parent=spec.slice(0,-1).reduce((x,key)=>x?.[key],j), key=spec.at(-1);
    if (!parent || !Object.hasOwn(parent,key) || !iso(parent[key])) throw Error("missing or invalid generated timestamp");
    delete parent[key];
  }
  return JSON.stringify(j);
}

// Entries are exact before/after bytes for staged changes. Unknown additions/deletions/renames,
// malformed output, unknown fields or collector health are never grounds to discard a diff.
export function classifySyncDelta(entries, { pollHealthy=false }={}) {
  if (!pollHealthy) return {decision:"review",why:"collector health is not independently verified"};
  if (!entries.length) return {decision:"unchanged",why:"no staged changes"};
  for (const row of entries) {
    if (row.status !== "M" || typeof row.before !== "string" || typeof row.after !== "string") return {decision:"keep",why:`non-modification or unreadable output: ${row.path}`};
    try {
      if (withoutRunStamps(row.path,row.before) !== withoutRunStamps(row.path,row.after)) return {decision:"keep",why:`substantive output changed: ${row.path}`};
    } catch (e) { return {decision:"keep",why:`${row.path}: ${e.message}`}; }
  }
  return {decision:"timestamps-only",why:"only narrowly named generated timestamps changed"};
}

export function classifyStaged({ cwd=process.cwd(), pollHealthy=false }={}) {
  const git=(...args)=>{const r=spawnSync("git",args,{cwd,maxBuffer:32*1024*1024});if(r.status!==0)throw Error(r.stderr?.toString()||"git read failed");return new TextDecoder("utf-8",{fatal:true}).decode(r.stdout);};
  try {
    // NUL-delimited and no renames: additions/deletions stay conservative.
    const parts=git("diff","--cached","--raw","--no-renames","-z").split("\0").filter(Boolean);
    if (parts.length%2) return {decision:"review",why:"unreadable staged change list"};
    const entries=[];
    for(let i=0;i<parts.length;i+=2) {
      const [raw,path]=[parts[i],parts[i+1]];
      const meta=/^:(\d+) (\d+) [0-9a-f]+ [0-9a-f]+ (\S+)$/.exec(raw);
      if(!meta || meta[3]!=="M" || meta[1]!==meta[2] || !/^100(?:644|755)$/.test(meta[1])) return {decision:"keep",why:`staged non-regular modification or mode change: ${path}`};
      const status=meta[3];
      entries.push({status,path,before:git("show",`HEAD:${path}`),after:git("show",`:${path}`)});
    }
    return classifySyncDelta(entries,{pollHealthy});
  } catch(e) {return {decision:"review",why:`could not read staged outputs: ${e.message}`};}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const result=classifyStaged({pollHealthy:process.argv.includes("--poll-healthy")});
  console.log(JSON.stringify(result));
  // Output is advisory only. Never exit with a code that triggers a write or skip by itself.
}
