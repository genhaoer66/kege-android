"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createNativeApi} = require("../web/native/runtime.js");
const {snapshotStatus} = require("../web/data/timetable.js");

const data = {
  updated_ts: 1795478400, updated_at: "2026-11-24 00:00",
  semester_start: "2026-09-07", server_today: "2026-11-28", current_week: 12,
  unit_count: 11, courses: [{name: "合成课程", teachers: "甲、乙", room: "试验室", day: 0, units: [0, 1], weeks: [1, 12], extra: "drop"}]
};

function fixture(handler) {
  let saved = null;
  let writes = 0;
  const calls = [];
  const store = {
    async saveSnapshot(snapshot, stamp, id) {
      assert.equal(stamp, snapshot.updatedAt);
      assert.equal(id, "vps");
      saved = structuredClone(snapshot);
      writes++;
    },
    async loadSnapshot(id) { return id === "vps" ? saved : null; }
  };
  let request = handler || (() => ({status: 200, body: JSON.stringify(data)}));
  const api = createNativeApi({vps: true, store, request: async options => {
    calls.push(options);
    return request(options);
  }});
  return {api, calls, get writes() { return writes; }, set request(fn) { request = fn; }};
}

test("VPS adapts snapshot without changing 0-based units/day, teachers or timestamp", async () => {
  const f = fixture();
  const result = await f.api.handle("/api/timetable");
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    semesterId: "vps", semesterLabel: "VPS 课表", demo: false, stale: false,
    semester_start: data.semester_start, server_today: data.server_today, current_week: 12,
    unit_count: 11, updatedAt: new Date(data.updated_ts * 1000).toISOString(),
    updated_at: new Date(data.updated_ts * 1000).toISOString(), updated_ts: data.updated_ts,
    courses: [{name: "合成课程", teachers: "甲、乙", room: "试验室", day: 0, units: [0, 1], weeks: [1, 12]}]
  });
  assert.deepEqual(f.calls, [{method: "GET", url: "/api/timetable"}]);
  assert.equal(f.writes, 1);
  assert.equal((await f.api.handle("/api/timetable?semesterId=unknown&cached=1")).status, 404);
  assert.equal((await f.api.handle("/api/timetable?semesterId=vps&cached=1")).body.stale, true);
  assert.equal(f.calls.length, 1);
});

test("401, 503, redirects, timeouts and malformed 200 responses retain the snapshot", async () => {
  const f = fixture();
  const fresh = (await f.api.handle("/api/timetable")).body;
  for (const value of [{status: 401}, {status: 503}, {status: 302}, {status: 599},
    {status: 200, body: "<html>"}, {status: 200, body: '{"courses":[]}'},
    {status: 200, body: JSON.stringify({...data, courses: [{...data.courses[0], units: [-1]}]})}, null]) {
    f.request = () => { if (!value) throw new Error("mock timeout"); return value; };
    const cached = await f.api.handle("/api/timetable");
    assert.deepEqual(cached, {status: 200, body: {...fresh, stale: true}});
    assert.match(snapshotStatus(cached.body).label, /正在显示本机缓存/);
    assert.equal(f.writes, 1);
  }
});

test("expired native token keeps cache, or asks for password when no snapshot exists", async () => {
  const expiresAfter = 30 * 86400;
  let now = 0;
  let expires = 0;
  const transport = ({url, method, body}) => {
    if (url === "/api/login") {
      assert.equal(method, "POST");
      assert.deepEqual(JSON.parse(body), {password: "test-input"});
      expires = now + expiresAfter;
      return {status: 200};
    }
    return now < expires ? {status: 200, body: JSON.stringify(data)} : {status: 401};
  };
  const f = fixture(transport);
  assert.deepEqual(await f.api.handle("/api/login", {password: "test-input"}), {status: 200, body: {authenticated: true}});
  now = expiresAfter - 1;
  const fresh = (await f.api.handle("/api/timetable")).body;
  now++;
  assert.deepEqual((await f.api.handle("/api/timetable")).body, {...fresh, stale: true});
  assert.equal(f.writes, 1);
  const noCache = await fixture(transport).api.handle("/api/timetable");
  assert.equal(noCache.status, 401);
  assert.equal(noCache.body.code, "AUTH_REQUIRED");
  assert.equal((await f.api.handle("/api/login", {password: "test-input"})).status, 200);
  assert.equal((await f.api.handle("/api/timetable")).body.stale, false);
});

