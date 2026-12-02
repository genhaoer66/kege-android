"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {create, estimateSemesterStart, resolveSemesterStart, todayInBeijing, shiftIsoDate, weekFromStart} = require("../web/native/direct_api.js");
const timetable = require("../web/data/timetable.js");

function fixture(ids = ["11", "12"], instant = "2026-09-06T18:00:00Z") {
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
  () => new Date(instant));
  return {handle: api.handle, saved, local, loads, cleared: () => cleared};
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
  assert.equal(body.semester_start_source, null);
  assert.equal(body.semester_start_anchor, null);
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

// 学期、快照及课程均为虚构，不依赖设备时区或系统当前时间。
test("从两种学期名估算最近的周一（含恰逢周一及跨月）", () => {
  assert.deepEqual(estimateSemesterStart("2025-2026 第 1 学期"), {start: "2025-09-01", anchor: "09-01"});
  assert.deepEqual(estimateSemesterStart("2025-2026 第 2 学期"), {start: "2026-03-02", anchor: "03-01"});
  assert.deepEqual(estimateSemesterStart("2025-2026 学年第一学期"), {start: "2025-09-01", anchor: "09-01"});
  assert.deepEqual(estimateSemesterStart("2025-2026 学年第二学期"), {start: "2026-03-02", anchor: "03-01"});
  // 教务实际返回的学期名带“ · ”分隔符（见 direct_session.js 的 pickSemester）。
  assert.deepEqual(estimateSemesterStart("2025-2026 · 第 1 学期"), {start: "2025-09-01", anchor: "09-01"});
  assert.deepEqual(estimateSemesterStart("2025-2026 · 第 2 学期"), {start: "2026-03-02", anchor: "03-01"});
  assert.deepEqual(estimateSemesterStart("2022-2023 第 1 学期"), {start: "2022-08-29", anchor: "09-01"});
  for (const label of [null, "", "教学周 1", "2025-2026 第三学期", "2025-2027 第 1 学期", "第 1 学期"]) {
    assert.equal(estimateSemesterStart(label), null);
  }
});

test("用户手改优先于预留的校方日期，校方优先于估算", () => {
  const label = "2025-2026 第 1 学期";
  assert.deepEqual(resolveSemesterStart("2025-09-15", "2025-09-08", label), {start: "2025-09-15", source: "user", anchor: null});
  assert.deepEqual(resolveSemesterStart(null, "2025-09-08", label), {start: "2025-09-08", source: "school", anchor: null});
  assert.deepEqual(resolveSemesterStart(null, null, label), {start: "2025-09-01", source: "estimate", anchor: "09-01"});
});

test("接口只在返回快照时估算，清除手改值后恢复估算", () => {
  const {handle, local, saved} = fixture(["11"], "2025-09-14T16:00:00Z");
  saved.get("11").semesterLabel = "2025-2026 第 1 学期";
  let {body} = handle("/api/timetable");
  assert.deepEqual([body.semester_start, body.semester_start_source, body.semester_start_anchor, body.current_week],
    ["2025-09-01", "estimate", "09-01", 3]);
  assert.equal(local.has("snut.settings"), false);
  assert.equal(handle("/api/settings", {semesterStarts: {11: "2025-09-08"}}, "POST").status, 200);
  ({body} = handle("/api/timetable"));
  assert.deepEqual([body.semester_start, body.semester_start_source, body.semester_start_anchor, body.current_week],
    ["2025-09-08", "user", null, 2]);
  assert.equal(handle("/api/settings", {semesterStarts: {11: null}}, "POST").status, 200);
  assert.equal(handle("/api/timetable").body.semester_start_source, "estimate");
  assert.deepEqual(JSON.parse(local.get("snut.settings")).semesterStarts, {11: null});
});

test("北京时间零点切换日期和教学周，UTC 日历移位不受夏令时影响", () => {
  const before = "2026-03-01T15:59:59.999Z", after = "2026-03-01T16:00:00Z";
  assert.equal(todayInBeijing(new Date(before)), "2026-03-01");
  assert.equal(todayInBeijing(new Date(after)), "2026-03-02");
  assert.equal(shiftIsoDate("2026-03-02", -7), "2026-02-23");
  assert.equal(shiftIsoDate("2026-03-02", 7), "2026-03-09");
  assert.equal(shiftIsoDate("2026-02-30", 7), null);
  assert.equal(weekFromStart("2026-03-09", "2026-03-02"), 2);
  for (const [instant, today, week] of [[before, "2026-03-01", null], [after, "2026-03-02", 1]]) {
    const {handle, saved} = fixture(["11"], instant);
    saved.get("11").semesterLabel = "2025-2026 学年第二学期";
    const {body} = handle("/api/timetable");
    assert.deepEqual([body.server_today, body.semester_start, body.current_week], [today, "2026-03-02", week]);
  }
});
