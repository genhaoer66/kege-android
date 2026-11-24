"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {NativeApi} = require("../web/native/api.js");
const {SessionError} = require("../web/native/session.js");

function fixtureSession() {
  return {
    clearCredentials: function () { this.cleared = true; },
    async login(user, password) {
      if (user === "fixture-user" && password === "fixture-password") return {needCaptcha: true, challengeId: "challenge-fixture", imageDataUrl: "data:image/png;base64,AA=="};
      throw new SessionError("AUTH_REJECTED", "登录失败");
    },
    async submitCaptcha(id, captcha) {
      if (id !== "challenge-fixture") throw new SessionError("CAPTCHA_EXPIRED", "挑战过期");
      if (captcha === "2468") return {authenticated: true};
      throw new SessionError("CAPTCHA_REJECTED", "验证码错误");
    },
    async timetable() { return {unit_count: 11, courses: []}; }
  };
}

test("health, input validation, login challenge and errors follow JSON contract", async function () {
  const api = new NativeApi({session: fixtureSession(), semesterId: "fixture-term",
    now: function () { return new Date("2026-11-24T08:00:00Z"); }});
  assert.deepEqual(await api.handle("/api/health"), {status: 200, body: {ok: true, mode: "local"}});
  assert.equal((await api.handle("/api/login", {})).body.code, "BAD_REQUEST");
  const challenge = await api.handle("/api/login", {username: "fixture-user", password: "fixture-password"});
  assert.equal(challenge.status, 200);
  assert.equal(challenge.body.needCaptcha, true);
  assert.equal(JSON.stringify(challenge.body).includes("fixture-password"), false);
  assert.equal((await api.handle("/api/timetable")).status, 401);
  assert.deepEqual(await api.handle("/api/login", {challengeId: "challenge-fixture", captcha: "2468"}),
    {status: 200, body: {authenticated: true}});
  const table = await api.handle("/api/timetable", null, "GET");
  assert.equal(table.body.demo, false);
  assert.equal(table.body.current_week, null);
  assert.equal(table.body.updatedAt, "2026-11-24T08:00:00.000Z");
  assert.equal((await api.handle("/api/exams", null, "GET")).body.code, "UNSUPPORTED");
});

test("settings default off, enforce six hours and clear locally on logout", async function () {
  const session = fixtureSession();
  let stored = null;
  let transportCleared = false;
  const api = new NativeApi({session, clearTransport: async function () { transportCleared = true; }, store: {
    async clear() { this.wasCleared = true; },
    async getSettings() { return stored; },
    async setSettings(value) { stored = value; }
  }});
  assert.deepEqual((await api.handle("/api/settings", null, "GET")).body,
    {backgroundRefresh: false, refreshIntervalHours: 6, campus: "south"});
  assert.equal((await api.handle("/api/settings", {refreshIntervalHours: 1})).body.code, "BAD_REQUEST");
  assert.equal((await api.handle("/api/settings", {campus: "east"})).body.code, "BAD_REQUEST");
  assert.deepEqual((await api.handle("/api/settings", {backgroundRefresh: true, refreshIntervalHours: 12, campus: "north"})).body,
    {backgroundRefresh: true, refreshIntervalHours: 12, campus: "north"});
  assert.deepEqual((await api.handle("/api/settings", null, "GET")).body, stored);
  const result = await api.handle("/api/logout", {});
  assert.deepEqual(result, {status: 200, body: {ok: true}});
  assert.equal(session.cleared, true);
  assert.equal(transportCleared, true);
});

test("logout does not claim success when transport clearing is unavailable", async function () {
  const api = new NativeApi({session: fixtureSession(), store: {async clear() {}}});
  assert.deepEqual(await api.handle("/api/logout", {}), {
    status: 500, body: {code: "LOCAL_IO", error: "本机凭据或会话清理未配置"}
  });
});


test("credentials persist only after captcha success and snapshots fall back as stale", async function () {
  const session = fixtureSession();
  let credentials = null;
  let snapshot = null;
  let failTimetable = false;
  const api = new NativeApi({session, semesterId: "fixture-term", semesterStart: null, currentWeek: null,
    now: function () { return new Date("2026-11-24T08:00:00Z"); }, store: {
      async saveCredentials(username, password) { credentials = {username, password}; },
      async saveSnapshot(value) { snapshot = value; },
      async loadSnapshot() { return snapshot && Object.assign({}, snapshot, {stale: true}); },
      async clear() { credentials = null; snapshot = null; }
    }, clearTransport: async function () {}});

  const challenge = await api.handle("/api/login", {username: "fixture-user", password: "fixture-password"});
  assert.equal(challenge.body.needCaptcha, true);
  assert.equal(credentials, null);
  const success = await api.handle("/api/login", {challengeId: "challenge-fixture", captcha: "2468"});
  assert.equal(success.body.authenticated, true);
  assert.deepEqual(credentials, {username: "fixture-user", password: "fixture-password"});

  const table = await api.handle("/api/timetable", null, "GET");
  assert.equal(table.body.stale, false);
  assert.equal(table.body.semester_start, null);
  assert.ok(snapshot);
  session.timetable = async function () {
    failTimetable = true;
    throw new SessionError("OFFLINE", "offline fixture");
  };
  const fallback = await api.handle("/api/timetable", null, "GET");
  assert.equal(failTimetable, true);
  assert.equal(fallback.status, 200);
  assert.equal(fallback.body.stale, true);
});

test("unknown semester identifier is never sent upstream", async function () {
  const session = fixtureSession();
  let requested = false;
  session.timetable = async function () { requested = true; throw new Error("must not run"); };
  const api = new NativeApi({session});
  api.authenticated = true;
  const result = await api.handle("/api/timetable", null, "GET");
  assert.equal(result.body.code, "UNSUPPORTED");
  assert.equal(requested, false);
});
