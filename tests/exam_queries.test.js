"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createPreviewQuery, createLatestQuery} = require("../web/data/exams.js");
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
