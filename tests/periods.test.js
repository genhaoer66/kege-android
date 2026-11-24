"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");
const periods = require("../web/data/periods.json");
const {createLookup, getPeriod} = require("../web/data/periods.js");

const lookup = createLookup(periods);

test("campus and one-based section lookup follows each campus and keeps a point event", async function () {
  assert.equal(lookup.getPeriod("south", 1).start, "06:00");
  assert.equal(lookup.getPeriod("south", 1).end, "06:20");
  assert.equal(lookup.getPeriod("south", 6).seasonTimes.winter.start, "12:00");
  assert.equal(lookup.getPeriod("north", 6).seasonTimes.summer.start, "12:30");
  assert.equal(lookup.getPeriod("north", 6).start, "12:00");
  assert.equal(lookup.getPeriod("north", 6).end, "13:40");
  assert.equal((await getPeriod("south", 11)).end, null);
  assert.equal(lookup.getPeriod("south", 0), null);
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
  const first = await context.KegePeriods.getPeriod("south", 1);
  const second = await context.KegePeriods.getPeriod("north", 11);
  assert.equal(first.start, "06:00");
  assert.equal(second.end, null);
  assert.equal(calls, 1);
});
