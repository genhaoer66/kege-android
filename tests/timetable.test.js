"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const parseTimetable = require("../web/native/parse_timetable.js");

const contract = path.join(__dirname, "../contract");

test("all synthetic fixtures match the Python golden field for field", function () {
  const fixtures = fs.readdirSync(path.join(contract, "fixtures")).filter(function (name) {
    return name.endsWith(".js");
  });
  assert.ok(fixtures.length >= 2);
  for (const name of fixtures) {
    const input = fs.readFileSync(path.join(contract, "fixtures", name), "utf8");
    const golden = JSON.parse(fs.readFileSync(path.join(contract, "golden", name.replace(/\.js$/, ".json")), "utf8"));
    assert.deepEqual(parseTimetable(input), {unit_count: golden.unit_count, courses: golden.courses}, name);
  }
});

test("week zero is excluded and disjoint records merge without shifting grid offsets", function () {
  const result = parseTimetable(fs.readFileSync(path.join(contract, "fixtures/preview.js"), "utf8"));
  assert.deepEqual(result.courses[0].weeks, [1, 3, 4]);
  assert.deepEqual(result.courses[0].units, [0, 1]);
  assert.deepEqual(result.courses.map(function (row) { return row.day; }), [0, 0, 2, 5]);
  assert.equal(result.unit_count, 10);
  assert.equal(result.courses.some(function (row) { return row.units.some(function (unit) { return unit >= 10; }); }), false);
  assert.equal(result.courses.some(function (row) { return row.name.indexOf("\u4e0d\u5e94\u51fa\u73b0") !== -1; }), false);
});

test("unrecognized JavaScript remains inert", function () {
  assert.deepEqual(parseTimetable("throw new Error('not executable');"), {unit_count: 10, courses: []});
});

test("a week without regular lessons does not shift weeks or imply a calendar event", function () {
  const result = parseTimetable(fs.readFileSync(path.join(contract, "fixtures/gap.js"), "utf8"));
  assert.deepEqual(Object.keys(result).sort(), ["courses", "unit_count"]);
  assert.equal(result.courses.length, 1);
  assert.deepEqual(result.courses[0].weeks, [1, 3]);
  assert.deepEqual(result.courses[0].units, [7]);
});

test("hardened TaskActivity parser handles parentheses, single quotes, literal teachers and non-contiguous units", function () {
  const sample = [
    "var unitCount = 10;",
    "var teachers = [{id:1,name:'示例教师甲'}];",
    "var activity = new TaskActivity(actTeacherId.join(','), actTeacherName.join(','),",
    " 'c1', '大学英语(二)'+periodInfo+'(01)', '', '北一 201', '01100');",
    "index = 0*unitCount+0;",
    "index = 0*unitCount+1;",
    "index = 0*unitCount+4;",
    "index = 0*unitCount+5;",
    "var activity2 = new TaskActivity('', '张老师, 李老师', 'c2', '高等数学(A)', '', '南二 102', '01000');",
    "index = 1*unitCount+2;",
    "index = 1*unitCount+3;",
    "var activity3 = new TaskActivity('', '张老师, 李老师', 'c2', '高等数学(A)', '', '南二 102', '00100');",
    "index = 1*unitCount+2;",
    "index = 1*unitCount+3;"
  ].join("\n");
  const result = parseTimetable(sample);
  assert.deepEqual(result.courses, [
    {name: "大学英语(二)", teachers: "示例教师甲", room: "北一 201", day: 0, units: [0, 1], weeks: [1, 2]},
    {name: "大学英语(二)", teachers: "示例教师甲", room: "北一 201", day: 0, units: [4, 5], weeks: [1, 2]},
    {name: "高等数学(A)", teachers: "张老师、李老师", room: "南二 102", day: 1, units: [2, 3], weeks: [1, 2]},
  ]);
});