test("unavailable snapshot is not an empty timetable; a valid empty snapshot is allowed", async () => {
  const f = fixture(() => ({status: 503}));
  const unavailable = await f.api.handle("/api/timetable");
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.courses, undefined);
  assert.equal(f.writes, 0);
  f.request = () => ({status: 200, body: JSON.stringify({...data, courses: []})});
  const empty = await f.api.handle("/api/timetable");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.courses, []);
  assert.equal(f.writes, 1);
});


const exams = {
  updated_ts: data.updated_ts, updated_at: new Date(data.updated_ts * 1000).toISOString(),
  batches: [{label: "Synthetic batch", rows: [{name: "Synthetic exam", kind: "Synthetic kind",
    date: null, start: null, end: null, room: null, status: "pending", extra: "drop"}]}]
};

test("VPS exams use exact GET with no required batch; isolated cache retains valid data", async () => {
  let saved, writes = 0, wire = {status: 200, body: JSON.stringify(exams)};
  const calls = [];
  const api = createNativeApi({vps: true, request: async options => { calls.push(options); return wire; }, store: {
    async saveExams(value) { saved = structuredClone(value); writes++; },
    async loadExams() { return saved; }
  }});
  assert.equal((await api.handle("/api/exams?examBatch=synthetic")).status, 400);
  assert.equal((await api.handle("/api/exams", {}, "POST")).status, 501);
  const fresh = await api.handle("/api/exams");
  assert.deepEqual(calls, [{method: "GET", url: "/api/exams"}]);
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.batches[0].rows[0].extra, undefined);
  wire = {status: 401};
  assert.equal((await api.handle("/api/exams")).body.code, "AUTH_REQUIRED");
  wire = {status: 200, body: JSON.stringify({...exams, batches: []})};
  assert.equal((await api.handle("/api/exams")).body.code, "INVALID_UPSTREAM_DATA");
  wire = {status: 302};
  assert.equal((await api.handle("/api/exams")).status, 502);
  wire = {status: 503};
  assert.deepEqual(await api.handle("/api/exams"), {status: 200, body: {...fresh.body, stale: true}});
  assert.equal(writes, 1);
  saved = null;
  assert.equal((await api.handle("/api/exams")).body.code, "NO_DATA");
  wire = {status: 200, body: JSON.stringify({...exams, batches: [{label: "Synthetic batch", rows: []}]})};
  assert.deepEqual((await api.handle("/api/exams")).body.batches[0].rows, []);
  assert.equal(writes, 2);
});

test("an in-flight exam read cannot repopulate cache after logout", async () => {
  let finish;
  const api = createNativeApi({vps: true, request: () => new Promise(resolve => { finish = resolve; }), store: {
    async saveExams() { assert.fail("late cache write"); }, async clear() {}
  }});
  const pending = api.handle("/api/exams");
  assert.equal((await api.handle("/api/logout", {}, "POST")).status, 200);
  finish({status: 200, body: JSON.stringify(exams)});
  assert.equal((await pending).status, 409);
});


test("public-mode login accepts an empty field and requests both snapshots without JS auth headers", async () => {
  const calls = [];
  const api = createNativeApi({vps: true, request: async options => {
    calls.push(options);
    if (options.url === "/api/login") return {status: 200}; // Native accepted public mode.
    return {status: 200, body: JSON.stringify(options.url === "/api/exams" ? exams : data)};
  }, store: {async saveSnapshot() {}, async saveExams() {}}});
  assert.deepEqual(await api.handle("/api/login", {password: ""}, "POST"),
    {status: 200, body: {authenticated: true}});
  assert.equal((await api.handle("/api/timetable")).status, 200);
  assert.equal((await api.handle("/api/exams")).status, 200);
  assert.deepEqual(calls, [
    {method: "POST", url: "/api/login", body: JSON.stringify({password: ""})},
    {method: "GET", url: "/api/timetable"},
    {method: "GET", url: "/api/exams"}
  ]);
});

