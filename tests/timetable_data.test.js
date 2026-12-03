"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const data = require("../web/data/timetable.js");

function memory() {
  const values = new Map();
  return {getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key)};
}

test("teaching week does not add one to the bitmap index", function () {
  assert.equal(data.weekOf("2026-09-07", "2026-09-07"), 1);
  assert.equal(data.weekOf("2026-09-13", "2026-09-07"), 1);
  assert.equal(data.weekOf("2026-09-14", "2026-09-07"), 2);
  assert.equal(data.weekOf("2026-09-21", "2026-09-07"), 3);
  assert.equal(data.weekOf("2026-09-08", "2026-09-07"), 1);
  assert.equal(data.weekOf("2026-09-06", "2026-09-07"), null);
  assert.equal(data.weekOf("2026-09-08", "2026-09-08"), null);
  assert.equal(data.isValidStart("2026-09-07"), true);
  assert.equal(data.isValidStart("2026-09-08"), false);
  assert.deepEqual(data.datesForWeek(1, "2026-09-07"), ["9/7", "9/8", "9/9", "9/10", "9/11", "9/12", "9/13"]);
  assert.deepEqual(data.datesForWeek(2, null, "2026-09-09", 1), ["9/14", "9/15", "9/16", "9/17", "9/18", "9/19", "9/20"]);
  assert.equal(data.datesForWeek(1, null, null, null), null);
});

test("semester snapshots are isolated by the supplied semester field", function () {
  const store = memory();
  const autumn = {demo: false, semester_id: "fixture-autumn", semester_label: "本地秋季", courses: [{name: "A"}]};
  const spring = {demo: false, semester_id: "fixture-spring", semester_label: "本地春季", courses: [{name: "B"}]};
  data.rememberSnapshot(store, autumn);
  data.rememberSnapshot(store, spring);
  assert.deepEqual(data.listSemesters(store), [
    {id: "fixture-autumn", label: "本地秋季"}, {id: "fixture-spring", label: "本地春季"}
  ]);
  assert.deepEqual(data.loadSnapshot(store, "fixture-autumn"), autumn);
  assert.deepEqual(data.loadSnapshot(store, "fixture-spring"), spring);
  assert.equal(data.loadSnapshot(store, "missing"), null);
});

test("semester list uses only an actual synchronized ID when no label exists", function () {
  const store = memory();
  assert.equal(data.rememberSnapshot(store, {courses: []}), null);
  assert.equal(data.rememberSnapshot(store, {semesterId: "fixture-demo", demo: true, semesterLabel: "演示", courses: []}), null);
  assert.equal(data.rememberSnapshot(store, {semesterId: "fixture-no-label", demo: false, courses: []}), "fixture-no-label");
  assert.deepEqual(data.listSemesters(store), [{id: "fixture-no-label", label: "fixture-no-label"}]);
});

test("snapshot status distinguishes local cache, fresh data, older data and missing time", function () {
  const today = new Date(2026, 10, 27, 12);
  const fresh = new Date(2026, 10, 27, 8, 12);
  const old = new Date(2026, 10, 26, 9, 5);
  assert.deepEqual(data.snapshotStatus({stale: true, updated_ts: fresh.getTime() / 1000}, today),
    {warning: true, label: "正在显示本机缓存 · 上次更新：2026-11-27 08:12"});
  assert.deepEqual(data.snapshotStatus({updated_at: fresh.toISOString()}, today),
    {warning: false, label: "课表更新于 2026-11-27 08:12"});
  assert.deepEqual(data.snapshotStatus({updatedAt: old.toISOString()}, today),
    {warning: true, label: "课表更新于 2026-11-26 09:05（非今日）"});
  assert.deepEqual(data.snapshotStatus({stale: true, updated_at: "not-a-date"}, today),
    {warning: true, label: "正在显示本机缓存 · 上次更新：未知"});
  assert.deepEqual(data.snapshotStatus({}, today), {warning: true, label: "课表更新时间未知"});
});

test("custom course week expression parser and local storage CRUD", function () {
  assert.deepEqual(data.parseWeeksExpression("1-4"), [1, 2, 3, 4]);
  assert.deepEqual(data.parseWeeksExpression("1-6单"), [1, 3, 5]);
  assert.deepEqual(data.parseWeeksExpression("1-6双，8-9"), [2, 4, 6, 8, 9]);
  assert.equal(data.parseWeeksExpression("5-2"), null);
  assert.equal(data.parseWeeksExpression("0-3"), null);
  assert.equal(data.parseWeeksExpression(""), null);
  assert.equal(data.formatWeeksCompact([1, 2, 3, 5, 7, 8]), "1-3,5,7-8");

  const store = memory();
  const created = data.upsertCustomCourse(store, "2026-1", {
    name: "英语角", day: 2, units: [4, 5], weeks: [1, 2, 3], room: "南区 3-102", teachers: ""
  }, 10);
  assert.ok(created && created.custom === true && created.id);
  assert.equal(data.loadCustomCourses(store, "2026-1", 10).length, 1);
  assert.equal(data.loadCustomCourses(store, "2026-2", 10).length, 0);

  const edited = data.upsertCustomCourse(store, "2026-1", {
    id: created.id, name: "英语口语角", day: 2, units: [4, 5], weeks: [1, 3], room: "2-201", teachers: "外教"
  }, 10);
  assert.equal(edited.id, created.id);
  assert.equal(data.loadCustomCourses(store, "2026-1", 10)[0].name, "英语口语角");

  assert.deepEqual(
    data.findCourseConflicts(
      [{name: "高等数学", day: 2, units: [3, 4], weeks: [1, 2]}],
      edited,
      "other"
    ),
    ["高等数学"]
  );
  assert.deepEqual(data.findCourseConflicts([edited], edited, edited.id), []);

  assert.equal(data.deleteCustomCourse(store, "2026-1", created.id), true);
  assert.equal(data.loadCustomCourses(store, "2026-1", 10).length, 0);
  assert.equal(data.clearCustomCourses(store), true);
});
