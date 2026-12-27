// No actual asset, network download, or draft. All URLs and rights statements are fixtures.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { recordingRights } from "./reel-real/recording-rights.mjs";
import { discover, linksIn } from "./reel-real/material.mjs";

const asset = "https://www.fbi.gov/fixture/recording.mp4";
const via = "https://www.fbi.gov/fixture/recording/view";
const another = "https://www.fbi.gov/fixture/restriction";
const quote = "This agency-created recording is released under Creative Commons Zero for reuse.";
const seed = { url: asset, via, rightsEvidence: { assetUrl: asset, pageUrl: via, basis: "license", quote } };
const html = (words, link = asset) => `<p>${words}</p><a href="${link}">Download recording</a>`;
const page = (words, link) => ({ ok: true, url: via, text: html(words, link) });
const decide = (pg, c=seed, s=seed) => recordingRights(c, { seed: s, readPage: async () => pg, mediaLinks: linksIn });

test("cleared fixture has exact asset link and recorded basis on paired page", async () => {
  assert.equal((await decide(page(quote))).decision, "clear");
});
test("an explicit restriction wins over recorded permission", async () => {
  assert.equal((await decide(page(quote+" This video may not be republished or broadcast."))).decision, "refuse");
});
test("source lead with separately attributed media is not clearance", async () => {
  assert.equal((await decide(page("This recording was provided by another organisation."),{url:asset,via},{url:asset,via})).decision,"review");
});
test("unattributed asset still needs a documented basis", async () => {
  assert.equal((await decide(page("Recording available to download."),{url:asset,via},{url:asset,via})).decision,"review");
});
test("an absent, binary, or archived-only paired page is a hold", async () => {
  for (const pg of [{ok:false},{ok:true,binary:true},{...page(quote),archived:true}]) assert.equal((await decide(pg)).decision,"review");
});
test("quote and actual paired media link must match, not only host", async () => {
  assert.equal((await decide(page(quote,"https://www.fbi.gov/fixture/another.mp4"))).decision,"review");
  assert.equal((await decide(page("A file is available."))).decision,"review");
});
test("missing paired page and nonofficial redirect are held", async () => {
  assert.equal((await decide(page(quote),{url:asset},{url:asset})).decision,"review");
  assert.equal((await decide({...page(quote),url:"https://example.invalid/other"})).decision,"review");
});
test("a general no-other-attribution policy is insufficient for explicitly credited material", async () => {
  const policy="Information not otherwise attributed may be copied and distributed.";
  const record={...seed,rightsEvidence:{...seed.rightsEvidence,basis:"public-domain",quote:policy}};
  assert.equal((await decide(page("Video provided by another organisation. "+policy),record,record)).decision,"review");
});
test("unreviewed URL variants cannot reuse the original evidence", async () => {
  const other={url:asset+"?new=1",via};
  assert.equal((await decide(page(quote,other.url),other,seed)).decision,"review");
});

