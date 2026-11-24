"use strict";

const assert = require("node:assert/strict");
const {webcrypto} = require("node:crypto");
const {test} = require("node:test");
const {createNativeApi} = require("../web/native/runtime.js");

function challengeRequest() {
  const page = "<input id='execution' value='fixture-execution'><input id='pwdEncryptSalt' value=''><input id='lt' value='fixture-lt'>";
  return async function (options) {
    const url = new URL(options.url);
    if (url.pathname === "/authserver/login" && options.method === "GET") return {status: 200, url: options.url, body: page};
    if (url.pathname === "/authserver/login" && options.method === "POST") return {
      status: 302, url: options.url, headers: {Location: "https://eams.fixture.invalid/eams/ssoLogin.action?ticket=fixture"}, body: ""
    };
    if (url.pathname === "/eams/ssoLogin.action") return {status: 200, url: options.url, body: "ok"};
    if (url.pathname === "/eams/courseTableForStd.action") return {status: 200, url: options.url, body: "bg.form.addInput(form,\"ids\",\"701\");"};
    if (url.pathname === "/eams/courseTableForStd!courseTable.action") return {status: 200, url: options.url, body: "var unitCount = 1;"};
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
  assert.equal(table.body.unit_count, 1);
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
