"use strict";

const assert = require("node:assert/strict");
const {createServer} = require("node:http");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {NativeApi} = require("../web/native/api.js");
const {createMockExamQuery} = require("../web/native/exam_query_mock.js");

// 完全虚构的表单值与选项容器，不代表真实教务动态选择器的实现。
const original = readFileSync(join(__dirname, "../contract/fixtures/exams_synthetic.html"), "utf8");
const emptyTable = original.slice(0, original.indexOf("<tbody>")) + "<tbody></tbody></table></html>";
const entryPath = "/eams/stdExamTable.action";
const loginPath = "/authserver/login";
const pageOptions = {
  project: "fixture-project-9", currentSemester: "fixture-semester-z",
  semesters: [{value: "fixture-semester-z", label: "示例上学期"}, {value: "fixture-semester-k", label: "示例下学期"}],
  batches: [{value: "fixture-batch-h", label: "重修考试"}, {value: "fixture-batch-a", label: "期末考试"}]
};
const pairs = new Set(["fixture-semester-z", "fixture-semester-k"]);
const filters = new Set(["fixture-batch-h", "fixture-batch-a"]);
function record(data) { return '<script type="application/json" id="mock-exam-context">' + JSON.stringify(data) + '</script>'; }
function decode(html, key) {
  const match = /<script type="application\/json" id="mock-exam-context">([^<]*)<\/script>/.exec(html);
  return match ? JSON.parse(match[1])[key] : null;
}
function form(term = "fixture-semester-z", batch = "fixture-batch-a") {
  return {"semester.id": term, "examBatch.id": batch, "project.id": "fixture-project-9"};
}
const opts = "/api/exams/options";
const query = (term = "mock-term-1", batch = "final") => `/api/exams?semesterId=${term}&examBatch=${batch}`;

async function setup(t, extras = {}) {
  const log = [];
  const cfg = {mode: "ok", options: pageOptions};
  let release;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const whenPost = req.method === "POST";
    const values = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
    log.push({method: req.method, path, values});
    function reply(status, body, headers) {
      res.writeHead(status, Object.assign({"Content-Type": "text/html; charset=utf-8"}, headers));
      res.end(body);
    }
    if (path !== entryPath) return reply(404, "意外的测试请求");
    if (whenPost && (!pairs.has(values["semester.id"]) || !filters.has(values["examBatch.id"]) ||
        values["project.id"] !== cfg.options.project || Object.keys(values).length !== 3 ||
        req.headers["content-type"] !== "application/x-www-form-urlencoded")) return reply(400, "非页面提供的表单");
    if (cfg.mode === "login-302") return reply(302, "", {Location: loginPath + "?service=fixture"});
    if (cfg.mode === "login-200") return reply(200, '<form><input type="password"></form>');
    if (cfg.mode === "auth-401") return reply(401, "");
    if (cfg.mode === "other-302") return reply(302, "", {Location: "/fixture/unexpected"});
    if (cfg.mode === "forbidden") return reply(403, "");
    if (cfg.mode === "error-503") return reply(503, "");
    if (cfg.mode === "rate-429") return reply(429, "");
    if (cfg.mode === "rate-200") return reply(200, "<p>请不要过快点击</p>");
    if (!whenPost) return reply(200, record({options: cfg.options}));
    if (cfg.mode === "hold") {
      await new Promise(resolve => { release = resolve; });
    }
    const echo = cfg.mode === "wrong-scope" ? Object.assign({}, values, {"project.id": "wrong-fixture-project"}) : values;
    const marker = record({selected: echo});
    if (cfg.mode === "wrong-type") return reply(200, marker + emptyTable, {"Content-Type": "text/plain"});
    if (cfg.mode === "bad-table") return reply(200, marker + "<p>虚构未知结构</p>");
    if (cfg.mode === "no-scope") return reply(200, emptyTable);
    const rows = values["semester.id"] === "fixture-semester-k" && values["examBatch.id"] === "fixture-batch-h" ? emptyTable : original;
    return reply(200, marker + rows);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    if (release) release();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const settings = {
    authBase: base + "/authserver", eamsBase: base + "/eams",
    decodeOptions: html => decode(html, "options"), decodeSelected: html => decode(html, "selected"),
    now: () => new Date("2031-04-08T02:05:00Z"),
    request: async ({url, ...request}) => {
      assert.equal(new URL(url).origin, base);
      assert.equal(request.redirect, "manual");
      const response = await fetch(url, request);
      return {status: response.status, url: response.url, headers: Object.fromEntries(response.headers), body: await response.text()};
    }
  };
  let restores = 0;
  const api = new NativeApi({examQuery: createMockExamQuery(Object.assign({}, settings, extras)),
    session: {async login() { return {authenticated: true}; }, async restoreSession() { restores += 1; throw Error("unexpected auto login"); }},
    clearTransport: async () => {}, store: {async clear() {}, async loadCredentials() { throw Error("unexpected credential read"); }}});
  return {api, cfg, log, settings, restored: () => restores, release: () => { assert.ok(release); release(); }};
}
function authenticate(api) { return api.handle("/api/login", {username: "fixture-user", password: "fixture-password"}); }

