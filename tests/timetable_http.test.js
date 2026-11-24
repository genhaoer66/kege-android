"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const parseTimetable = require("../web/native/parse_timetable.js");

test("Node reads a synthetic timetable over loopback HTTP", async function () {
  const base = process.env.KEGE_MOCK_BASE;
  assert.match(base || "", /^http:\/\/127\.0\.0\.1:[0-9]+\/mock$/);
  const page = await fetch(base + "/courseTableForStd.action", {redirect: "error"});
  assert.equal(page.status, 200);
  const record = /addInput\(form,"ids","([0-9]+)"\)/.exec(await page.text());
  assert.ok(record, "synthetic timetable page contains a record number");
  const response = await fetch(base + "/courseTableForStd!courseTable.action", {
    method: "POST",
    redirect: "error",
    body: new URLSearchParams({
      ignoreHead: "1", "setting.kind": "std", startWeek: "", "semester.id": "sample-term", ids: record[1]
    })
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/javascript\b/);
  const actual = parseTimetable(await response.text());
  const golden = JSON.parse(fs.readFileSync(path.join(__dirname, "../contract/golden/preview.json"), "utf8"));
  assert.deepEqual(actual, {unit_count: golden.unit_count, courses: golden.courses});
});
