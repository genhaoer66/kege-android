"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {webcrypto} = require("node:crypto");
const {test} = require("node:test");
const {SessionClient, SessionError} = require("../web/native/session.js");
const {NativeApi} = require("../web/native/api.js");

const authBase = "https://auth.fixture.invalid/authserver";
const eamsBase = "https://eams.fixture.invalid/eams";
const loginPage = "<form><input id=\"execution\" value=\"fixture-execution\"><input id=\"pwdEncryptSalt\" value=\"fixture-salt-16x\"><input id=\"lt\" value=\"fixture-lt\"></form>";
const idsPage = "bg.form.addInput(form,\"ids\",\"701\");";
const timetable = fs.readFileSync(path.join(__dirname, "../contract/fixtures/preview.js"), "utf8");

function mockSchool(initialState) {
  const state = {eams: initialState === "cookie", cas: initialState === "sso"};
  const calls = [];
  async function request(options) {
    const url = new URL(options.url);
    calls.push({method: options.method, url: options.url, body: options.body || ""});
    if (url.hostname === "eams.fixture.invalid" && url.pathname.endsWith("/courseTableForStd.action")) {
      if (state.eams) return {status: 200, url: options.url, body: idsPage};
      return {status: 302, url: options.url, headers: {Location: authBase + "/login?service=" + encodeURIComponent(eamsBase + "/ssoLogin.action")}, body: ""};
    }
    if (url.hostname === "auth.fixture.invalid" && url.pathname.endsWith("/login") && options.method === "GET") {
      if (state.cas) {
        const service = url.searchParams.get("service");
        return {status: 302, url: options.url,
          headers: {Location: service + "?ticket=fixture-ticket"}, body: ""};
      }
      return {status: 200, url: options.url, body: loginPage};
    }
    if (url.hostname === "auth.fixture.invalid" && url.pathname.endsWith("/login") && options.method === "POST") {
      state.cas = true;
      return {status: 302, url: options.url,
        headers: {Location: eamsBase + "/ssoLogin.action?ticket=fixture-ticket"}, body: ""};
    }
    if (url.hostname === "eams.fixture.invalid" && url.pathname.endsWith("/ssoLogin.action")) {
      if (!state.cas) return {status: 401, url: options.url, body: ""};
      state.eams = true;
      return {status: 200, url: options.url, body: "fixture SSO accepted"};
    }
    if (url.hostname === "eams.fixture.invalid" && url.pathname.endsWith("/courseTableForStd!courseTable.action")) {
      if (!state.eams) return {status: 401, url: options.url, body: ""};
      return {status: 200, url: options.url, body: timetable};
    }
    throw new Error("unexpected mock route " + url.pathname);
  }
  const session = new SessionClient({authBase, eamsBase, request, minIntervalMs: 0, crypto: webcrypto});
  return {state, calls, request, session};
}

test("restore reuses a valid EAMS cookie before trying CAS or credentials", async function () {
  const mock = mockSchool("cookie");
  const restored = await mock.session.restoreSession({username: "fixture-user", password: "fixture-password"});
  assert.deepEqual(restored, {authenticated: true, restoredBy: "cookie"});
  const result = await mock.session.timetable("fixture-term");
  assert.equal(result.unit_count, 10);
  assert.equal(mock.calls.filter((call) => call.url.includes("/authserver/login")).length, 0);
});

test("restore uses silent SSO after EAMS cookie expires and before credentials", async function () {
  const mock = mockSchool("sso");
  const restored = await mock.session.restoreSession({username: "fixture-user", password: "fixture-password"});
  assert.deepEqual(restored, {authenticated: true, restoredBy: "sso"});
  const result = await mock.session.timetable("fixture-term");
  assert.equal(result.unit_count, 10);
  assert.equal(mock.calls.filter((call) => call.method === "POST" && call.url.includes("/authserver/login")).length, 0);
  assert.ok(mock.calls.some((call) => call.url.includes("/ssoLogin.action?ticket=fixture-ticket")));
});

