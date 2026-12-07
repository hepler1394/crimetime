// The FBI keeps a poster in its feed after the person is in custody, with status "captured"
// or "surrendered". On 2026-12-07 the homepage's four cards and the Live Case Board both
// showed such entries under a "Wanted" chip (Fausto Isidro Meza-Flores, captured Nov 20).
// These tests run the real inline scripts of index.html and live.html against a small fake
// DOM, with the snapshot and the FBI API mocked, so the pages themselves are what is checked.
// Run: node --test automation/test-fbi-status.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const RULE_SRC = read("js/fbi-status.js");
const RULE_TAG = '<script src="/js/fbi-status.js"></script>';

// The inline <script> that holds `marker`, and proof the shared rule is loaded before it.
function inlineScript(page, marker) {
  const html = read(page);
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const hit = blocks.find((m) => m[1].includes(marker));
  assert.ok(hit, `${page}: inline script with ${marker} not found`);
  const tagAt = html.indexOf(RULE_TAG);
  assert.ok(tagAt > -1 && tagAt < hit.index, `${page}: ${RULE_TAG} must come before the inline script`);
  return hit[1];
}

function element(attrs = {}) {
  const listeners = {};
  return {
    innerHTML: "", textContent: "", value: "", style: {}, attrs,
    classList: { add() {}, remove() {}, contains: () => false },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type) { (listeners[type] || []).forEach((fn) => fn.call(this, {})); },
    getAttribute(name) { return attrs[name] ?? null; },
    setAttribute(name, value) { attrs[name] = value; },
    closest() { return (this._section ||= element()); },
  };
}

// routes: [substring of URL, body | null]; null answers 503.
async function runPage(page, marker, routes) {
  const els = {};
  const tabs = ["all", "wanted", "missing", "victim"].map((k) => element({ "data-kind": k }));
  const ready = [];
  const document = {
    getElementById: (id) => (els[id] ||= element()),
    querySelectorAll: (sel) => (sel === ".live-tabs .category-btn" ? tabs : []),
    querySelector: () => null,
    addEventListener: (type, fn) => { if (type === "DOMContentLoaded") ready.push(fn); },
  };
  const fetch = (url) => {
    const route = routes.find(([part]) => String(url).includes(part));
    const body = route ? route[1] : null;
    return Promise.resolve(body === null
      ? { ok: false, status: 503, json: () => Promise.reject(new Error("offline")) }
      : { ok: true, status: 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(body))) });
  };
  const sandbox = { document, fetch, console, setInterval: () => 0, setTimeout, Promise, Date, JSON, String, Array, Object };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(RULE_SRC, sandbox, { filename: "js/fbi-status.js" });
  vm.runInContext(inlineScript(page, marker), sandbox, { filename: page });
  ready.forEach((fn) => fn());
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  return { els, tabs, settle, rule: sandbox.CTSFbiStatus };
}

const home = (items) => runPage("index.html", "home-live", [["/automation/fbi.json", items === null ? null : { meta: { updated: "2026-12-05T20:40:48.270Z" }, items }]]);
const board = (snapshot, api) => runPage("live.html", "var API =", [
  ["/automation/fbi.json", snapshot === null ? null : { meta: { updated: "2026-12-05T20:40:48.270Z" }, items: snapshot }],
  ["page=1", api === null ? null : { total: api.length, items: api }],
  ["page=", api === null ? null : { total: api ? api.length : 0, items: [] }],
]);

const cardNames = (html) => [...html.matchAll(/<div class="wanted-name">([^<]*)<\/div>/g)].map((m) => m[1]);

// Snapshot rows, the shape import-fbi.mjs bakes.
const row = (title, status, kind = "wanted", reward = "") => ({
  uid: title, title, kind, status, reward, image: "", office: "Chicago", url: "https://www.fbi.gov/wanted/x", subjects: [], publication: "",
});
// Raw api.fbi.gov rows, the shape slimLive() reads.
const apiRow = (title, status, extra = {}) => ({
  title, status, images: [], field_offices: ["kansascity"], reward_text: "", url: "https://www.fbi.gov/wanted/x",
  poster_classification: "default", person_classification: "Main", subjects: [], ...extra,
});

