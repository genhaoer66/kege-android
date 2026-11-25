"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");
const periods = require("../web/data/periods.json");
const {createLookup, getPeriod} = require("../web/data/periods.js");

const lookup = createLookup(periods);

test("teaching units use the five big-period ranges, not source row numbers", async function () {
  assert.deepEqual(lookup.getPeriod("south", 0), {
    unit: 0, section: 1, bigPeriod: 1, label: "第一大节", start: "08:00", end: "09:50"
  });
  assert.equal(lookup.getPeriod("south", 1).start, "08:00");
  assert.equal(lookup.getPeriod("south", 2).end, "12:00");
  assert.equal(lookup.getPeriod("south", 3).start, "10:10");
  assert.equal(lookup.getPeriod("north", 4).start, "14:00");
  assert.equal(lookup.getPeriod("north", 5).end, "15:50");
  assert.equal(lookup.getPeriod("south", 8).start, "19:30");
  assert.equal(lookup.getPeriod("south", 9).end, "21:20");
  assert.equal(lookup.getPeriod("south", 10), null);
  assert.equal(await getPeriod("south", 10), null);
  assert.equal(periods.unitCount, 10);
  assert.equal(periods.scheduleRowCount, 11);
  assert.equal(periods.campuses.south.scheduleRows[0].category, "daily_routine");
  assert.equal(periods.campuses.south.scheduleRows[10].category, "daily_routine");
  assert.equal(lookup.getPeriod("south", -1), null);
  assert.equal(lookup.getPeriod("unknown", 1), null);
});

test("browser query loads periods once from the local JSON asset", async function () {
  const source = fs.readFileSync(path.join(__dirname, "../web/data/periods.js"), "utf8");
  let calls = 0;
  const context = {
    Promise, Object, Number, Array, Error,
    fetch: async function (url, options) {
      calls += 1;
      assert.equal(url, "/data/periods.json");
      assert.equal(options.cache, "no-store");
      return {ok: true, json: async function () { return periods; }};
    }
  };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  const first = await context.KegePeriods.getPeriod("south", 0);
  const second = await context.KegePeriods.getPeriod("north", 10);
  assert.equal(first.start, "08:00");
  assert.equal(second, null);
  assert.equal(calls, 1);
});
