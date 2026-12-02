"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {create} = require("../web/native/direct_api.js");
const timetable = require("../web/data/timetable.js");

function fixture(ids = ["11", "12"]) {
  const saved = new Map(ids.map((id) => [id, {
    semesterId: id, updatedAt: "2026-08-31T00:00:00.000Z", unit_count: 10,
    courses: [{day: 0, name: "Demo course", weeks: [1], units: [0]}]
  }]));
  const local = new Map();
  const loads = [];
  let cleared = 0;
  const api = create({listSemesters: () => JSON.stringify([...saved.keys()].map((id) => ({id, label: `Demo ${id}`}))),
    loadSnapshot: (id) => { loads.push(id); return JSON.stringify(saved.get(id)); }},
  {getItem: (key) => local.get(key), setItem: (key, value) => local.set(key, value)},
  timetable, () => { cleared++; saved.clear(); return {status: 200, body: {cleared: true}}; },
  () => new Date("2026-09-06T18:00:00Z"));
  return {handle: api.handle, local, loads, cleared: () => cleared};
}

test("timetable uses local snapshots and maps cache timestamp and Beijing date separately", () => {
  const {handle} = fixture();
  assert.equal(handle("/api/timetable").body.semesterId, "12");
  const {status, body} = handle("/api/timetable?semesterId=11&cached=1");
  assert.equal(status, 200);
  assert.equal(body.semesterId, "11");
  assert.equal(body.demo, false);
  assert.equal(body.server_today, "2026-09-07");
  assert.equal(body.semester_start, null);
  assert.equal(body.current_week, null);
  assert.equal(body.unit_count, 10);
  assert.equal(body.updated_ts, Date.parse(body.updatedAt) / 1000);
});

test("settings share the shell key and reject unknown semesters and invalid inputs", () => {
  const {handle, local} = fixture();
  assert.equal(handle("/api/settings").body.campus, "south");
  assert.equal(handle("/api/settings", {campus: "invalid"}, "POST").status, 400);
  assert.equal(handle("/api/settings", {selectedSemesterId: "99"}, "POST").status, 400);
  assert.equal(handle("/api/settings", {semesterStarts: {11: "2026-08-32"}}, "POST").status, 400);
  assert.equal(handle("/api/settings", {campus: "north", selectedSemesterId: "11", semesterStarts: {11: "2026-08-31"}}, "POST").status, 200);
  assert.equal(JSON.parse(local.get("snut.settings")).campus, "north");
  const {semesters, currentId} = handle("/api/semesters").body;
  assert.deepEqual(semesters.map(({id}) => id), ["12", "11"]);
  assert.equal(currentId, "11");
  const {body} = handle("/api/timetable");
  assert.equal(body.semesterId, "11");
  assert.equal(body.semester_start, "2026-08-31");
  assert.equal(body.current_week, 2);
});

test("no snapshot routes to login; invalid IDs never reach storage", () => {
  const {handle, loads} = fixture([]);
  assert.equal(handle("/api/timetable?semesterId=../11&cached=1").body.code, "AUTH_REQUIRED");
  assert.deepEqual(loads, []);
  assert.equal(handle("/api/timetable").status, 401);
  assert.equal(handle("/api/exams").status, 501);
  assert.equal(handle("/api/grades").status, 501);
});

test("logout delegates cache, credential and session clearing to the direct controller", () => {
  const {handle, cleared} = fixture();
  assert.equal(handle("/api/logout").status, 501);
  assert.equal(cleared(), 0);
  assert.equal(handle("/api/logout", {}, "POST").status, 200);
  assert.equal(cleared(), 1);
  assert.equal(handle("/api/timetable").status, 401);
});
