"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createPreviewQuery, createLatestQuery, createSupplementStore, validateSupplement, uniqueSupplementKeys} = require("../web/data/exams.js");
const {parseExamTable} = require("../web/native/parse_exams.js");
const fixture = require("../contract/fixtures/exams_preview.json");
const clock = () => new Date("2026-11-25T13:00:00Z");
const queryPath = (term, batch) => `/api/exams?semesterId=${term}&examBatch=${batch}`;
const clone = () => JSON.parse(JSON.stringify(fixture));
const names = result => result.body.rows.map(row => row.name);

function preview(data = fixture) { return createPreviewQuery(() => data, parseExamTable, clock); }

test("offline exam preview covers each semester × batch without leaking rows or identifiers", async () => {
  const query = preview();
  const options = await query("/api/exams/options");
  assert.equal(options.status, 200);
  assert.equal(options.body.demo, true);
  assert.equal(options.body.currentId, "demo-autumn");
  assert.deepEqual(options.body.semesters.map(term => term.id), ["demo-autumn", "demo-spring"]);
  assert.doesNotMatch(JSON.stringify(options.body), /tables|<table/);
  const current = await query(queryPath("demo-autumn", "final"));
  assert.equal(current.status, 200);
  assert.equal(current.body.semesterId, "demo-autumn");
  assert.equal(current.body.examBatch, "final");
  assert.deepEqual(current.body.rows.map(row => row.status), ["scheduled", "pending", "finished"]);
  assert.deepEqual(names(current), ["工程制图", "材料力学", "实验基础"]);
  assert.doesNotMatch(JSON.stringify(current.body.rows), /DEMO-|座位/);
  assert.deepEqual(names(await query(queryPath("demo-autumn", "retake"))), ["大学物理"]);
  assert.deepEqual(names(await query(queryPath("demo-spring", "final"))), ["高等数学"]);
  const empty = await query(queryPath("demo-spring", "retake"));
  assert.equal(empty.status, 200);
  assert.equal(empty.body.semesterId, "demo-spring");
  assert.equal(empty.body.examBatch, "retake");
  assert.deepEqual(empty.body.rows, []);
});

test("invalid filter, absent term, malformed response, and wrong batch are never successful empties", async () => {
  const broken = clone();
  broken.semesters[0].tables.final = '<input type="password">';
  broken.semesters[1].tables.retake = broken.semesters[1].tables.final;
  const query = preview(broken);
  for (const path of ["/api/exams", queryPath("demo-spring", "misspelled"), queryPath("demo-spring", "__proto__"),
    queryPath("demo-autumn", "retake") + "&examBatch=final", queryPath("demo-autumn", "retake") + "&project.id=1"]) {
    assert.deepEqual(await query(path), {status: 400, body: {code: "BAD_EXAM_FILTER"}});
  }
  assert.deepEqual(await query(queryPath("demo-missing", "final")), {status: 404, body: {code: "EXAM_SCOPE_UNKNOWN"}});
  for (const pair of [["demo-autumn", "final"], ["demo-spring", "retake"]]) {
    assert.deepEqual(await query(queryPath(...pair)), {status: 502, body: {code: "EXAM_DATA_UNAVAILABLE"}});
  }
  assert.deepEqual(await preview({...fixture, demo: false})("/api/exams/options"),
    {status: 502, body: {code: "EXAM_DATA_UNAVAILABLE"}});
});

test("catalog fetch failure can be retried and the successful catalog is loaded once", async () => {
  let loads = 0;
  const query = createPreviewQuery(() => {
    if (++loads === 1) throw new Error("not readable");
    return fixture;
  }, parseExamTable, clock);
  assert.equal((await query("/api/exams/options")).status, 502);
  const result = await Promise.all([query("/api/exams/options"), query(queryPath("demo-spring", "retake"))]);
  assert.deepEqual(result.map(r => r.status), [200, 200]);
  assert.equal(loads, 2);
});

test("last query wins, closing cancels, and an invalid scope is an error", async () => {
  const pending = new Map(), seen = [];
  const query = createLatestQuery(path => new Promise(resolve => { pending.set(path, resolve); }),
    (phase, body) => { seen.push([phase, body]); });
  const check = body => body === "new";
  const old = query.run("old", check), latest = query.run("new", check);
  await Promise.resolve();
  pending.get("new")({status: 200, body: "new"});
  await latest;
  pending.get("old")({status: 200, body: "new"});
  await old;
  assert.deepEqual(seen, [["loading", undefined], ["loading", undefined], ["ready", "new"]]);
  const closed = query.run("closed", check);
  query.cancel();
  await Promise.resolve();
  pending.get("closed")({status: 200, body: "new"});
  await closed;
  assert.deepEqual(seen.at(-1), ["loading", undefined]);
  const mismatch = query.run("wrong", check);
  await Promise.resolve();
  pending.get("wrong")({status: 200, body: "other scope"});
  await mismatch;
  assert.deepEqual(seen.at(-1), ["error", undefined]);
});


