import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,rm,writeFile,mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { classifySyncDelta,classifyStaged } from "./sync-delta.mjs";
const a="2026-12-27T06:06:01.000Z",b="2026-12-27T13:36:01.000Z";
const feed=d=>`<rss><channel><lastBuildDate>${new Date(d).toUTCString()}</lastBuildDate><item><title>Same fact</title></item></channel></rss>`;
const status=d=>({generated:d,improvementsShipped:9,freshness:{episodesJson:d,blogJson:d,fbiJson:d,css:d,merchJson:a}});
const rows=[
  ["automation/cases-live.json",JSON.stringify({fetched:a,updates:[{id:1,source:"A"}]}),JSON.stringify({fetched:b,updates:[{id:1,source:"A"}]})],
  ["automation/fbi.json",JSON.stringify({meta:{updated:a},items:[1]}),JSON.stringify({meta:{updated:b},items:[1]})],
  ["automation/search-index.json",JSON.stringify({built:a,docs:[{title:"one"}]}),JSON.stringify({built:b,docs:[{title:"one"}]})],
  ["automation/status.json",JSON.stringify(status(a)),JSON.stringify(status(b))],
  ["feed.xml",feed(a),feed(b)],
  ["blog-feed.xml",feed(a),feed(b)],
].map(([path,before,after])=>({path,before,after,status:"M"}));
const decide=(entries,healthy=true)=>classifySyncDelta(entries,{pollHealthy:healthy}).decision;
test("six exact run stamps are a timestamp-only candidate",()=>assert.equal(decide(rows),"timestamps-only"));
test("poll failure or unknown health must not imply a fresh unchanged poll",()=>assert.equal(decide(rows,false),"review"));
test("same count changed content remains substantive",()=>assert.equal(decide(rows.map(r=>r.path.endsWith("search-index.json")?{...r,after:r.after.replace('"one"','"two"')}:r)),"keep"));
test("new corroborating source link is a content change",()=>assert.equal(decide(rows.map(r=>r.path.endsWith("cases-live.json")?{...r,after:r.after.replace('"source":"A"','"source":"A","support":["B"]')}:r)),"keep"));
test("RSS item correction and its dates are never discarded",()=>assert.equal(decide(rows.map(r=>r.path==="feed.xml"?{...r,after:r.after.replace("Same fact","Corrected fact")}:r)),"keep"));
test("dashboard counter-only changes are not timestamps",()=>assert.equal(decide(rows.map(r=>r.path.endsWith("status.json")?{...r,after:r.after.replace('"improvementsShipped":9','"improvementsShipped":10')}:r)),"keep"));
test("unknown path, new file and deleted record are never skipped",()=>{
 for(const row of [{path:"unexpected.json",status:"M",before:"{}",after:"{}"},{path:"automation/cases-live.json",status:"A",before:null,after:"{}"},{path:"feed.xml",status:"D",before:"",after:null}])assert.equal(decide([...rows,row]),"keep");
});
test("missing or malformed timestamps and RSS duplicate tags are conservative",()=>{
 assert.equal(decide([{...rows[0],after:'{"updates":[]}'}]),"keep");
 assert.equal(decide([{...rows[0],after:'{"fetched":"bad","updates":[]}'}]),"keep");
 assert.equal(decide([{...rows[4],after:rows[4].after.replace("</item>","<lastBuildDate>Sun, 27 Dec 2026 13:36:01 GMT</lastBuildDate></item>")}]),"keep");
});
test("an empty staged diff is unchanged only with independent poll health",()=>{assert.equal(decide([]),"unchanged");assert.equal(decide([],false),"review")});
test("actual staged git diff: check timestamp-only and new untracked file after staging",async(t)=>{
 const cwd=await mkdtemp(join(tmpdir(),"cts-sync-"));t.after(()=>rm(cwd,{recursive:true,force:true}));
 const git=(...args)=>{const r=spawnSync("git",args,{cwd,encoding:"utf8"});assert.equal(r.status,0,r.stderr);return r.stdout};
 git("init","-q");git("config","user.name","Synthetic fixture");git("config","user.email","fixture@example.invalid");
 await mkdir(join(cwd,"automation"),{recursive:true});await writeFile(join(cwd,rows[0].path),rows[0].before);git("add","-A");git("commit","-qm","fixture");
 await writeFile(join(cwd,rows[0].path),rows[0].after);git("add","-A");
 assert.equal(classifyStaged({cwd,pollHealthy:true}).decision,"timestamps-only");
 git("update-index","--chmod=+x",rows[0].path);
 assert.equal(classifyStaged({cwd,pollHealthy:true}).decision,"keep");
 git("update-index","--chmod=-x",rows[0].path);
 await writeFile(join(cwd,"new.json"),"{}");git("add","-A");
 assert.equal(classifyStaged({cwd,pollHealthy:true}).decision,"keep");
});