async function fixture(t, { extra, research="", pages, cache=null }) {
  const dir=await mkdtemp(join(tmpdir(),"cts-rights-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  if (cache) {
    await mkdir(join(dir,"reel-real","src"),{recursive:true});
    await writeFile(join(dir,"reel-real","material-cache.json"), JSON.stringify(cache));
    await writeFile(join(dir,"reel-real","src","cached.mp4"),"not real footage");
  }
  const calls=[];
  t.mock.method(globalThis,"fetch",async (input)=>{
    const url=String(input);calls.push(url);
    assert.ok(Object.hasOwn(pages,url),`unexpected asset/network request: ${url}`);
    return {ok:pages[url]!=null,status:pages[url]!=null?200:404,url,headers:new Headers({"content-type":"text/html"}),text:async()=>pages[url]};
  });
  const material=await discover({draftDir:dir,research,extra,say:()=>{}});
  return {material,calls};
}
test("direct paired seed reads the page and never fetches explicitly restricted media", async (t) => {
  const {material,calls}=await fixture(t,{extra:[seed],pages:{[via]:html("This recording may not be republished.")}});
  assert.deepEqual(calls,[via]); assert.equal(material.footage.length,0); assert.ok(material.refused.length);
});
test("research URL duplicate and existing legacy cache do not bypass refusal", async (t) => {
  const {material,calls}=await fixture(t,{extra:[seed],research:asset,pages:{[via]:html("This recording may not be republished.")},cache:{[asset]:{file:"cached.mp4",sha256:"fixture",bytes:12,ct:"video/mp4"}}});
  assert.deepEqual(calls,[via]); assert.equal(material.footage.length,0); assert.ok(material.refused.length);
});
test("legacy cache without matching evidence is held even when current page is cleared",async(t)=>{
  const {material,calls}=await fixture(t,{extra:[seed],pages:{[via]:html(quote)},cache:{[asset]:{file:"cached.mp4",sha256:"fixture",bytes:12,ct:"video/mp4"}}});
  assert.deepEqual(calls,[via]); assert.equal(material.footage.length,0); assert.ok(material.notUsed.some(x=>/cached recording/.test(x.why)));
});
test("another discovered page's restriction holds a recording even if an earlier paired page was cleared",async(t)=>{
  const {material,calls}=await fixture(t,{extra:[seed,{url:another}],pages:{[via]:html(quote),[another]:html("This recording may not be republished.")}});
  assert.deepEqual(calls,[via,another]); assert.equal(material.footage.length,0); assert.ok(material.refused.length);
});

test("recording redirect is held before reading bytes or fetching an archived alternate", async(t)=>{
  const dir=await mkdtemp(join(tmpdir(),"cts-rights-redirect-")); t.after(()=>rm(dir,{recursive:true,force:true}));
  const calls=[]; let cancelled=false,bodyRead=false;
  t.mock.method(globalThis,"fetch",async input=>{
    const url=String(input);calls.push(url);
    if(url===via)return {ok:true,status:200,url,headers:new Headers({"content-type":"text/html"}),text:async()=>html(quote)};
    assert.equal(url,asset);
    return {ok:true,status:200,url:"https://www.fbi.gov/fixture/different.mp4",headers:new Headers({"content-type":"video/mp4"}),body:{cancel:async()=>{cancelled=true}},arrayBuffer:async()=>{bodyRead=true;throw Error("should not read media bytes")}};
  });
  const material=await discover({draftDir:dir,research:"",extra:[seed],say:()=>{}});
  assert.deepEqual(calls,[via,asset]);assert.ok(cancelled);assert.equal(bodyRead,false);assert.equal(material.footage.length,0);
});
test("documented clearance permits the intended synthetic silent recording and then its verified cache",async(t)=>{
  if(spawnSync("ffmpeg",["-version"]).status!==0||spawnSync("ffprobe",["-version"]).status!==0){t.skip("ffmpeg and ffprobe required for this synthetic positive");return;}
  const dir=await mkdtemp(join(tmpdir(),"cts-rights-positive-"));t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"synthetic.mp4");
  const made=spawnSync("ffmpeg",["-v","error","-f","lavfi","-i","color=black:s=64x64:r=10","-t","1.0","-an","-c:v","mpeg4","-y",file]);
  assert.equal(made.status,0,made.stderr?.toString());
  const bytes=await readFile(file); const calls=[];
  t.mock.method(globalThis,"fetch",async input=>{
    const url=String(input);calls.push(url);
    if(url===via)return {ok:true,status:200,url,headers:new Headers({"content-type":"text/html"}),text:async()=>html(quote)};
    assert.equal(url,asset);return {ok:true,status:200,url,headers:new Headers({"content-type":"video/mp4","content-length":String(bytes.length)}),arrayBuffer:async()=>bytes};
  });
  const first=await discover({draftDir:dir,research:"",extra:[seed],say:()=>{}});
  assert.deepEqual(calls,[via,asset]);assert.equal(first.footage.length,1);assert.equal(first.footage[0].rightsEvidence.assetUrl,asset);
  calls.length=0;
  const second=await discover({draftDir:dir,research:"",extra:[seed],say:()=>{}});
  assert.deepEqual(calls,[via]);assert.equal(second.footage.length,1);
});
