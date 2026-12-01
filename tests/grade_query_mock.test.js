"use strict";

// 用虚构学期和现有 golden 验证两段回环查询，不接入应用路由。
const assert = require("node:assert/strict");
const {createServer} = require("node:http");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {createMockGradeQuery} = require("../web/native/grade_query_mock.js");
const {grades} = require("../contract/golden/grades_synthetic.json");

const source = readFileSync(join(__dirname, "../contract/fixtures/grades_synthetic.html"), "utf8");
const tableStart = source.split("<tbody>")[0] + "<tbody>";
const gradeRows = Array.from(source.matchAll(/<tr><td>2032-[^\n]+<\/tr>/g), match => match[0]);
const table = (rows = []) => tableStart + rows.join("\n") + "</tbody></table></body></html>";
const marker = fields => '<script type="application/json" id="mock-grade-scope">' + JSON.stringify(fields) + "</script>";
const ENTRY = "/eams/teach/grade/course/person.action";
const SEARCH = "/eams/teach/grade/course/person!search.action";
const STAMP = 12345;
const fixture = {
  project: "9901", projectType: "",
  terms: [
    {id: "mock-grade-early", value: "990011", label: "2032-2033 1"},
    {id: "mock-grade-late", value: "990034", label: "2032-2033 2"},
    {id: "mock-grade-empty", value: "990057", label: "2033-2034 1"}
  ]
};
const [early, late, empty] = fixture.terms;
const postFields = term => ({"project.id": fixture.project, "semester.id": term.value});
const getScope = term => ({semesterId: term.value, projectType: fixture.projectType});
const getFields = term => ({...getScope(term), _: String(STAMP)});
const rowsFor = term => term === early ? gradeRows.slice(0, 1) : term === late ? gradeRows.slice(1) : [];

