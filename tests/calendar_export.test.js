"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const {test} = require("node:test");
const {generateIcs, escapeText} = require("../web/data/calendar_export.js");
const timetable = JSON.parse(fs.readFileSync("contract/golden/preview.json", "utf8"));
const periods = JSON.parse(fs.readFileSync("web/data/periods.json", "utf8"));
const fixedNow = new Date("2026-11-25T03:04:05.000Z");

function options(extra) {
  return Object.assign({campus: "south", semesterId: "fixture-term", semesterStart: "2026-11-23",
    periodsData: periods, now: fixedNow}, extra || {});
}

test("calendar expands week bitmap without a one-week shift and preserves lesson times", async function () {
  const ics = await generateIcs(timetable, options());
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 13);
  assert.match(ics, /TZID=Asia\/Shanghai/);
  assert.match(ics, /X-WR-TIMEZONE:Asia\/Shanghai/);
  assert.match(ics, /DTSTAMP:20261125T030405Z/);
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261123T080000\r\nDTEND;TZID=Asia\/Shanghai:20261123T095000/);
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261207T080000\r\nDTEND;TZID=Asia\/Shanghai:20261207T095000/);
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261214T080000\r\nDTEND;TZID=Asia\/Shanghai:20261214T095000/);
  const mondayFirstPeriod = Array.from(ics.matchAll(/DTSTART;TZID=Asia\/Shanghai:(\d{8})T080000/g), function (match) { return match[1]; });
  assert.deepEqual(mondayFirstPeriod, ["20261123", "20261207", "20261214"]);
  assert.equal(mondayFirstPeriod.includes("20261130"), false);
  assert.match(ics, /SUMMARY:工程制图/);
  assert.match(ics, /LOCATION:示例楼 A201/);
  assert.equal(ics.endsWith("END:VCALENDAR\r\n"), true);
});

test("calendar uses the selected campus season and expands Saturday on its listed week", async function () {
  const ics = await generateIcs({semester_start: "2026-11-23", courses: [
    {name: "示例北校区课程", teachers: "", room: "", day: 0, units: [4, 5], weeks: [2]},
    {name: "示例周六课程", teachers: "", room: "", day: 5, units: [6, 7], weeks: [4]}
  ]}, options({campus: "north"}));
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261130T140000\r\nDTEND;TZID=Asia\/Shanghai:20261130T155000/);
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261219T160000\r\nDTEND;TZID=Asia\/Shanghai:20261219T175000/);
});

test("calendar drops invalid bitmap entries and never exports daily routine unit 11", async function () {
  const ics = await generateIcs({semester_start: "2026-11-23", courses: [
    {name: "有效课", teachers: "", room: "", day: 0, units: [0, 1], weeks: [0, 1, 1, 100]},
    {name: "越界第十一节", teachers: "", room: "", day: 0, units: [10], weeks: [1]}
  ]}, options());
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.match(ics, /SUMMARY:有效课/);
  assert.doesNotMatch(ics, /越界第十一节/);
});

test("calendar text escapes iCalendar separators and folds lines by UTF-8 octets", async function () {
  assert.equal(escapeText("A,B;C\\D\nE"), "A\\,B\\;C\\\\D\\nE");
  const longName = "课程,;".repeat(35);
  const ics = await generateIcs({semester_start: "2026-11-23", courses: [
    {name: longName, teachers: "教师", room: "", day: 0, units: [0], weeks: [1]}
  ]}, options());
  const lines = ics.split("\r\n").filter(Boolean);
  for (const line of lines) assert.ok(Buffer.byteLength(line, "utf8") <= 75, line);
  assert.ok(lines.some(function (line) { return line.startsWith(" "); }));
  assert.equal(lines.some(function (line) { return line.includes("SUMMARY:"); }), true);
});

test("calendar rejects missing Monday start and invalid campus", async function () {
  await assert.rejects(generateIcs(timetable, options({semesterStart: "2026-11-24"})), /学期起始周一/);
  await assert.rejects(generateIcs(timetable, options({campus: "east"})), /校区/);
});