const SNAPSHOT = [
  row("MAJOR SINGH", "captured"),
  row("OPEN ARSON", "na", "victim", "Reward up to $50,000 for information."),
  row("FAUSTO ISIDRO MEZA-FLORES", "captured", "wanted", "Reward up to $5 million."),
  row("VICTOR JULIAN DUQUE", " Surrendered "),
  row("OPEN FUGITIVE", "na", "wanted", "Reward up to $25,000."),
  row("OPEN MISSING", "na", "missing"),
  row("NO STATUS FIELD", undefined),
  row("LOCATED PERSON", "located", "missing"),
  row("SIXTH OPEN", "na"),
];
const RESOLVED = ["MAJOR SINGH", "FAUSTO ISIDRO MEZA-FLORES", "VICTOR JULIAN DUQUE"];

test("the rule: only captured and surrendered are resolved, trimmed and case-insensitive", async () => {
  const { rule } = await home([]);
  for (const s of ["captured", "Captured", " CAPTURED\n", "surrendered", "  Surrendered "]) assert.equal(rule.isResolved({ status: s }), true, JSON.stringify(s));
  for (const s of ["na", "", null, undefined, "located", "deceased", "recovered", "capture", "not captured"]) assert.equal(rule.isResolved({ status: s }), false, JSON.stringify(s));
  assert.equal(rule.isResolved(null), false);
  assert.equal(rule.openCases(null).length, 0);
  assert.deepEqual([...rule.openCases(SNAPSHOT)].map((i) => i.title), ["OPEN ARSON", "OPEN FUGITIVE", "OPEN MISSING", "NO STATUS FIELD", "LOCATED PERSON", "SIXTH OPEN"]);
});

test("homepage: resolved rows are dropped before the limit of four", async () => {
  const { els } = await home(SNAPSHOT);
  const html = els["home-live"].innerHTML;
  assert.deepEqual(cardNames(html), ["OPEN ARSON", "OPEN FUGITIVE", "OPEN MISSING", "NO STATUS FIELD"]);
  for (const name of RESOLVED) assert.ok(!html.includes(name), `${name} must not be on the homepage`);
  assert.ok(html.includes("Reward up to $50,000 for information."), "an open case keeps its reward");
  assert.ok(html.includes("w-chip--victim") && html.includes("w-chip--missing") && html.includes("w-chip--wanted"), "chips by kind are intact");
});

test("homepage: a snapshot with only resolved rows says so and keeps the section", async () => {
  const { els } = await home(SNAPSHOT.filter((r) => RESOLVED.includes(r.title)));
  const holder = els["home-live"];
  assert.equal(cardNames(holder.innerHTML).length, 0);
  assert.match(holder.innerHTML, /marked captured or surrendered/);
  assert.notEqual(holder.closest().style.display, "none");
});

test("homepage: an empty or missing snapshot still hides the section", async () => {
  for (const items of [[], null]) {
    const { els } = await home(items);
    assert.equal(els["home-live"].closest().style.display, "none");
  }
});

test("homepage: the committed snapshot shows four open cases and nobody in custody", async () => {
  const baked = JSON.parse(read("automation/fbi.json")).items;
  const { els, rule } = await home(baked);
  const names = cardNames(els["home-live"].innerHTML);
  const open = rule.openCases(baked);
  assert.equal(names.length, Math.min(4, open.length));
  const resolved = new Set(baked.filter((i) => rule.isResolved(i)).map((i) => i.title));
  for (const n of names) assert.ok(!resolved.has(n.replace(/&amp;/g, "&")), `${n} is resolved in the snapshot`);
});