async function setup(t, override = () => {}) {
  const log = [];
  const server = createServer(async (req, res) => {
    // Each fixture owns a short-lived port; never pool its sockets in global fetch.
    // Otherwise teardown can race reuse of a socket that Undici still sees as idle.
    res.setHeader("Connection", "close");
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const isPost = req.method === "POST";
    const fields = Object.fromEntries(new URLSearchParams(isPost ? Buffer.concat(chunks).toString() : url.search));
    const request = {method: req.method, path: url.pathname, fields};
    log.push(request);
    const term = fixture.terms.find(item => item.value === fields[isPost ? "semester.id" : "semesterId"]);
    const html = term && (isPost ? marker(postFields(term)) : marker(getScope(term)) + table(rowsFor(term)));
    const reply = (body = html, status = 200, headers = {}) => {
      res.writeHead(status, {"Content-Type": "text/html; charset=utf-8", ...headers});
      res.end(body);
    };
    if (!term || (isPost ? url.pathname !== ENTRY : req.method !== "GET" || url.pathname !== SEARCH)) {
      reply("意外的模拟请求", 400);
    } else if (!override(request, reply, res)) {
      reply();
    }
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {client: createMockGradeQuery(base, fixture, () => STAMP), log};
}

test("grade query uses the fixture value in both hops and isolates populated and empty terms", async t => {
  const {client, log} = await setup(t);
  for (const [term, rows] of [[early, grades.slice(0, 1)], [late, grades.slice(1)], [empty, []], [early, grades.slice(0, 1)]]) {
    assert.deepEqual(await client.query(term.id), {mock: true, semesterId: term.id, rows});
  }
  assert.deepEqual(log, [early, late, empty, early].flatMap(term => [
    {method: "POST", path: ENTRY, fields: postFields(term)},
    {method: "GET", path: SEARCH, fields: getFields(term)}
  ]));
  await assert.rejects(client.query(early.value), {code: "BAD_REQUEST"});
  assert.equal(log.length, 8);
});

const invalid = "INVALID_UPSTREAM_DATA";
const cases = [
  ["wrong entry scope", "POST", invalid, marker(postFields(late))],
  ["scope buried in a comment", "POST", invalid, `<!--${marker(postFields(early))}-->`],
  ["wrong result scope on an empty table", "GET", invalid, marker(getScope(late)) + table()],
  ["missing result scope", "GET", invalid, table()],
  ["duplicate result scope", "GET", invalid, marker(getScope(early)).repeat(2) + table()],
  ["foreign term mixed into results", "GET", invalid, marker(getScope(early)) + table(gradeRows)],
  ["unknown table headings", "GET", invalid, marker(getScope(early)) + table().replace("<th>最终</th>", "<th>其他</th>")],
  ["unexpected content type", "GET", invalid, marker(getScope(early)) + table(), 200, {"Content-Type": "text/plain"}],
  ["login HTML", "GET", "AUTH_REQUIRED", '<form><input type="password"></form>'],
  ["401", "POST", "AUTH_REQUIRED", "", 401],
  ["login redirect", "GET", "AUTH_REQUIRED", "", 302, {Location: "/authserver/login?service=fixture"}],
  ["other redirect", "POST", "UPSTREAM_FAILED", "", 307, {Location: "/fixture/unexpected"}],
  ["403", "GET", "ACCESS_DENIED", "", 403],
  ["429", "POST", "RATE_LIMITED", "", 429],
  ["rate notice", "GET", "RATE_LIMITED", marker(getScope(early)) + table() + "<p>请不要过快点击</p>"],
  ["503", "POST", "UPSTREAM_FAILED", "", 503]
];
for (const [label, method, code, body, status, headers] of cases) {
  test(`grade query rejects ${label} without fallback, retry or redirect`, async t => {
    const {client, log} = await setup(t, (request, reply) => {
      if (request.method !== method) return false;
      reply(body, status, headers);
      return true;
    });
    await assert.rejects(client.query(early.id), {code});
    assert.deepEqual(log.map(request => request.path), method === "POST" ? [ENTRY] : [ENTRY, SEARCH]);
  });
}

test("grade query rejects oversized chunked responses before parsing", async t => {
  const {client} = await setup(t, (request, reply, res) => {
    if (request.method !== "GET") return false;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const chunk = "x".repeat(1024 * 1024);
    res.write(chunk);
    res.write(chunk);
    res.end("x");
    return true;
  });
  await assert.rejects(client.query(early.id), {code: invalid});
});

for (const mode of ["replace", "clear"]) {
  test(`grade query ${mode} invalidates an in-flight result`, {timeout: 5000}, async t => {
    let reached;
    const started = new Promise(resolve => { reached = resolve; });
    const {client, log} = await setup(t, ({method, fields}, reply) => {
      if (method !== "GET" || fields.semesterId !== early.value) return false;
      reached(reply);
      return true;
    });
    const stale = assert.rejects(client.query(early.id), {code: "GRADE_CONTEXT_CHANGED"});
    const replyOld = await started;
    if (mode === "replace") {
      assert.deepEqual((await client.query(late.id)).rows, grades.slice(1));
    } else {
      client.clear();
    }
    replyOld();
    await stale;
    assert.deepEqual(log.map(request => request.path), mode === "replace" ? [ENTRY, SEARCH, ENTRY, SEARCH] : [ENTRY, SEARCH]);
  });
}

test("grade mock rejects non-fixture catalogs and non-explicit loopback origins", () => {
  for (const base of ["http://localhost:3210", "http://127.1:3210", "http://127.0.0.1", "http://127.0.0.1:0",
    "https://127.0.0.1:3210", "http://127.0.0.1:3210/extra", "http://127.0.0.1:3210/?x=1",
    "http://example.invalid:3210", "http://fixture@127.0.0.1:3210"]) {
    assert.throws(() => createMockGradeQuery(base, fixture), TypeError);
  }
  for (const terms of [[early, {...late, value: early.value}], [early, {...late, label: early.label}],
    [early, {...late, id: early.id}], [null], [{...early, id: "real-term"}]]) {
    assert.throws(() => createMockGradeQuery("http://127.0.0.1:3210", {...fixture, terms}), {code: invalid});
  }
});