test("restore falls back to saved credentials only after cookie and silent SSO fail", async function () {
  const mock = mockSchool("none");
  const restored = await mock.session.restoreSession({username: "fixture-user", password: "fixture-password"});
  assert.deepEqual(restored, {authenticated: true, restoredBy: "credentials"});
  const result = await mock.session.timetable("fixture-term");
  assert.equal(result.unit_count, 10);
  assert.equal(mock.calls.filter((call) => call.method === "POST" && call.url.includes("/authserver/login")).length, 1);
  const post = mock.calls.find((call) => call.method === "POST" && call.url.includes("/authserver/login"));
  assert.doesNotMatch(post.body, /fixture-password/);
});

test("a rate-limit response aborts the whole recovery round", async function () {
  const calls = [];
  const client = new SessionClient({authBase, eamsBase, minIntervalMs: 0, request: async function (options) {
    calls.push(options.url);
    return {status: 429, url: options.url, body: "please wait"};
  }});
  await assert.rejects(client.restoreSession({username: "fixture-user", password: "fixture-password"}),
    (error) => error instanceof SessionError && error.code === "RATE_LIMITED");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes("courseTableForStd.action"));
});

test("same-host concurrent requests are serialized by the minimum interval", async function () {
  let now = 0;
  const starts = [];
  const waits = [];
  const client = new SessionClient({authBase, eamsBase, minIntervalMs: 3000,
    now: () => now, sleep: async function (ms) { waits.push(ms); now += ms; },
    request: async function (options) { starts.push(now); return {status: 200, url: options.url, body: "ok"}; }});
  await Promise.all([client._request("GET", authBase + "/one"), client._request("GET", authBase + "/two")]);
  assert.deepEqual(starts, [0, 3000]);
  assert.deepEqual(waits, [3000]);
});

test("NativeApi loads saved credentials for recovery and forwards a manual captcha challenge", async function () {
  let loads = 0;
  let stored = null;
  const session = {
    async restoreSession(loadCredentials) {
      assert.deepEqual(await loadCredentials(), {username: "fixture-user", password: "fixture-password"});
      return {needCaptcha: true, restoredBy: "credentials", challengeId: "fixture-challenge", imageDataUrl: "data:image/png;base64,AA=="};
    },
    async submitCaptcha(id, value) { assert.equal(id, "fixture-challenge"); assert.equal(value, "2468"); return {authenticated: true}; },
    async timetable() { return {unit_count: 10, courses: []}; },
    clearCredentials() {}
  };
  const api = new NativeApi({session, semesterId: "fixture-term", store: {
    loadCredentials() { loads += 1; return {username: "fixture-user", password: "fixture-password"}; },
    async saveCredentials(username, password) { stored = {username, password}; }
  }});
  const challenge = await api.handle("/api/timetable", null, "GET");
  assert.equal(challenge.status, 401);
  assert.equal(challenge.body.code, "AUTH_REQUIRED");
  assert.equal(challenge.body.needCaptcha, true);
  assert.equal(challenge.body.challengeId, "fixture-challenge");
  assert.equal(JSON.stringify(challenge.body).includes("fixture-password"), false);
  const success = await api.handle("/api/login", {challengeId: "fixture-challenge", captcha: "2468"});
  assert.equal(success.status, 200);
  assert.deepEqual(stored, {username: "fixture-user", password: "fixture-password"});
  assert.equal(loads, 1);
});

test("T-04 probe can explicitly bypass all automatic restoration", async function () {
  let loads = 0;
  let network = 0;
  const api = new NativeApi({semesterId: "fixture-term", autoRestore: false,
    session: {async restoreSession() { network += 1; return {authenticated: true}; }},
    store: {loadCredentials() { loads += 1; return null; }}});
  const result = await api.handle("/api/timetable", null, "GET");
  assert.equal(result.status, 401);
  assert.equal(result.body.code, "AUTH_REQUIRED");
  assert.equal(loads, 0);
  assert.equal(network, 0);
});

test("a valid Cookie restoration does not even load saved credentials", async function () {
  const mock = mockSchool("cookie");
  let loads = 0;
  const api = new NativeApi({session: mock.session, semesterId: "fixture-term", store: {
    loadCredentials() { loads += 1; return {username: "fixture-user", password: "fixture-password"}; }
  }});
  const result = await api.handle("/api/timetable", null, "GET");
  assert.equal(result.status, 200);
  assert.equal(loads, 0);
});
