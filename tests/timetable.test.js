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