test("local exam supplements accept place-only or start-only on a valid date", () => {
  const place = validateSupplement({room: "  实验楼东门 <自填>  "});
  assert.deepEqual(place.value, {date: "", start: "", end: "", room: "实验楼东门 <自填>"});
  const start = validateSupplement({date: "2028-02-29", start: "00:00"});
  assert.deepEqual(start.value, {date: "2028-02-29", start: "00:00", end: "", room: ""});
  assert.equal(validateSupplement({date: "2028-02-29", start: "08:30", end: "09:00"}).value.end, "09:00");
});

test("local exam supplements reject empty, incomplete, impossible, or back-to-front inputs", () => {
  for (const fields of [{}, {room: " \n"}, {start: "09:00"}, {date: "2028-02-29"},
    {date: "2027-02-29", start: "10:00"}, {date: "2026-11-26", start: "25:00"},
    {date: "2026-11-26", start: "10:00", end: "10:00"}, {date: "2026-11-26", start: "10:00", end: "09:50"},
    {room: "路".repeat(101)}]) assert.ok(validateSupplement(fields).error, JSON.stringify(fields));
});

test("local exam supplements persist across reload, edit and removal without touching the result", () => {
  const records = new Map();
  const storage = {getItem: k => records.has(k) ? records.get(k) : null, setItem: (k,v) => records.set(k,v), removeItem: k => records.delete(k)};
  const row = Object.freeze({name: "材料力学", kind: "期末考试", status: "pending", date: null});
  const result = {demo: true, semesterId: "demo-autumn", examBatch: "final", rows: [row]};
  const [key] = uniqueSupplementKeys(result);
  const [other] = uniqueSupplementKeys({...result, semesterId: "demo-spring"});
  const [differentBatch] = uniqueSupplementKeys({...result, examBatch: "retake"});
  const store = createSupplementStore(() => storage);
  assert.equal(store.save(key, {room: "实验楼"}).value.room, "实验楼");
  const reloaded = createSupplementStore(() => storage);
  assert.equal(reloaded.get(key).room, "实验楼");
  assert.equal(reloaded.get(other), null);
  assert.equal(reloaded.get(differentBatch), null);
  assert.equal(reloaded.save(key, {}).error !== undefined, true);
  assert.equal(reloaded.get(key).room, "实验楼");
  assert.equal(reloaded.save(key, {room: "教学楼"}).value.room, "教学楼");
  assert.equal(reloaded.get(key).room, "教学楼");
  assert.deepEqual(reloaded.save(key, null), {});
  assert.equal(reloaded.get(key), null);
  assert.equal(records.size, 0);
  assert.deepEqual(row, {name: "材料力学", kind: "期末考试", status: "pending", date: null});
});

test("duplicate or non-preview exams are not editable and storage failure does not claim success", () => {
  const row = {name: "材料力学", kind: "期末考试"};
  const result = {demo: true, semesterId: "demo-autumn", examBatch: "final", rows: [row]};
  assert.deepEqual(uniqueSupplementKeys({...result, rows: [row, {...row}]}), [null, null]);
  assert.deepEqual(uniqueSupplementKeys({...result, demo: false}), [null]);
  const [key] = uniqueSupplementKeys(result);
  const old = JSON.stringify({[key]: {room: "已保存"}});
  const store = createSupplementStore(() => ({getItem: () => old, setItem: () => { throw Error(); }, removeItem: () => { throw Error(); }}));
  assert.ok(store.save(key, {room: "未保存"}).error);
  assert.equal(store.get(key).room, "已保存");
  assert.ok(store.save(key, null).error);
  assert.equal(store.get(key).room, "已保存");
});

test("createView uses custom onRetry handler and labels EXAM_NOT_CACHED retry action", async () => {
  const {createView} = require("../web/data/exams.js");
  const listeners = new Map();
  const nodes = new Map();
  const makeEl = (tag, cls, text) => ({
    tag, className: cls || "", textContent: text || "", hidden: false, disabled: false,
    children: [], attrs: new Map(),
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener(type, fn) { listeners.set(`${this.id}:${type}`, fn); },
    focus() {},
    remove() {},
  });
  const get = (id) => {
    if (!nodes.has(id)) {
      const el = makeEl("div");
      el.id = id;
      nodes.set(id, el);
    }
    return nodes.get(id);
  };
  globalThis.document = {createElement: (tag) => makeEl(tag)};
  try {
    let retryCalls = 0;
    const view = createView(get, makeEl, async () => ({status: 404, body: {code: "EXAM_NOT_CACHED", error: "本机暂无缓存"}}),
      () => null, true, {readOnly: true, onRetry: () => { retryCalls++; }});
    await view.enter();
    assert.equal(get("exam-retry").hidden, false);
    assert.equal(get("exam-retry").textContent, "同步该学期考试");
    listeners.get("exam-retry:click")();
    assert.equal(retryCalls, 1);
  } finally {
    delete globalThis.document;
  }
});
