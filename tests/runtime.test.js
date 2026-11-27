"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {webcrypto} = require("node:crypto");
const {test} = require("node:test");
const {createNativeApi} = require("../web/native/runtime.js");

const fixture = name => fs.readFileSync(path.join(__dirname, "../contract/fixtures", name), "utf8");

function challengeRequest(timetable = () => fixture("preview.js")) {
  const page = "<input id='execution' value='fixture-execution'><input id='pwdEncryptSalt' value=''><input id='lt' value='fixture-lt'>";
  return async function (options) {
    const url = new URL(options.url);
    if (url.pathname === "/authserver/login" && options.method === "GET") return {status: 200, url: options.url, body: page};
    if (url.pathname === "/authserver/login" && options.method === "POST") return {
      status: 302, url: options.url, headers: {Location: "https://eams.fixture.invalid/eams/ssoLogin.action?ticket=fixture"}, body: ""
    };
    if (url.pathname === "/eams/ssoLogin.action") return {status: 200, url: options.url, body: "ok"};
    if (url.pathname === "/eams/courseTableForStd.action") return {status: 200, url: options.url, body: "bg.form.addInput(form,\"ids\",\"701\");"};
    if (url.pathname === "/eams/courseTableForStd!courseTable.action") return {status: 200, url: options.url, body: timetable()};
    throw new Error("unexpected runtime request");
  };
}

test("runtime wires one injected transport into session and NativeApi", async function () {
  const api = createNativeApi({authBase: "https://auth.fixture.invalid/authserver",
    eamsBase: "https://eams.fixture.invalid/eams", request: challengeRequest(),
    crypto: webcrypto, minIntervalMs: 0, semesterId: "fixture-term",
    store: {async clear() {}, async setSettings() {}}});
  const result = await api.handle("/api/login", {username: "fixture-user", password: "fixture-password"});
  assert.equal(result.status, 200);
  assert.equal(result.body.authenticated, true);
  const table = await api.handle("/api/timetable", null, "GET");
  assert.equal(table.status, 200);
  assert.equal(table.body.unit_count, 10);
  assert.ok(table.body.courses.length > 0);
});

test("runtime refuses missing upstream configuration", function () {
  assert.throws(function () { createNativeApi({request: async function () {}}); }, /authBase and eamsBase/);
});

test("runtime keeps the T-04 manual probe isolated from automatic restoration", async function () {
  let requests = 0;
  let credentialReads = 0;
  const api = createNativeApi({authBase: "https://auth.fixture.invalid/authserver",
    eamsBase: "https://eams.fixture.invalid/eams", autoRestore: false, semesterId: "fixture-term",
    request: async function () { requests += 1; throw new Error("must not request upstream"); },
    store: {loadCredentials() { credentialReads += 1; return {username: "fixture-user", password: "fixture-password"}; }} });
  const result = await api.handle("/api/timetable", null, "GET");
  assert.equal(result.body.code, "AUTH_REQUIRED");
  assert.equal(requests, 0);
  assert.equal(credentialReads, 0);
});

test("runtime rejects ambiguous HTTP 200 as a failed refresh, never a fresh empty snapshot", async function () {
  const invalidBodies = [
    "<html><form><input name='username'></form></html>",
    "<html><h1>fixture error page</h1></html>",
    fixture("empty.js"),
    "var unitCount = 10; var activity = new TaskActivity('unrecognized fields');",
    "var unitCount = 0;" + fixture("preview.js")
  ];
  for (const body of invalidBodies) {
    let saved = 0;
    const requests = [];
    const transport = challengeRequest(() => body);
    const api = createNativeApi({authBase: "https://auth.fixture.invalid/authserver",
      eamsBase: "https://eams.fixture.invalid/eams", request(options) {
        requests.push([options.method, new URL(options.url).pathname]);
        return transport(options);
      }, crypto: webcrypto, minIntervalMs: 0, semesterId: "fixture-term",
      store: {async saveSnapshot() { saved += 1; }}});
    assert.equal((await api.handle("/api/login", {username: "fixture-user", password: "fixture-password"})).status, 200);
    const priorRequests = requests.length;
    const response = await api.handle("/api/timetable", null, "GET");
    assert.equal(response.status, 502);
    assert.equal(response.body.code, "INVALID_UPSTREAM_DATA");
    assert.ok(!Object.hasOwn(response.body, "courses"));
    assert.equal(saved, 0);
    assert.deepEqual(requests.slice(priorRequests), [
      ["GET", "/eams/courseTableForStd.action"], ["POST", "/eams/courseTableForStd!courseTable.action"]
    ]);
  }
});

test("runtime preserves the previous snapshot and original update time after an unrecognized response", async function () {
  let snapshot;
  let saves = 0;
  let body = fixture("preview.js");
  const api = createNativeApi({authBase: "https://auth.fixture.invalid/authserver",
    eamsBase: "https://eams.fixture.invalid/eams", request: challengeRequest(() => body),
    crypto: webcrypto, minIntervalMs: 0, semesterId: "fixture-term",
    store: {async saveSnapshot(value) { saves += 1; snapshot = value; }, async loadSnapshot() { return snapshot; }}});
  assert.equal((await api.handle("/api/login", {username: "fixture-user", password: "fixture-password"})).status, 200);
  const first = await api.handle("/api/timetable", null, "GET");
  assert.equal(first.body.stale, false);
  assert.ok(first.body.courses.length > 0);
  body = "<html><h1>fixture maintenance</h1></html>";
  const fallback = await api.handle("/api/timetable", null, "GET");
  assert.equal(fallback.status, 200);
  assert.deepEqual(fallback.body, {...first.body, stale: true});
  assert.equal(saves, 1);
});