test("empty VPS login preserves rejection and native validation failures", async () => {
  const f = fixture(() => ({status: 401}));
  const login = () => f.api.handle("/api/login", {password: ""}, "POST");
  assert.equal((await login()).body.code, "AUTH_REJECTED");
  f.request = () => ({status: 599}); // Native rejected the upstream response.
  const invalid = await login();
  assert.equal(invalid.status, 503);
  assert.equal(invalid.body.code, "OFFLINE");
  for (const password of [null, " ".repeat(1025)]) {
    assert.equal((await f.api.handle("/api/login", {password}, "POST")).status, 400);
  }
  assert.equal(f.calls.length, 2);
});


test("VPS timetable decodes UTF-8 bytes and caches the Chinese course", async () => {
  const f = fixture(() => ({status: 200, body: new TextEncoder().encode(JSON.stringify(data))}));
  const fresh = await f.api.handle("/api/timetable");
  assert.equal(fresh.status, 200);
  const {extra, ...course} = data.courses[0];
  assert.deepEqual(fresh.body.courses, [course]);
  assert.equal(f.writes, 1);
  assert.deepEqual(await f.api.handle("/api/timetable?cached=1"),
    {status: 200, body: {...fresh.body, stale: true}});
});

for (const type of ["Uint8Array", "ArrayBuffer"]) {
  test(`VPS exams decode ${type} and cache the Chinese exam`, async () => {
    const row = {...exams.batches[0].rows[0], name: "\u5408\u6210\u8003\u8bd5"};
    const payload = {...exams, batches: [{label: "\u6a21\u62df\u6279\u6b21", rows: [row]}]};
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let saved;
    const api = createNativeApi({vps: true,
      request: async () => ({status: 200, body: type === "ArrayBuffer" ? bytes.buffer : bytes}),
      store: {async saveExams(value) { saved = structuredClone(value); }}
    });
    const fresh = await api.handle("/api/exams");
    assert.equal(fresh.status, 200);
    const {extra, ...expected} = row;
    assert.deepEqual(fresh.body.batches, [{label: payload.batches[0].label, rows: [expected]}]);
    assert.deepEqual(saved, fresh.body);
  });
}

test("VPS rejects malformed UTF-8 inside otherwise valid JSON without overwriting caches", async () => {
  function corrupt(payload, marker) {
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    bytes[bytes.indexOf(marker)] = 0xff;
    return {status: 200, body: bytes};
  }

  const f = fixture();
  const fresh = await f.api.handle("/api/timetable");
  const badTimetable = corrupt({...data, courses: [{...data.courses[0], name: "~mock"}]}, 0x7e);
  f.request = () => badTimetable;
  assert.deepEqual(await f.api.handle("/api/timetable"), {status: 200, body: {...fresh.body, stale: true}});
  assert.equal(f.writes, 1);
  const noCache = await fixture(() => badTimetable).api.handle("/api/timetable");
  assert.equal(noCache.status, 502);
  assert.equal(noCache.body.code, "INVALID_UPSTREAM_DATA");

  let saved, writes = 0, wire = {status: 200, body: JSON.stringify(exams)};
  const api = createNativeApi({vps: true, request: async () => wire, store: {
    async saveExams(value) { saved = structuredClone(value); writes++; }
  }});
  const freshExams = await api.handle("/api/exams");
  wire = corrupt({...exams, batches: [{...exams.batches[0], label: "~mock"}]}, 0x7e);
  const rejected = await api.handle("/api/exams");
  assert.equal(rejected.status, 502);
  assert.equal(rejected.body.code, "INVALID_UPSTREAM_DATA");
  assert.deepEqual(saved, freshExams.body);
  assert.equal(writes, 1);
});