function expectFailure(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.body.code, code);
  assert.equal(Object.prototype.hasOwnProperty.call(result.body, "rows"), false);
}

test("network app API defaults to unimplemented without any mock injection", async () => {
  const api = new NativeApi({session: {}});
  expectFailure(await api.handle(opts), 501, "not_implemented");
  expectFailure(await api.handle(query()), 501, "not_implemented");
});

test("loopback options and four combinations use page-provided values rather than app IDs", async t => {
  const {api, log, restored} = await setup(t);
  expectFailure(await api.handle(opts), 401, "AUTH_REQUIRED");
  assert.equal(restored(), 0);
  assert.equal(log.length, 0);
  await authenticate(api);
  assert.deepEqual(await api.handle(opts), {status: 200, body: {mock: true, currentId: "mock-term-1", semesters: [
    {id: "mock-term-1", label: "示例上学期"}, {id: "mock-term-2", label: "示例下学期"}
  ]}});
  const outcomes = await Promise.all([api.handle(query()), api.handle(query("mock-term-1", "retake")),
    api.handle(query("mock-term-2", "final")), api.handle(query("mock-term-2", "retake"))]);
  assert.deepEqual(outcomes.map(x => [x.status, x.body.rows.length]), [[200, 3], [200, 3], [200, 3], [200, 0]]);
  assert.equal(outcomes[1].body.examBatch, "retake");
  assert.ok(outcomes[1].body.rows.every(row => row.kind === "期末考试"));
  assert.doesNotMatch(JSON.stringify(outcomes), /fixture-semester|fixture-batch|fixture-project|FIXTURE-A|座位/);
  assert.deepEqual(log.map(r => r.path), Array(5).fill(entryPath));
  assert.equal(log[0].method, "GET");
  const posted = log.slice(1).map(r => { assert.equal(r.method, "POST"); return r.values; });
  for (const term of pairs) for (const batch of filters) assert.ok(posted.some(row => JSON.stringify(row) === JSON.stringify(form(term, batch))));
});

test("malformed requests or ambiguous option mappings never issue a query", async t => {
  const {api, cfg, log} = await setup(t);
  await authenticate(api);
  expectFailure(await api.handle(query()), 409, "EXAM_CONTEXT_CHANGED");
  expectFailure(await api.handle(opts + "?semesterId=mock-term-1"), 400, "BAD_REQUEST");
  assert.equal(log.length, 0);
  cfg.options = {...pageOptions, batches: [pageOptions.batches[0], pageOptions.batches[0]]};
  expectFailure(await api.handle(opts), 502, "INVALID_UPSTREAM_DATA");
  expectFailure(await api.handle(query()), 409, "EXAM_CONTEXT_CHANGED");
  cfg.options = pageOptions;
  assert.equal((await api.handle(opts)).status, 200);
  for (const url of [query("mock-term-999", "retake"), query("fixture-semester-k", "retake"), query() + "&examBatch=retake",
    query() + "&project.id=unsafe", query("mock-term-1", "unsupported")]) expectFailure(await api.handle(url), 400, "BAD_REQUEST");
  assert.deepEqual(log.map(r => r.method), ["GET", "GET"]);
});