test("board, snapshot only: count, cards and tabs leave resolved rows out", async () => {
  const { els, tabs } = await board(SNAPSHOT, null);
  const html = els["live-board"].innerHTML;
  assert.equal(els["live-count"].textContent, "6 cases");
  assert.equal(cardNames(html).length, 6);
  for (const name of RESOLVED) assert.ok(!html.includes(name), `${name} must not be on the board`);
  assert.ok(html.includes("Reward up to $25,000."), "an open case keeps its reward");
  assert.match(els["live-stamp"].textContent, /^Snapshot: /);
  tabs[1].fire("click"); // Most Wanted
  assert.deepEqual(cardNames(els["live-board"].innerHTML), ["OPEN FUGITIVE", "NO STATUS FIELD", "SIXTH OPEN"]);
  assert.equal(els["live-count"].textContent, "3 cases");
  tabs[2].fire("click"); // Missing
  assert.deepEqual(cardNames(els["live-board"].innerHTML), ["OPEN MISSING", "LOCATED PERSON"]);
});

test("board: pagination counts open cases only", async () => {
  const rows = [];
  for (let i = 0; i < 30; i++) { rows.push(row(`OPEN ${i}`, "na")); if (i % 6 === 0) rows.push(row(`HELD ${i}`, "captured")); }
  const { els } = await board(rows, null);
  assert.equal(els["live-count"].textContent, "30 cases");
  assert.equal(cardNames(els["live-board"].innerHTML).length, 24);
  assert.equal(els["live-more"].style.display, "");
  els["live-more"].fire("click");
  const names = cardNames(els["live-board"].innerHTML);
  assert.equal(names.length, 30);
  assert.ok(names.every((n) => n.startsWith("OPEN ")));
  assert.equal(els["live-more"].style.display, "none");
});

test("board, live refresh: status survives slimLive and resolved rows are dropped", async () => {
  const api = [
    apiRow("FAUSTO ISIDRO MEZA-FLORES", "captured", { reward_text: "Reward of up to $5 million." }),
    apiRow("LIVE FUGITIVE", "na", { reward_text: "Reward of up to $100,000." }),
    apiRow("LIVE SURRENDERED", "Surrendered"),
    apiRow("LIVE MISSING", "na", { poster_classification: "missing" }),
    apiRow("LIVE SEEKING", "na", { subjects: ["Seeking Information"] }),
    apiRow("LIVE NO STATUS", undefined),
  ];
  const { els } = await board(SNAPSHOT, api);
  const html = els["live-board"].innerHTML;
  assert.deepEqual(cardNames(html), ["LIVE FUGITIVE", "LIVE MISSING", "LIVE SEEKING", "LIVE NO STATUS"]);
  assert.equal(els["live-count"].textContent, "4 cases");
  assert.ok(!html.includes("MEZA-FLORES") && !html.includes("LIVE SURRENDERED"));
  assert.ok(html.includes("Reward of up to $100,000."), "a live open case keeps its reward");
  assert.ok(html.includes("w-chip--missing") && html.includes("w-chip--victim") && html.includes("w-chip--wanted"));
  assert.ok(html.includes("Kansas City"));
  assert.match(els["live-stamp"].textContent, /^Live/);
});

test("board: a live answer with only resolved cases shows that, not the snapshot or a filter miss", async () => {
  const { els } = await board(SNAPSHOT, [apiRow("A", "captured"), apiRow("B", "surrendered")]);
  const html = els["live-board"].innerHTML;
  assert.equal(cardNames(html).length, 0);
  assert.match(html, /marked captured or surrendered/);
  assert.ok(!html.includes("No cases match") && !html.includes("warming up"));
  assert.equal(els["live-count"].textContent, "0 cases");
  assert.equal(els["live-more"].style.display, "none");
  assert.match(els["live-stamp"].textContent, /^Live/);
});

test("board: a snapshot with only resolved cases and no live answer shows the same empty state", async () => {
  const { els } = await board([row("A", "captured")], null);
  assert.match(els["live-board"].innerHTML, /marked captured or surrendered/);
  assert.match(els["live-stamp"].textContent, /^Snapshot: /);
});

test("board: a search that matches nothing still reads as a filter miss", async () => {
  const { els } = await board(SNAPSHOT, null);
  els["live-search"].value = "zzzz";
  els["live-search"].fire("input");
  assert.match(els["live-board"].innerHTML, /No cases match/);
});

test("board: nothing from either source is still the offline message", async () => {
  const { els } = await board(null, null);
  assert.match(els["live-board"].innerHTML, /warming up/);
  assert.equal(els["live-stamp"].textContent, "Feed offline");
});
