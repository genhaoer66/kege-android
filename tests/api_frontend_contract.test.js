"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const {test} = require("node:test");

test("frontend uses the injected API capability without an isApp branch", function () {
  const source = fs.readFileSync("web/app.js", "utf8");
  assert.doesNotMatch(source, /isApp/);
  assert.match(source, /KegeApi\s*&&\s*typeof\s+window\.KegeApi\.handle/);
  assert.ok(source.indexOf('path === "/api/calendar/export"') < source.indexOf('window.KegeApi && typeof window.KegeApi.handle'));
  assert.match(source, /api\("\/api\/calendar\/export", \{ics: ics\}, "POST"\)/);
  assert.match(source, /menu-export.*exportCalendar/);
  for (const entry of ["web/index.html", "web/native/direct_login.html"]) {
    const html = fs.readFileSync(entry, "utf8");
    assert.match(html, /id="more-options"[^>]+aria-haspopup="menu"[^>]+aria-expanded="false"/);
    assert.match(html, /id="menu-export"[^>]+role="menuitem"/);
    assert.match(html, /<dialog id="timetable-settings"/);
  }
  assert.ok(source.indexOf('path === "/api/reminders/settings"') < source.indexOf('window.KegeApi && typeof window.KegeApi.handle'));
  assert.match(source, /api\("\/api\/reminders\/settings", null, "POST"\)/);
  assert.match(source, /api\("\/api\/settings",\s*null,\s*"GET"\)/);
  assert.match(source, /api\("\/api\/settings",\s*\{campus:[^}]+\},\s*"POST"\)/);
  assert.match(source, /touchstart/);
  assert.match(source, /dayCount = 7/);
  assert.match(source, /unit_count = Math\.min\(data\.unit_count \|\| 10, 10\)/);
  assert.match(source, /unit < state\.data\.unit_count/);
  assert.match(source, /scrollLeft \+ grid\.clientWidth < grid\.scrollWidth/);
  assert.match(source, /weekDates\(week, state\.data\.semester_start, todayDate\(\), effectiveWeek\(\)\)/);
  assert.match(source, /semesterStarts/);
  assert.match(source, /cached=1/);
  assert.match(source, /semesterStarts/);
});

test("timetable footer labels the snapshot and does not promise a fixed automatic refresh", function () {
  const source = fs.readFileSync("web/app.js", "utf8");
  assert.match(source, /snapshotStatus\(state\.data, todayDate\(\)\)/);
  assert.match(source, /虚构课表 · 非实际排课/);
  assert.doesNotMatch(source, /07:00 自动更新|footer-update/);
});

test("closeCourseDetails backs out of settings subpages before returning to course", function () {
  const source = fs.readFileSync("web/app.js", "utf8");
  const block = source.split("window.closeCourseDetails = function () {", 2)[1].split("};", 1)[0];
  const subpageIndex = block.indexOf('state.section === "settings" && resetSettingsSubpage(true)');
  const fallbackIndex = block.indexOf('return showSection("course", true);');
  assert.ok(subpageIndex >= 0, "settings subpage back check must exist");
  assert.ok(fallbackIndex > subpageIndex, "settings subpage back check must run before returning to course");
});

test("closeCourseDetails closes kege-picker-dialog before timetable-settings", function () {
  const source = fs.readFileSync("web/app.js", "utf8");
  const block = source.split("window.closeCourseDetails = function () {", 2)[1].split("};", 1)[0];
  const pickerIndex = block.indexOf('$("kege-picker-dialog")');
  const settingsIndex = block.indexOf('$("timetable-settings").open');
  assert.ok(pickerIndex >= 0, "picker dialog close check must exist");
  assert.ok(settingsIndex > pickerIndex, "picker dialog must close before timetable-settings");
});