test("unknown results, mismatched scope, forbidden and errors are not empty successes", async t => {
  const {api, cfg, log} = await setup(t);
  await authenticate(api);
  await api.handle(opts);
  for (const [mode, status, error] of [["bad-table", 502, "INVALID_UPSTREAM_DATA"], ["wrong-scope", 502, "INVALID_UPSTREAM_DATA"],
    ["no-scope", 502, "INVALID_UPSTREAM_DATA"], ["wrong-type", 502, "INVALID_UPSTREAM_DATA"],
    ["other-302", 502, "UPSTREAM_FAILED"], ["error-503", 502, "UPSTREAM_FAILED"], ["forbidden", 403, "ACCESS_DENIED"]]) {
    cfg.mode = mode;
    expectFailure(await api.handle(query()), status, error);
  }
  assert.equal(log.length, 8);
  assert.ok(log.every(r => r.path === entryPath));
});

test("login loss in each mock shape ends the query without auto-login or redirect follow", async t => {
  const {api, cfg, log, restored} = await setup(t);
  for (const mode of ["login-302", "login-200", "auth-401"]) {
    cfg.mode = "ok";
    await authenticate(api);
    assert.equal((await api.handle(opts)).status, 200);
    cfg.mode = mode;
    expectFailure(await api.handle(query()), 401, "AUTH_REQUIRED");
    expectFailure(await api.handle(query()), 401, "AUTH_REQUIRED");
  }
  assert.equal(restored(), 0);
  assert.equal(log.length, 6);
  assert.ok(log.every(r => r.path === entryPath));
});

test("rate warning ends each round instead of retrying or resubmitting prior scope", async t => {
  const {api, cfg, log} = await setup(t);
  await authenticate(api);
  for (const mode of ["rate-200", "rate-429"]) {
    cfg.mode = "ok";
    assert.equal((await api.handle(opts)).status, 200);
    cfg.mode = mode;
    expectFailure(await api.handle(query()), 429, "RATE_LIMITED");
    expectFailure(await api.handle(query()), 409, "EXAM_CONTEXT_CHANGED");
  }
  assert.deepEqual(log.map(r => r.method), ["GET", "POST", "GET", "POST"]);
});

test("logout invalidates an in-flight response before it can expose results", async t => {
  const {api, cfg, log, release} = await setup(t);
  await authenticate(api);
  await api.handle(opts);
  cfg.mode = "hold";
  const pending = api.handle(query());
  for (let attempt = 0; log.length < 2 && attempt < 100; attempt += 1) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(log.length, 2);
  assert.equal((await api.handle("/api/logout", {}, "POST")).status, 200);
  release();
  expectFailure(await pending, 409, "EXAM_CONTEXT_CHANGED");
  expectFailure(await api.handle(opts), 401, "AUTH_REQUIRED");
});

test("exam mock transport rejects non-loopback configuration and leaks no transport error detail", async t => {
  const {api, settings} = await setup(t, {request: async () => { throw new Error("internal fixture details"); }});
  for (const eamsBase of ["https://outside.fixture.invalid/eams", "http://localhost:1234/eams",
    "http://127.0.0.1/eams", "http://name@127.0.0.1:1234/eams", "http://127.0.0.1:1234/eams/other"]) {
    assert.throws(() => createMockExamQuery({...settings, eamsBase}), /loopback/);
  }
  await authenticate(api);
  const result = await api.handle(opts);
  expectFailure(result, 502, "UPSTREAM_FAILED");
  assert.doesNotMatch(result.body.error, /fixture details/);
});
