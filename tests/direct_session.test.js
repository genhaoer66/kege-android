const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {DirectSession, parseExamBatches, createExamApi, parseGradeSemester, createGradeApi} = require("../web/native/direct_session.js");

// Timing is wall-clock data; the rest of the diagnostic text stays asserted exactly.
const withoutTiming = (text) => text.replace(/\n耗时：[^\n]*/g, "");

const authBase = "https://auth.example.invalid/authserver";
const eamsBase = "http://school.example.invalid/eams";
const login = (challenge = false) => '<form><input name="username"><input name="execution" value="fiction">' +
  '<input id="pwdEncryptSalt" value="1234567890ABCDEF">' + (challenge ? '<img id="captchaImg" src="fiction">' : '') + '</form>';
const image = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const data = fs.readFileSync(path.join(__dirname, "../contract/fixtures/preview.js"), "utf8");
const page = 'addInput(form,"ids","42"); <input id="semesterBar9Semester">';
const calendar = 'semesters:{y0:[{id:2,schoolYear:"2098-2099",name:"2"},{id:3,schoolYear:"2098-2099",name:"1"}]}';
const go = (location, status = 302) => ({status, headers: {Location: location}});
const flow = () => [login(true), image,
  go(eamsBase + "/ssoLogin.action;jsessionid=FICTION?ticket=fixture-demo"),
  go("/eams/ssoLogin.action%3Bjsessionid=FICTION"),
  go("/eams/homeExt.action;jsessionid=FICTION"), "<html><title>教务首页</title></html>", page, calendar, data];

function create(steps, overrides = {}) {
  const requests = [];
  const rounds = [];
  const session = new DirectSession({authBase, eamsBase, month: () => 11,
    beginRound() { rounds.push("begin"); return true; }, endRound() { rounds.push("end"); },
    request: async (req) => {
      requests.push(req);
      const item = steps[requests.length - 1];
      assert.notEqual(item, undefined, "unexpected request");
      return typeof item === "string" || item instanceof Uint8Array ? {status: 200, body: item} : item;
    }, ...overrides});
  return {session, requests, rounds};
}

const start = (session) => session.start("fixture-user", "fixture-password");

test("direct full login, manual captcha, parameterized SSO and both query forms", async () => {
  const {session, requests, rounds} = create(flow());
  const challenge = await start(session);
  assert.equal(challenge.attempt, 1);
  assert.match(challenge.imageDataUrl, /^data:image\/png;base64,/);
  assert.equal(requests.length, 2);
  const {snapshot} = await session.submitCaptcha("FICT");
  assert.equal(snapshot.semesterId, "3");
  assert.ok(snapshot.courses.length > 0);
  assert.equal(snapshot.stale, false);
  assert.deepEqual(rounds, ["begin", "end"]);
  assert.equal(session.credentials, null);
  assert.deepEqual(requests.map(({method, url}) => [method, new URL(url).pathname]), [
    ["GET", "/authserver/login"], ["GET", "/authserver/getCaptcha.htl"], ["POST", "/authserver/login"],
    ["GET", "/eams/ssoLogin.action;jsessionid=FICTION"], ["GET", "/eams/ssoLogin.action%3Bjsessionid=FICTION"],
    ["GET", "/eams/homeExt.action;jsessionid=FICTION"], ["GET", "/eams/courseTableForStd.action"],
    ["POST", "/eams/dataQuery.action"], ["POST", "/eams/courseTableForStd!courseTable.action"]]);
  const formAt = (i) => Object.fromEntries(new URLSearchParams(requests[i].body));
  assert.equal(new URL(requests[2].url).searchParams.get("service"), eamsBase + "/ssoLogin.action");
  assert.equal(formAt(2).captcha, "FICT");
  assert.notEqual(formAt(2).password, "fixture-password");
  assert.deepEqual(formAt(7), {tagId: "semesterBar9Semester", dataType: "semesterCalendar", empty: "true"});
  assert.deepEqual(formAt(8), {ignoreHead: "1", "setting.kind": "std", startWeek: "", "semester.id": "3", ids: "42"});
});

test("direct rejects third SSO hop before request, including a prefix lookalike and a hidden segment", async () => {
  for (const location of ["http://other.example.invalid/eams/homeExt.action", "/eams/homeExt.action.extra",
    "/eams/homeExt.action;jsessionid=FICTION%2Fextra", "/eams/homeExt.action;x=a;y=%2fextra",
    "http://@school.example.invalid/eams/homeExt.action", "https://school.example.invalid/eams/homeExt.action",
    "http://school.example.invalid:81/eams/homeExt.action", "http://school.example.invalid:080/eams/homeExt.action", "/eams/homeExt.action?ticket=fiction"]) {
    const steps = flow().slice(0, 5);
    steps[4] = go(location);
    const {session, requests, rounds} = create(steps);
    await start(session);
    await assert.rejects(session.submitCaptcha("FICT"), {code: "SSO_TARGET"});
    assert.equal(requests.length, 5);
    assert.deepEqual(rounds, ["begin", "end"]);
  }
});

test("direct never follows a POST 307 nor a redirect after home", async () => {
  for (const [index, status] of [[2, 307], [5, 302]]) {
    const steps = flow().slice(0, index + 1);
    steps[index] = go("/eams/courseTableForStd.action", status);
    const {session, requests} = create(steps);
    await start(session);
    await assert.rejects(session.submitCaptcha("FICT"));
    assert.equal(requests.length, index + 1);
  }
});

test("direct caps CAPTCHA submissions at three, fetching fresh form and image after an error", async () => {
  const wrong = {status: 401, body: login(true) + "<p>验证码错误</p>"};
  const {session, requests, rounds} = create([login(false), wrong, login(true), image, wrong, login(true), image,
    wrong, login(true), image, wrong]);
  assert.equal((await start(session)).attempt, 1);
  assert.equal((await session.submitCaptcha("ONE")).attempt, 2);
  assert.equal((await session.submitCaptcha("TWO")).attempt, 3);
  await assert.rejects(session.submitCaptcha("THREE"), {code: "CAPTCHA_LIMIT"});
  assert.equal(requests.length, 11);
  const diagnostics = withoutTiming(session.diagnostic()).split("\n");
  assert.match(diagnostics[0], /#11 .* HTTP 401 status_401_403$/);
  assert.equal(diagnostics[1], "认证结果类别：captcha_wrong");
  assert.equal(diagnostics.length, 11);
  assert.match(diagnostics[3], /^#3 /);
  assert.match(diagnostics[10], /^#10 /);
  assert.equal(requests.filter((item) => item.method === "POST").length, 4); // First submit lacked CAPTCHA.
  assert.deepEqual(rounds, ["begin", "end"]);
  assert.equal(session.challenge, null);
  await assert.rejects(session.submitCaptcha("FOUR"), {code: "CAPTCHA_INPUT"});
  assert.equal(requests.length, 11);
});

test("direct stops on throttle, permissions, CAPTCHA or unknown documents without returning a snapshot", async () => {
  for (const [index, body, code] of [[0, "请不要过快点击", "RATE_LIMITED"], [3, "请不要过快点击", "RATE_LIMITED"],
    [5, "没有权限", "AUTH_REQUIRED"], [5, "<html>未知页面</html>", "SSO_HOME"],
    [6, "请输入图形验证码", "COURSE_PAGE"], [7, "学期未知", "SEMESTER"], [8, "<html>未知内容</html>", "COURSE_DATA"],
    [8, "var unitCount=10; new TaskActivity();", "COURSE_DATA"]]) {
    const steps = flow().slice(0, index + 1);
    steps[index] = body;
    const {session, requests, rounds} = create(steps);
    const execute = async () => { const result = await start(session); if (result.imageDataUrl) await session.submitCaptcha("FICT"); };
    await assert.rejects(execute(), {code});
    assert.equal(requests.length, index + 1);
    assert.deepEqual(rounds, ["begin", "end"]);
  }
});

test("direct budgets the whole round when a third CAPTCHA success would require request 17", async () => {
  const wrong = login(true) + "<p>captchaImg</p>";
  const {session, requests, rounds} = create([login(false), wrong, login(true), image,
    wrong, login(true), image, wrong, login(true), image, ...flow().slice(2, -1)]);
  assert.equal((await start(session)).attempt, 1);
  assert.equal((await session.submitCaptcha("ONE")).attempt, 2);
  assert.equal((await session.submitCaptcha("TWO")).attempt, 3);
  await assert.rejects(session.submitCaptcha("THREE"), {code: "REQUEST_LIMIT"});
  assert.equal(requests.length, 16);
  assert.equal(new URL(requests.at(-1).url).pathname, "/eams/dataQuery.action");
  assert.deepEqual(rounds, ["begin", "end"]);
});

test("diagnostic shows a denied SSO hop and only sanitized prior requests", async () => {
  const school = "http://jwgl.snut.edu.cn/eams";
  const steps = [login(true), image,
    go(school + "/ssoLogin.action;session=PRIVATE_PATH?ticket=PRIVATE_TICKET"),
    go("/eams/ssoLogin.action%3bsession=PRIVATE_ENCODED"),
    {status: 403, headers: {"Set-Cookie": "PRIVATE_COOKIE", Location: "/PRIVATE_LOCATION"}, body: "PRIVATE_BODY"}];
  const {session} = create(steps, {authBase: "https://authserver.snut.edu.cn/authserver", eamsBase: school});
  await start(session);
  await assert.rejects(session.submitCaptcha("FICT"), {code: "AUTH_REQUIRED"});
  assert.equal(withoutTiming(session.diagnostic()), [
    "诊断：#5 SSO回调 GET http jwgl.snut.edu.cn /eams/ssoLogin.action HTTP 403 status_401_403",
    "此前请求：",
    "#1 登录页预取 GET authserver.snut.edu.cn /authserver/login HTTP 200",
    "#2 验证码预取 GET authserver.snut.edu.cn /authserver/getCaptcha.htl HTTP 200",
    "#3 POST authserver.snut.edu.cn /authserver/login HTTP 302",
    "#4 GET jwgl.snut.edu.cn /eams/ssoLogin.action HTTP 302"
  ].join("\n"));
});

test("diagnostic masks token-like or credential path segments and classifies failures", async () => {
  for (const [response, status, kind] of [
    [{status: 200, body: "没有权限"}, "200", "body_no_permission"],
    [{status: 429}, "429", "rate_limited"],
    [{status: 599}, "—", "transport"],
    [null, "—", "transport"],
    [{status: 500}, "500", "other"]
  ]) {
    const {session} = create([], {authBase: "https://authserver.snut.edu.cn/authserver", request: async () => {
      if (!response) throw new Error("PRIVATE_TRANSPORT_DETAIL");
      return response;
    }});
    session.loginUrl = "https://authserver.snut.edu.cn/authserver/%53T-fiction/fixture-user/FIXTURE-PASSWORD/123456789/" +
      "abcdefghijklmnopqrstuvwx/foo%2Fbar/tokenName/eyJfake.more/login%3BPRIVATE_PARAM?value=PRIVATE_QUERY#PRIVATE_FRAGMENT";
    await assert.rejects(start(session));
    assert.equal(withoutTiming(session.diagnostic()),
      `诊断：#1 登录页预取 GET https authserver.snut.edu.cn /authserver/login HTTP ${status} ${kind}`);
  }
});

test("diagnostic does not carry a previous round into a failed round start", async () => {
  let rounds = 0;
  const {session} = create([{status: 401}], {beginRound: () => ++rounds === 1});
  await assert.rejects(start(session), {code: "AUTH_REQUIRED"});
  assert.match(withoutTiming(session.diagnostic()), /#1 .* HTTP 401 status_401_403$/);
  await assert.rejects(start(session), {code: "BUSY"});
  assert.match(session.diagnostic(), /^诊断：#0 .* HTTP — other/);
});


test("direct only prefetches for a populated CAPTCHA image marker", async () => {
  const marked = login(false).replace("</form>", '<img src = "fixture" id = "captchaImg"></form>');
  const {session, requests} = create([marked, image]);
  assert.equal((await start(session)).attempt, 1);
  assert.deepEqual(requests.map(r => r.method), ["GET", "GET"]);
  session.stop();
});

test("direct switches to human CAPTCHA after a 200 or 401 requirement without a page marker", async () => {
  for (const status of [200, 401]) {
    const empty = login(false).replace("</form>", '<img id="captchaImg" src=" "></form>');
    const {session, requests} = create([empty, {status, body: "请输入图形验证码 PRIVATE_BODY"}, login(false), image]);
    const challenge = await start(session);
    assert.equal(challenge.attempt, 1);
    assert.match(challenge.imageDataUrl, /^data:image\/png;base64,/);
    assert.deepEqual(requests.map(r => r.method), ["GET", "POST", "GET", "GET"]);
    assert.equal(new URLSearchParams(requests[1].body).has("captcha"), false);
    assert.equal(new URL(requests.at(-1).url).pathname, "/authserver/getCaptcha.htl");
    assert.match(session.diagnostic(), /认证结果类别：captcha_required/);
    assert.match(session.diagnostic(), new RegExp(`POST .* HTTP ${status}`));
    assert.doesNotMatch(session.diagnostic(), /PRIVATE_BODY|请输入|fixture-user|fixture-password/);
    session.stop();
  }
});

test("direct classifies authentication failures without retrying or leaking response text", async () => {
  for (const status of [200, 401, 403]) {
    for (const [body, code, category, message] of [
      ["用户名或密码错误", "BAD_CREDENTIALS", "bad_credentials", "学号或密码不正确，已停止同步"],
      ["密码有误", "BAD_CREDENTIALS", "bad_credentials", "学号或密码不正确，已停止同步"],
      ["账号已锁定，请稍后再试", "ACCOUNT_LOCKED", "account_locked", "学校账号暂时被限制登录，请稍后再试"],
      ["尝试次数过多", "ACCOUNT_LOCKED", "account_locked", "学校账号暂时被限制登录，请稍后再试"],
      ["无法识别的虚构响应", "AUTH_REJECTED", "unknown", "学校未确认登录成功，已停止同步"]
    ]) {
      const marker = category === "unknown" ? "" : login(true);
      const {session, requests, rounds} = create([login(true), image,
        {status, body: `${marker}<div>${body} PRIVATE_BODY fixture-user fixture-password SECRET_CODE</div>`}]);
      await start(session);
      await assert.rejects(session.submitCaptcha("SECRET_CODE"), {code, message});
      assert.equal(requests.length, 3);
      assert.equal(session.credentials, null);
      assert.equal(session.challenge, null);
      assert.deepEqual(rounds, ["begin", "end"]);
      assert.match(session.diagnostic(), new RegExp(`HTTP ${status} .*\\n认证结果类别：${category}\\n`));
      assert.doesNotMatch(session.diagnostic(), /PRIVATE_BODY|fixture-user|fixture-password|SECRET_CODE|用户名或密码|锁定/);
    }
  }
});

test("direct applies access and rate guards before classifying auth POST bodies", async () => {
  for (const [status, body, code] of [
    [401, "没有权限", "AUTH_REQUIRED"], [403, "没有权限", "AUTH_REQUIRED"],
    [429, "", "RATE_LIMITED"], [408, "", "RATE_LIMITED"], [420, "", "RATE_LIMITED"],
    [401, "过快点击", "RATE_LIMITED"], [200, "过快点击", "RATE_LIMITED"]
  ]) {
    const {session, requests, rounds} = create([login(false), {status, body: `请输入验证码 ${body}`}]);
    await assert.rejects(start(session), {code});
    assert.equal(requests.length, 2);
    assert.deepEqual(rounds, ["begin", "end"]);
    assert.doesNotMatch(session.diagnostic(), /认证结果类别|请输入验证码/);
  }
});


const batchSelect = (...ids) => '<select name="examBatch.id">' + ids.map((id, i) =>
  `<option value="${id}">虚构批次 ${i + 1}</option>`).join("") + '</select>';
const entry = batchSelect("101", "102");
const examEntryPage = (id, select) => `<form action="/eams/stdExamTable.action">
  <input type="hidden" name="semester.id" value="${id}"><select name="project.id"></select>${select}</form>
  <script>jQuery("#semesterBar88000000001Semester").semesterCalendar({empty:"false",onChange:"",value:"${id}"});</script>`;
const currentExamPage = examEntryPage("102", entry);
const examTable = fs.readFileSync(path.join(__dirname, "../contract/fixtures/exams_synthetic.html"), "utf8");
const emptyExams = examTable.replace(/<tbody>[\s\S]*?<\/tbody>/, "<tbody></tbody>");
function examFlow(steps) {
  let hasSession = false;
  const ctx = create([...flow(), ...steps], {
    finishRound() { ctx.rounds.push("retain"); hasSession = true; },
    endRound() { ctx.rounds.push("end"); hasSession = false; },
    beginExamRound() { ctx.rounds.push("exam"); return hasSession; }
  });
  return ctx;
}
async function loginThenExam(ctx) {
  await start(ctx.session);
  await ctx.session.submitCaptcha("FICT");
}

test("direct parses only explicit numeric batch options on the matching select", () => {
  assert.deepEqual(parseExamBatches('<!--' + entry + '--><script>' + entry + '</script>' +
    `<div title='${batchSelect("9")}'></div>` +
    '<select name="project.id"><option value="1">Other</option></select>' + entry),
    [{id: "101", label: "虚构批次 1"}, {id: "102", label: "虚构批次 2"}]);
  for (const html of [entry + entry, batchSelect("101", "101"), batchSelect("x"), batchSelect("12345678901"),
    '<select name="examBatch.id"></select>', batchSelect("1").replace("value=", "disabled value=")]) {
    assert.throws(() => parseExamBatches(html), {code: "EXAM_PAGE"});
  }
});

test("direct exams use existing session in a fresh round, once per batch; empty needs real headers", async () => {
  const ctx = examFlow([currentExamPage, examTable, emptyExams]);
  await loginThenExam(ctx);
  const result = await ctx.session.exams();
  assert.deepEqual(ctx.rounds, ["begin", "retain", "exam", "retain"]);
  assert.equal(ctx.session.count, 3);
  assert.deepEqual(ctx.requests.slice(9).map(({method, url, body}) => [method, url.slice(eamsBase.length), body]), [
    ["GET", "/stdExamTable.action", ""], ["GET", "/stdExamTable!examTable.action?examBatch.id=101", ""],
    ["GET", "/stdExamTable!examTable.action?examBatch.id=102", ""]]);
  assert.deepEqual(result.batches.map(batch => batch.rows.length), [3, 0]);
  assert.match(ctx.session.diagnostic(), /考试入口.*\n.*考试批次页/);
  assert.doesNotMatch(ctx.session.diagnostic(), /examBatch\.id|虚构批次|示例课程/);
});

test("direct exams never follow redirects or equate expired auth to empty", async () => {
  for (const denied of [go("/eams/homeExt.action"), go("/authserver/login"), login(),
    '<form action="/login"><input type="password"></form>',
    '没有权限', {status: 401, body: emptyExams}]) {
    const ctx = examFlow([currentExamPage, denied]);
    await loginThenExam(ctx);
    await assert.rejects(ctx.session.exams(), {code: "AUTH_REQUIRED"});
    await assert.rejects(ctx.session.exams(), {code: "AUTH_REQUIRED"});
    assert.equal(ctx.requests.length, 11);
    assert.equal(ctx.rounds.at(-2), "end");
  }
});

test("direct stops on batch overflow and throttle without partial reads or retries", async () => {
  for (const [steps, code, reads] of [[batchSelect("1", "2", "3", "4", "5"), "EXAM_BATCH_LIMIT", 1],
    [[currentExamPage, '过快点击' + emptyExams], "RATE_LIMITED", 2],
    [[currentExamPage, {status: 429, body: ""}], "RATE_LIMITED", 2]]) {
    const ctx = examFlow([].concat(steps));
    await loginThenExam(ctx);
    await assert.rejects(ctx.session.exams(), {code});
    assert.equal(ctx.requests.length, 9 + reads);
  }
});

test("direct cache saves only a complete valid snapshot and logout clears both stores", async () => {
  const unknown = emptyExams.replace("考场座位号", "其他字段");
  const ctx = examFlow([currentExamPage, emptyExams, examTable, currentExamPage, examTable, unknown]);
  await loginThenExam(ctx);
  let saved = "", timetable = "cached", writes = 0;
  const storage = {
    saveExams(json) { writes++; saved = json; return true; },
    loadExams() { return saved; },
    clearSnapshot() { saved = timetable = ""; return true; }
  };
  const api = createExamApi(ctx.session, storage);
  assert.equal((await api.exams()).status, 404);
  await api.sync();
  assert.equal((await api.exams()).body.stale, false);
  const previous = saved;
  await assert.rejects(api.sync(), {code: "EXAM_PAGE"});
  const invalid = createExamApi({async exams() { return {...JSON.parse(saved), batches: [{label: "", rows: []}]}; }}, storage);
  await assert.rejects(invalid.sync(), {code: "EXAM_PAGE"});
  assert.equal(saved, previous);
  assert.equal(writes, 1);
  api.markCached();
  assert.equal((await api.exams()).body.stale, true);
  assert.ok((await api.exams()).body.updated_at);
  ctx.session.stop();
  assert.equal(api.clear(), true);
  assert.equal(timetable, "");
  assert.equal((await api.exams()).status, 404);
  await assert.rejects(ctx.session.exams(), {code: "AUTH_REQUIRED"});
});

const gradeEntryUrl = eamsBase + "/teach/grade/course/person.action";
const gradeFixtureHtml = fs.readFileSync(path.join(__dirname, "../contract/fixtures/grades_synthetic.html"), "utf8");
const {grades: gradeFixtureRows} = require("../contract/golden/grades_synthetic.json");
const emptyGradeTable = "<table><tr>" + ["学年学期", "课程代码", "课程序号", "课程名称", "课程类别",
  "学分", "总评成绩", "最终", "绩点"].map((label) => `<th>${label}</th>`).join("") + "</tr></table>";
const gradeField = '<input id="semesterCalendar_target" type="hidden" name="semester.id" value=""/>';
const gradeCalendar = 'jQuery("#semesterBar99000000001Semester").semesterCalendar({empty:"false",onChange:"",value:"999"},"");';
const gradeSearch = "bg.Go('/eams/teach/grade/course/person!search.action?semesterId=999&projectType=','semesterGrade')";
const gradeScripts = `<script>if (fixture) {${gradeCalendar}} else {${gradeCalendar}}</script>` +
  `<script>bg.ready(function(){${gradeSearch}});</script>`;
const gradeForm = (input = gradeField, project = '<select id="semesterBar99000000001" name="project.id"></select>', scripts = gradeScripts) =>
  `<div id="allSemesterScoreForm" class="ajax_container"><form id="semesterForm" name="semesterForm" action="${new URL(gradeEntryUrl).pathname}" method="post" target="">${project}${input}</form></div>` +
  `<form id="allSemesterForm" action="${new URL(gradeEntryUrl).pathname}" method="post" target="semesterGrade"></form>${scripts}`;
function gradeRound(steps) {
  const fixture = create(steps, {beginGradeRound: () => true});
  fixture.session.finishRound = () => fixture.rounds.push("retain");
  return fixture;
}

function gradeStorage(previous = "") {
  return {
    previous, writes: 0,
    loadGrades() { return this.previous; },
    saveGrades(json) { this.writes++; this.previous = json; return true; },
    clearSnapshot() { this.previous = ""; return true; }
  };
}

test("direct grade entry cross-checks one known form and both script sources", () => {
  for (const html of [gradeForm() + `<!-- ${gradeField} -->`, gradeForm(gradeField.replace('value=""', 'value="999"')),
    gradeForm(gradeField, undefined, `<script>${gradeCalendar}
 bg . Go ( '/eams/teach/grade/course/person!search.action?semesterId=999&projectType=' , 'semesterGrade' ) </script>`)]) {
    assert.equal(parseGradeSemester(html, gradeEntryUrl), "999");
  }
  for (const html of [gradeForm(""), gradeForm(gradeField + gradeField),
    ...["9x", " 999", "998", "12345678901"].map(value => gradeForm(gradeField.replace('value=""', `value="${value}"`))),
    gradeForm(gradeField.replace(' value=""', "")), gradeForm(gradeField.replace("hidden", "text")),
    gradeForm(gradeField, ""), gradeForm().replace("</form>", ""), gradeForm() + gradeField,
    gradeForm().replace('action="/eams', 'action="https://untrusted.invalid/eams')]) {
    assert.throws(() => parseGradeSemester(html, gradeEntryUrl), {code: "GRADE_PAGE"});
  }
});

const badGradeScripts = [
  gradeScripts.replace(gradeSearch, ""), gradeScripts + `<script>${gradeSearch}</script>`,
  gradeScripts.replace(`<script>bg.ready(function(){${gradeSearch}});</script>`, `<!--<script>${gradeSearch}</script>-->`),
  gradeScripts.replace(`<script>bg.ready(function(){${gradeSearch}});</script>`, `<div>${gradeSearch}</div>`),
  gradeScripts.replace(`<script>bg.ready(function(){${gradeSearch}});</script>`, `<textarea><script>${gradeSearch}</script></textarea>`),
  ...["12345678901", "9x"].map(value => gradeScripts.replace("semesterId=999", `semesterId=${value}`)),
  gradeScripts.replace("projectType=", "projectType=1"), gradeScripts.replace("'semesterGrade'", "'other'"),
  gradeScripts.replace('value:"999"', 'value:"998"'),
  `<!--${gradeScripts}-->`, `<!--<script>${gradeCalendar}</script>--><script>${gradeSearch}</script>`,
  gradeScripts.replace(gradeSearch, `/* ${gradeSearch} */`),
  gradeScripts.replace(gradeSearch, `\`${gradeSearch}\``),
  gradeScripts + `<script>${gradeCalendar}</script>`,
];
for (const [index, scripts] of badGradeScripts.entries()) {
  test(`direct grade entry rejects invalid script fixture ${index + 1} without requesting results`, async () => {
    const {session, requests} = gradeRound([gradeForm(gradeField, undefined, scripts)]);
    await assert.rejects(session.grades(), {code: "GRADE_PAGE"});
    assert.deepEqual(requests.map(request => request.url), [gradeEntryUrl]);
  });
}

test("direct grade sync performs only two GETs; stores parsed data and emits fixed diagnostics without data", async () => {
  const {session, requests, rounds} = gradeRound([gradeForm() + '<!-- 过快点击 没有权限 -->' +
    '<script>const fixtureNotice = "过快点击 没有权限 <input type=password>";</script>', gradeFixtureHtml]);
  const storage = gradeStorage();
  const api = createGradeApi(session, storage);
  assert.equal(await api.grades(), null);
  await api.sync();
  const [entry, result] = requests;
  assert.equal(requests.length, 2);
  assert.deepEqual(entry, {method: "GET", url: gradeEntryUrl, body: ""});
  const search = new URL(result.url);
  assert.match(search.search, /^\?semesterId=999&projectType=&_=[0-9]{13}$/);
  assert.ok(Math.abs(Date.now() - Number(search.searchParams.get("_"))) < 60_000);
  assert.deepEqual(result, {method: "GET", url: gradeEntryUrl.replace("person.action", "person!search.action") + search.search, body: ""});
  assert.deepEqual(rounds, ["retain"]);
  const value = await api.grades();
  assert.deepEqual(value.rows, gradeFixtureRows);
  assert.equal(value.stale, false);
  assert.ok(Number.isFinite(Date.parse(value.updatedAt)));
  assert.equal(storage.writes, 1);
  assert.equal(storage.previous.includes("9876543210"), false);
  const diagnostic = session.diagnostic();
  assert.match(diagnostic, /成绩入口/);
  assert.match(diagnostic, /成绩结果/);
  const forbidden = ["?", "semesterId", "9876543210", "projectType", "<table", ...Object.keys(value.rows[0]),
    ...value.rows.flatMap(({semester, name, kind}) => [semester, name, kind]).filter(Boolean)];
  for (const text of forbidden) assert.equal(diagnostic.includes(text), false);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), /console\.|\bLogger\b/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../android/direct_app/src/com/kege/snut/DirectNativeBridge.java"), "utf8"), /(?:android.util.Log|Log\.|println\()/);
  const reopened = createGradeApi(session, storage);
  assert.deepEqual(await reopened.grades(), {...value, stale: true});
  assert.equal(requests.length, 2);
});

test("direct grade logout clears the session, fresh grade state and all persisted snapshots", async () => {
  const {session, rounds} = gradeRound([gradeForm(), emptyGradeTable]);
  const storage = gradeStorage();
  const gradeApi = createGradeApi(session, storage);
  await gradeApi.sync();
  // Execute the actual clear handler wired by the direct shell with stub DOM and storage.
  const vm = require("node:vm");
  const nodes = new Map();
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, {hidden: true, labels: [{}], classList: {}, addEventListener() {},
      replaceChildren() {}, removeAttribute() {}, setAttribute() {}, hasAttribute() { return false; }, reset() {}});
    return nodes.get(id);
  };
  const hooks = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), {
    document: {getElementById: get}, window: hooks,
    Option: function (label, value) { Object.assign(this, {label, value}); },
    NativeBridge: {authBase: () => authBase, eamsBase: () => eamsBase},
    NativeStorage: Object.assign(storage, {clearCredentials: () => true, loadCredentials: () => "", listSemesters: () => "[]"}),
    KegeDirect: {DirectSession: function () { return session; }, createGradeApi: () => gradeApi, createExamApi},
    KegeBridge: {createNativeRequest() {}}, KegeExams: {createView: () => ({leave() {}})},
    KegeGrades: {createView: () => ({leave() {}})}
  });
  assert.equal((await gradeApi.grades()).stale, false);
  assert.equal(hooks.KegeDirectLogout().status, 200);
  assert.deepEqual(rounds, ["retain", "end"]);
  assert.equal(await gradeApi.grades(), null);
  assert.equal(storage.previous, "");
});

test("direct grade auth failures and redirects stop without writes or follow-up", async () => {
  const previous = JSON.stringify({updatedAt: new Date(0).toISOString(), rows: gradeFixtureRows});
  for (const steps of [[go("/eams/homeExt.action")], [gradeForm(), go(authBase + "/login?secret=value")],
    [gradeForm(), {status: 403, body: emptyGradeTable}], [gradeForm(), login() + emptyGradeTable],
    [gradeForm(), "没有权限" + emptyGradeTable], [gradeForm(), '<form><input type="password"></form>' + emptyGradeTable]]) {
    const {session, requests, rounds} = gradeRound(steps);
    const storage = gradeStorage(previous);
    const api = createGradeApi(session, storage);
    await assert.rejects(api.sync(), {code: "AUTH_REQUIRED"});
    assert.equal(requests.length, steps.length);
    assert.deepEqual(rounds, ["end"]);
    assert.equal(storage.writes, 0);
    assert.deepEqual((await api.grades()).rows, gradeFixtureRows);
    assert.doesNotMatch(session.diagnostic(), /secret|value|password|9876543210/);
  }
  const {session, requests} = create([]);
  await assert.rejects(session.grades(), {code: "AUTH_REQUIRED"});
  assert.equal(requests.length, 0);
});

test("direct grade pages with unknown headers or malformed rows cannot replace cache; exact empty table can", async () => {
  const previous = JSON.stringify({updatedAt: new Date(0).toISOString(), rows: gradeFixtureRows});
  for (const steps of [[gradeForm("")], [gradeForm(), "<html>无记录</html>"],
    [gradeForm(), emptyGradeTable.replace("绩点", "unknown")],
    [gradeForm(), emptyGradeTable + emptyGradeTable],
    [gradeForm(), emptyGradeTable.replace("</table>", "<tr></tr></table>")],
    [gradeForm(), emptyGradeTable.replace("</table>", "<tr><td>fiction</td></tr></table>")]]) {
    const {session, requests} = gradeRound(steps);
    const storage = gradeStorage(previous);
    const api = createGradeApi(session, storage);
    await assert.rejects(api.sync(), {code: "GRADE_PAGE"});
    assert.equal(requests.length, steps.length);
    assert.equal(storage.previous, previous);
    assert.equal(storage.writes, 0);
    assert.equal((await api.grades()).stale, true);
  }
  const {session} = gradeRound([gradeForm(), emptyGradeTable]);
  const storage = gradeStorage(previous), api = createGradeApi(session, storage);
  await api.sync();
  assert.deepEqual((await api.grades()).rows, []);
  assert.equal(storage.writes, 1);
});

test("direct grades stop on rate limiting at either step without writes or automatic retry", async () => {
  for (const steps of [["过快点击" + gradeForm()], [gradeForm(), {status: 429, body: emptyGradeTable}]]) {
    const {session, requests, rounds} = gradeRound(steps);
    const storage = gradeStorage();
    await assert.rejects(createGradeApi(session, storage).sync(), {code: "RATE_LIMITED"});
    assert.equal(requests.length, steps.length);
    assert.deepEqual(rounds, ["retain"]);
    assert.equal(storage.writes, 0);
    assert.match(session.diagnostic(), /rate_limited/);
  }
});

const gradeBytes = (html, status = 200, headers = {}) => ({status,
  headers: {"Content-Type": "text/html; charset=UTF-8", ...headers}, body: new TextEncoder().encode(html)});
const fictionalGradeCells = ["2098-2099 1", "FIXTURE", "", "虚构课程(重修)", "示例类别", "2.5", "中等", "", "0"];
const gradeFragment = (cells) => '<div class="grid">' + emptyGradeTable
  .replace('<table>', '<table id="grid999" class="gridtable"><thead class="gridhead">')
  .replace('</tr></table>', '</tr></thead><tbody id="grid999_data"><tr>' +
    cells.map(cell => `<td style="color:red"> \t\n ${cell}  </td> \n\t   `).join('') + '</tr></tbody></table>') +
  '</div><script>bg.ui.grid.init("fixture", "验证码", "没有权限", "过快点击");</script>';

test("direct grade fragment traverses text() with UTF-8 bytes, inline markup and whitespace", async () => {
  for (const overall of ["中等", "良好", ""]) {
    const cells = fictionalGradeCells.slice();
    cells[3] = '虚构\t  课程<span style="color:red">(重修)</span>';
    cells[6] = overall;
    const {session, requests} = gradeRound([gradeBytes(gradeForm()), gradeBytes(gradeFragment(cells))]);
    const {rows} = await session.grades();
    assert.deepEqual(rows, [{semester: "2098-2099 1", name: "虚构 课程(重修)", kind: "示例类别",
      credits: "2.5", overall: overall || null, final: null, gpa: "0"}]);
    assert.equal(requests.length, 2);
  }
});

test("direct grade diagnostics classify entry rejections without exposing values", async () => {
  for (const [entry, label] of [[gradeForm(""), "missing"],
    [gradeForm(gradeField.replace('value=""', 'value="998"')), "mismatch"],
    [gradeForm(gradeField + gradeField), "duplicate"]]) {
    const {session, requests} = gradeRound([gradeBytes(entry)]);
    await assert.rejects(session.grades(), {code: "GRADE_PAGE"});
    assert.match(session.diagnostic(), new RegExp(`grade_semester_${label}\\b`));
    assert.doesNotMatch(session.diagnostic(), /999|998|semesterId|projectType/);
    assert.equal(requests.length, 1);
  }
});

test("direct grade result diagnostics retain fixed codes, byte counts and no response content", async () => {
  const rowWith = (index, value) => gradeFragment(fictionalGradeCells.map((cell, i) => i === index ? value : cell));
  const cases = [
    [gradeBytes("", 302, {Location: '/login?secret=FIXTURE'}), "expired", "none", "AUTH_REQUIRED"],
    ...[401, 403].map(status => [gradeBytes(emptyGradeTable, status), "expired", "none", "AUTH_REQUIRED"]),
    ...['没有权限', '<form action="/login">', '<input type="password">'].map(marker =>
      [gradeBytes(marker + emptyGradeTable), "expired", "none", "AUTH_REQUIRED"]),
    ...['验证码', '动态码', 'captchaImg', '<input name="username">', 'pwdEncryptSalt'].map(marker =>
      [gradeBytes(rowWith(3, marker)), "blocked", "none", "AUTH_REQUIRED"]),
    [gradeBytes(emptyGradeTable, 500), "non200", "none"],
    [gradeBytes(emptyGradeTable.replace("绩点", "unknown")), "header_mismatch", "header_missing"],
    [gradeBytes(emptyGradeTable + emptyGradeTable), "ambiguous", "multiple_tables"],
    [gradeBytes(emptyGradeTable.replace('</table>', emptyGradeTable.slice(7))), "ambiguous", "repeated_header"],
    [gradeBytes(emptyGradeTable.replace('</table>', '<tr></tr></table>')), "row_malformed", "empty_row"],
    [gradeBytes(gradeFragment(fictionalGradeCells.slice(1))), "row_malformed", "row_width"],
    ...[[0, '2098-2100 1'], [3, ''], [5, ''], [5, '2,5'], [6, '???'], [7, '???'], [8, ''], [8, '-1']]
      .map(([index, value]) => [gradeBytes(rowWith(index, value)), "row_malformed", "row_value"]),
    [gradeBytes('<div>无记录</div>'), "empty_without_evidence", "header_missing"],
    [gradeBytes('', 429), "rate_limited", "none", "RATE_LIMITED"],
    [gradeBytes('<table id="unterminated'), "other", "html_tag"],
  ];
  for (const [result, category, parser, code = "GRADE_PAGE"] of cases) {
    const {session, requests} = gradeRound([gradeBytes(gradeForm()), result]);
    await assert.rejects(session.grades(), {code});
    const diagnostic = session.diagnostic();
    const label = category === "rate_limited" ? category : `grade_result_${category}`;
    assert.match(diagnostic, new RegExp(`\\b${label}\\b`));
    assert.match(diagnostic, new RegExp(`字节数 ${result.body.byteLength}；table 标记 (yes|no)；th \\d+；tr \\d+`));
    assert.ok(diagnostic.includes(`内部解析：${parser === "none" ? "none" : "GradeParseError"} ${parser}`));
    assert.doesNotMatch(diagnostic, /[?]|semesterId|projectType|FIXTURE|虚构课程|示例类别|2098-2099|中等|验证码|动态码|captchaImg|pwdEncryptSalt|username/);
    assert.equal(requests.length, 2);
  }
  const {session} = gradeRound([gradeBytes(gradeForm()), gradeBytes(rowWith(8, '-1'))]);
  await assert.rejects(session.grades());
  assert.match(session.diagnostic(), /table 标记 yes；th 9；tr 2/);
});

test("direct unknown grade headers expose only aggregate shape and a fixed charset label", async () => {
  const html = `<form action="/private"><input name="FIXTURE_FIELD" value="FIXTURE_VALUE"></form>
    <table><tr><td>FIXTURE_ROW_DATA</td><td>FIXTURE_GRADE</td></tr>
    <tr><th><b>甲乙</b></th><th> FIXTURE_HEADER </th><td></td></tr></table>
    <script>const secret = "FIXTURE_SCRIPT";</script><SCRIPT src="/private"></SCRIPT>
    <!-- <script></script><th>ignored</th> -->`;
  for (const [contentType, label] of [
    ['text/html; charset="UTF-8"', 'utf-8'], ['text/html; charset=GBK', 'gbk'],
    ['text/html; charset=GB2312', 'gb2312'], ['text/html; charset=GB18030', 'gb18030'],
    ['text/html; charset=FIXTURE_CHARSET', 'other'], ['text/html', 'none']
  ]) {
    const {session} = gradeRound([gradeForm(), {status: 200, body: html, headers: {"Content-Type": contentType}}]);
    await assert.rejects(session.grades(), {code: "GRADE_PAGE"});
    const diagnostic = session.diagnostic();
    assert.match(diagnostic, /grade_result_header_mismatch/);
    assert.ok(diagnostic.includes(`th 字符数 [2, 14]；首表第一行 td 2；form yes；input yes；script 2；charset ${label}`));
    assert.doesNotMatch(JSON.stringify(session.trace) + diagnostic, /FIXTURE|甲乙|private|semesterId|projectType|\?_|999/);
  }
});

test("direct shows only allowlisted native 599 diagnostics after the SSO request", async () => {
  const {createNativeRequest} = require("../web/native/bridge.js");
  const ticket = "fixture-sensitive-ticket";
  for (const [metadata, expected] of [
    [{reason: "policy_rejected", policyCode: "sso_ticket_format", ticketLength: 24,
      ticketClasses: ["has_other_ascii", "has_non_ascii"]}, " policy_rejected sso_ticket_format ticket_length=24 has_other_ascii has_non_ascii"],
    [{reason: "policy_rejected", policyCode: "bad_uri"}, " policy_rejected bad_uri"],
    ...["round_state", "timeout_connect", "timeout_read", "dns_failure", "connect_refused", "connection_reset",
      "tls_failure", "response_too_large", "io_other", "unexpected"].map(reason => [{reason}, " " + reason]),
    [{reason: ticket, policyCode: ticket}, ""],
    [{reason: "policy_rejected", policyCode: ticket}, " policy_rejected"],
    [{reason: "policy_rejected", policyCode: "sso_ticket_format", ticketLength: 20,
      ticketClasses: ["has_other_ascii", ticket]}, " policy_rejected sso_ticket_format"],
    [{reason: "policy_rejected", policyCode: "sso_ticket_format", ticketLength: ticket,
      ticketClasses: ["none"]}, " policy_rejected sso_ticket_format"],
  ]) {
    const steps = [{status: 200, bodyBase64: Buffer.from(login(true)).toString("base64")},
      {status: 200, bodyBase64: Buffer.from(image).toString("base64")},
      go(eamsBase + "/ssoLogin.action?ticket=" + ticket), {status: 599, ...metadata, error: ticket}];
    const root = {NativeBridge: {req(id) { root.__kegeNativeCallback(id, steps.shift()); }}};
    const {session} = create([], {request: createNativeRequest(root)});
    await start(session);
    await assert.rejects(session.submitCaptcha("FICT"), {code: "TRANSPORT"});
    const diag = session.diagnostic();
    assert.ok(diag.split("\n")[0].endsWith(" transport" + expected));
    assert.ok(!diag.includes(ticket));
    assert.ok(!diag.includes("?ticket="));
    assert.equal(steps.length, 0);
  }
});

test("direct resolves SSO location forms against the current hop without loosening origin checks", () => {
  const {session} = create([]);
  const resolve = (location, base, ticket) => session.target({response: go(location)}, base, "/ssoLogin.action", ticket);
  const portBase = eamsBase.replace("/eams", ":80/eams");
  const suffix = "/ssoLogin.action?ticket=Fixture%20._~-";
  for (const location of [eamsBase + suffix, portBase + suffix]) {
    assert.equal(resolve(location, authBase + "/login", true), eamsBase + suffix);
  }
  for (const location of ["/eams" + suffix, suffix.slice(1), "//school.example.invalid/eams" + suffix]) {
    assert.throws(() => resolve(location, authBase + "/login", true), {code: "SSO_TARGET"});
  }
  for (const location of [eamsBase + "/ssoLogin.action", portBase + "/ssoLogin.action",
    "/eams/ssoLogin.action", "ssoLogin.action", "//school.example.invalid:80/eams/ssoLogin.action"]) {
    assert.equal(resolve(location, eamsBase + suffix, false), eamsBase + "/ssoLogin.action");
  }
  assert.throws(() => resolve(eamsBase + "/ssoLogin.action?ticket=fiction+extra", authBase + "/login", true),
    {code: "SSO_TARGET"});
});

const limitedGradeTable = fs.readFileSync(path.join(__dirname, "../contract/fixtures/grades_not_published_synthetic.html"), "utf8");
const useTerm = (id, html) => html.replaceAll("999", id);
const defaultTermPage = useTerm("102", gradeForm());
const projectFixture = '<option value="44123" selected>虚构项目</option>';
const calendarFixture = semesters => '{yearDom:"<select></select>",termDom:"<select></select>",' +
  `semesters:${semesters},yearIndex:"0",termIndex:"1",semesterId:"102"}`;
const fixtureCalendar = calendarFixture('{y0:[{id:101,schoolYear:"2098-2099",name:"1"},' +
  '{id:102,schoolYear:"2098-2099",name:"2"}],y1:[{id:122,schoolYear:"2097-2098",name:"2"}]}');
const switchPage = (id) => useTerm(id, gradeForm());
function perTermGradeStorage() {
  const saved = new Map();
  return {
    saved, writes: 0,
    saveGrades(json, updatedAt, key) { this.writes++; saved.set(key, json); return true; },
    loadGrades(key) { return saved.get(key); },
    listGradeSemesters() { return JSON.stringify([...saved].map(([id, json]) => ({id, label: JSON.parse(json).semesterLabel}))); },
    clearSnapshot() { saved.clear(); return true; }
  };
}

test("restricted grade result is not published (not empty or a cache write)", async () => {
  const initial = JSON.stringify({updatedAt: new Date(0).toISOString(), rows: gradeFixtureRows});
  const storage = perTermGradeStorage();
  storage.saved.set("current", initial);
  storage.saved.set("101", JSON.stringify({...JSON.parse(initial), rows: [], semesterLabel: "2098-2099 第 1 学期"}));
  const before = [...storage.saved];
  const {session, rounds} = gradeRound([gradeForm(), limitedGradeTable]);
  const api = createGradeApi(session, storage);
  assert.equal(await api.sync(), "GRADE_NOT_PUBLISHED");
  assert.equal(api.isUnpublished("current"), true);
  assert.deepEqual([...storage.saved], before);
  assert.equal(storage.writes, 0);
  assert.equal((await api.grades()).stale, true);
  assert.match(session.diagnostic(), /grade_not_published/);
  assert.deepEqual(rounds, ["retain"]);
  for (const result of [limitedGradeTable + "<table></table>", limitedGradeTable.replace("<th>学分</th>", "<td>学分</td>"),
    limitedGradeTable.replace("</tbody>", "<tr></tr></tbody>"),
    limitedGradeTable.replace("</tbody>", "<td>synthetic</td></tbody>"), limitedGradeTable.replace("学分", "unknown"),
    limitedGradeTable.replace("</tbody>", "<tr><td>synthetic</td></tr></tbody>"),
    emptyGradeTable.replace("<th>最终</th>", "<td>最终</td>")]) {
    await assert.rejects(gradeRound([gradeForm(), result]).session.grades(), {code: "GRADE_PAGE"});
  }
});

test("past grade round discovers sorted terms, switches only selected term, and isolates caches", async () => {
  const {session, requests, rounds} = gradeRound([defaultTermPage, fixtureCalendar,
    defaultTermPage, projectFixture, switchPage("101"), emptyGradeTable,
    defaultTermPage, switchPage("122"), emptyGradeTable]);
  const storage = perTermGradeStorage();
  const api = createGradeApi(session, storage);
  await api.refreshTerms();
  assert.match(session.diagnostic(), /学期列表 POST/);
  assert.deepEqual(api.terms(), [{id: "101", label: "2098-2099 第 1 学期"}, {id: "122", label: "2097-2098 第 2 学期"}]);
  await api.sync("101");
  const first = storage.saved.get("101");
  await api.sync("122");
  assert.equal(storage.saved.get("101"), first);
  assert.deepEqual([...storage.saved.keys()], ["101", "122"]);
  assert.equal(await api.grades(), null);
  const reopened = createGradeApi({}, storage);
  assert.deepEqual(reopened.terms(), api.terms());
  assert.equal((await reopened.grades("101")).stale, true);
  assert.equal((await reopened.grades("122")).semesterLabel, "2097-2098 第 2 学期");
  assert.deepEqual(rounds, ["retain", "retain", "retain"]);
  assert.equal(requests.length, 9);
  assert.deepEqual(requests[2], {method: "GET", url: gradeEntryUrl, body: ""});
  assert.deepEqual(requests[3], {method: "POST", url: eamsBase + "/dataQuery.action", body: "entityId="});
  assert.deepEqual(requests[4], {method: "POST", url: gradeEntryUrl, body: "project.id=44123&semester.id=101"});
  assert.match(requests[5].url, /person!search\.action\?semesterId=101&projectType=&_=[0-9]+$/);
  assert.deepEqual(requests[6], {method: "GET", url: gradeEntryUrl, body: ""});
  assert.deepEqual(requests[7], {method: "POST", url: gradeEntryUrl, body: "project.id=44123&semester.id=122"});
  assert.match(requests[8].url, /person!search\.action\?semesterId=122&projectType=&_=[0-9]+$/);
  assert.match(session.diagnostic(), /切换学期 POST/);
  assert.doesNotMatch(session.diagnostic() + JSON.stringify(session.trace), /semesterId|semester.id|project.id|projectType|学分|课程|99000000001|44123|209[789]-|[?]/);
  api.reset();
  createExamApi(session, storage).clear();
  assert.deepEqual(api.terms(), []);
  for (const id of ["current", "101", "122"]) assert.equal(await api.grades(id), null);
});

test("past grade round rejects unproven project, bad calendar and unverifiable switch", async () => {
  const missingProject = useTerm("102", gradeForm(gradeField, ""));
  const ambiguousTag = defaultTermPage.replace('} else {jQuery("#semesterBar99000000001Semester")', '} else {jQuery("#semesterBar102Semester")');
  for (const [entry, list, length] of [[ambiguousTag, fixtureCalendar, 1], [missingProject, fixtureCalendar, 1],
    [defaultTermPage, fixtureCalendar.replace("id:122", "id:101"), 2],
    [defaultTermPage, fixtureCalendar.replace("id:122", "id:0101"), 2],
    [defaultTermPage, fixtureCalendar.replace('id:101', 'id:"101"'), 2],
    [defaultTermPage, fixtureCalendar.replace('name:"1"', 'name:"3"'), 2],
    [defaultTermPage, fixtureCalendar.replace('2097-2098', '2097-2099'), 2],
    [defaultTermPage, fixtureCalendar.replace('2097-2098', '20xx-2098'), 2],
    [defaultTermPage, '[' + Array.from({length: 41}, (_, i) => `{id:${i+101},schoolYear:"2098-2099",name:"2"}`).join(",") + ']', 2]]) {
    const {session, requests} = gradeRound([entry, list]);
    await assert.rejects(session.gradeTerms(), {code: "GRADE_SEMESTERS"});
    assert.equal(requests.length, length);
  }
  for (const [switched, code] of [[switchPage("102"), "SWITCH_MISMATCH"],
    [switchPage("101").replace('value=""', 'value="102"'), "SWITCH_MISMATCH"],
    [switchPage("101") + `<script>${useTerm("101", gradeSearch)}</script>`, "SWITCH_MISMATCH"],
    [switchPage("101").replace(useTerm("101", gradeSearch), ""), "SWITCH_MISMATCH"],
    [go(gradeEntryUrl), "AUTH_REQUIRED"]]) {
    const {session, requests} = gradeRound([defaultTermPage, fixtureCalendar, projectFixture, switched]);
    const storage = perTermGradeStorage();
    storage.saved.set("101", JSON.stringify({updatedAt: new Date(0).toISOString(), rows: [], semesterLabel: "2098-2099 第 1 学期"}));
    const before = [...storage.saved];
    const api = createGradeApi(session, storage);
    await assert.rejects(api.sync("101"), {code});
    assert.equal(requests.length, 4);
    assert.deepEqual([...storage.saved], before);
    assert.equal(storage.writes, 0);
    assert.match(session.diagnostic(), /切换学期/);
  }
});


test("calendar object and project fragment accept only the proven bounded literal shapes", () => {
  const {parseGradeTerms, parseProjectValue} = require("../web/native/direct_session.js");
  assert.equal(parseGradeTerms(fixtureCalendar).terms.length, 3);
  const many = n => calendarFixture("{y39:[" + Array.from({length: n}, (_, i) =>
    `{id:${80000+i},schoolYear:"${2000+i}-${2001+i}",name:"1"}`).join(",") + "]}");
  assert.equal(parseGradeTerms(many(40)).terms.length, 40);
  delete globalThis.fixtureCalendarExecuted;
  for (const invalid of [many(41), fixtureCalendar.replace("y1:", "y40:"), fixtureCalendar.replace("y1:", "y0:"),
    fixtureCalendar.replace(/semesters:.*(?=,yearIndex)/, ""), fixtureCalendar.replace("id:101", "id:12345678901"),
    fixtureCalendar + ";globalThis.fixtureCalendarExecuted=true",
    fixtureCalendar.replace('yearDom:"<select></select>"', 'yearDom:(globalThis.fixtureCalendarExecuted=true)')]) {
    assert.throws(() => parseGradeTerms(invalid), {code: "GRADE_SEMESTERS"});
  }
  assert.equal(globalThis.fixtureCalendarExecuted, undefined);
  assert.equal(parseProjectValue('<option value="7">other</option>' + projectFixture), "44123");
  for (const invalid of ["", projectFixture.replace(" selected", ""), projectFixture.repeat(2),
    projectFixture.replace("44123", "abc"), projectFixture.replace("44123", "12345678901"),
    projectFixture.replace(" selected", " selected selected"), "<script></script>" + projectFixture]) {
    assert.throws(() => parseProjectValue(invalid), {code: "PROJECT_VALUE"});
  }
});

test("past exam round uses the entry selection only for POST and new batches only for GET", async () => {
  const current = examEntryPage("102", entry.replace('value="102"', 'selected value="102"'));
  const switched = examEntryPage("101", batchSelect("77701", "77702"));
  const ctx = examFlow([current, fixtureCalendar, current, projectFixture,
    switched, examTable, emptyExams, current, examTable, emptyExams,
    current, examEntryPage("102", batchSelect("77703"))]);
  await loginThenExam(ctx);
  const saved = new Map();
  let pointer;
  const storage = {
    saveExams(json, _time, id, current) { saved.set(id, json); if (current) pointer = id; return true; },
    loadExams(id) { return saved.get(id === "current" ? pointer : id); },
    listExamSemesters() { return JSON.stringify([...saved].map(([id, json]) => ({id, label: JSON.parse(json).semesterLabel}))); },
    clearSnapshot() { saved.clear(); pointer = null; return true; }
  };
  const api = createExamApi(ctx.session, storage);
  await api.refreshTerms();
  assert.match(ctx.session.diagnostic(), /学期列表/);
  assert.deepEqual(api.terms().map(t => t.id), ["101", "122"]);
  await api.sync("101");
  const urls = ctx.requests.slice(11).map(r => [r.method, r.url.slice(eamsBase.length), r.body]);
  assert.deepEqual(urls.slice(0, 3), [
    ["GET", "/stdExamTable.action", ""],
    ["POST", "/dataQuery.action", "entityId="],
    ["POST", "/stdExamTable.action", "semester.id=101&examBatch.id=102&project.id=44123"]]);
  assert.deepEqual(urls.slice(3).map(([method, url, body]) => [method, url.replace(/&_=[0-9]+$/, "&_=ts"), body]),
    ["77701", "77702"].map(id => ["GET", `/stdExamTable!examTable.action?examBatch.id=${id}&_=ts`, ""]));
  assert.match(ctx.session.diagnostic(), /项目值.*\n.*往期切换（考试）/);
  assert.doesNotMatch(ctx.session.diagnostic(), /77701|77702|44123|88000000001|学期=|[?]/);
  const prior = saved.get("101");
  await api.sync();
  assert.equal(pointer, "102");
  assert.equal(saved.get("101"), prior);
  assert.equal(saved.size, 2);
  const offline = createExamApi({}, storage);
  assert.deepEqual(offline.terms().map(t => t.id), ["101"]);
  assert.equal((await offline.exams("101")).body.stale, true);
  assert.equal((await offline.exams()).body.stale, true);
  await assert.rejects(api.sync("101"), {code: "SWITCH_MISMATCH"});
  assert.equal(ctx.session.count, 2);
  assert.match(ctx.session.diagnostic(), /switch_mismatch/);
  assert.equal(saved.get("101"), prior);
  assert.equal(api.clear(), true);
  assert.equal((await offline.exams("101")).status, 404);
  assert.equal((await offline.exams()).status, 404);
});


test("history diagnostics distinguish fixed list and project failures without echoing content", async () => {
  for (const [calendar, project, kind, count] of [
    [fixtureCalendar.replace(/,semesters:.*(?=,yearIndex)/, ""), null, "semester_list_missing", 2],
    [fixtureCalendar.replace("id:122", "id:101"), null, "semester_list_dup", 2],
    [fixtureCalendar.replace('name:"1"', 'name:"3"'), null, "semester_list_invalid", 2],
    [fixtureCalendar, '<option value="44123">HAZARD_FIXTURE</option>', "project_missing", 3],
    [fixtureCalendar, projectFixture.repeat(2), "project_ambiguous", 3]
  ]) {
    const {session, requests} = gradeRound([defaultTermPage, calendar, project]);
    await assert.rejects(session.grades("101"));
    assert.equal(requests.length, count);
    assert.match(session.diagnostic(), new RegExp(kind));
    assert.doesNotMatch(session.diagnostic(), /44123|HAZARD_FIXTURE|99000000001|[?]/);
  }
  const {session} = gradeRound([defaultTermPage, fixtureCalendar, projectFixture, switchPage("101"), limitedGradeTable]);
  const storage = perTermGradeStorage();
  const api = createGradeApi(session, storage);
  assert.equal(await api.sync("101"), "GRADE_NOT_PUBLISHED");
  assert.equal(api.isUnpublished("101"), true);
  assert.equal(storage.writes, 0);
});

const captchaSwitchPage = (script) => login().replace("</form>",
  '<img id="captchaImg" alt height="40"></form><script>var needCaptcha = ""; ' + script + '</script>');
const enabledPage = captchaSwitchPage('var captchaSwitch = "1";');

test("direct prefetch is credential-free and first POST includes manually entered CAPTCHA", async () => {
  const {session, requests} = create([enabledPage, ...flow().slice(1)]);
  assert.ok((await session.prefetch()).imageDataUrl);
  await assert.rejects(session.start("fixture-user", "fixture-password", " "), {code: "CAPTCHA_INPUT"});
  assert.equal(requests.length, 2);
  for (const {method, url, body} of requests) {
    assert.equal(method, "GET");
    assert.equal(body, "");
    assert.doesNotMatch(url, /fixture-user|fixture-password|FICT|username|password/);
  }
  assert.ok((await session.start("fixture-user", "fixture-password", "FICT")).snapshot);
  assert.equal(new URLSearchParams(requests[2].body).get("captcha"), "FICT");
  assert.deepEqual(requests.map(({method, url}) => `${method} ${new URL(url).pathname.split(";")[0].replace(/%3b.*/i, "")}`), [
    "GET /authserver/login", "GET /authserver/getCaptcha.htl", "POST /authserver/login",
    "GET /eams/ssoLogin.action", "GET /eams/ssoLogin.action", "GET /eams/homeExt.action",
    "GET /eams/courseTableForStd.action", "POST /eams/dataQuery.action", "POST /eams/courseTableForStd!courseTable.action",
  ]);
  assert.doesNotMatch(session.diagnostic(), /fixture-|FICT|fiction|base64|_t=|ticket=/i);
});

test("direct unsupported switch states do not add a GET before the credential POST", async () => {
  for (const page of [captchaSwitchPage('captchaSwitch = "0";'), captchaSwitchPage(''),
    captchaSwitchPage('captchaSwitch = "1"; captchaSwitch = "0";'),
    captchaSwitchPage('captchaSwitch = "1"; captchaSwitch = "1";'),
    captchaSwitchPage('// captchaSwitch = "1";'), captchaSwitchPage('/* captchaSwitch = "1"; */'),
    captchaSwitchPage(`var text = 'captchaSwitch = "1";';`), captchaSwitchPage('captchaSwitch = "10";'),
    login() + '<script>captchaSwitch = 1;</script>']) {
    const {session, requests} = create([page, ...flow().slice(2)]);
    assert.deepEqual(await session.prefetch(), {});
    assert.equal(requests.length, 1);
    assert.ok((await session.start("fixture-user", "fixture-password", "")).snapshot);
    assert.equal(requests.length, 8);
    assert.equal(new URLSearchParams(requests[1].body).has("captcha"), false);
  }
});

test("direct refresh and stale forms fetch new pairs without spending CAPTCHA attempts", async () => {
  let now = 1000;
  const {session, requests, rounds} = create([enabledPage, image, enabledPage, image, enabledPage, image,
    ...flow().slice(2)], {now: () => now});
  await session.prefetch();
  const refresh = await session.prefetch({refresh: true});
  assert.equal(refresh.attempt, 1);
  now += 120_000;
  const expired = await session.start("fixture-user", "fixture-password", "OLD");
  assert.equal(expired.refreshed, true);
  assert.equal(expired.attempt, 1);
  assert.deepEqual(requests.map(x => x.method), Array(6).fill("GET"));
  assert.deepEqual(rounds, ["begin"]);
  await session.start("fixture-user", "fixture-password", "NEW");
  assert.equal(new URLSearchParams(requests[6].body).get("captcha"), "NEW");
});

test("direct prefetched rounds honor the request budget even when only refreshing", async () => {
  const {session, requests} = create(Array.from({length: 8}, () => [enabledPage, image]).flat());
  await session.prefetch();
  for (let i = 0; i < 7; i++) await session.prefetch({refresh: true});
  await assert.rejects(session.prefetch({refresh: true}), {code: "REQUEST_LIMIT"});
  assert.equal(requests.length, 16);
  assert.equal(session.active, false);
});

test("direct server expiry and CAPTCHA errors refresh without replay, password failure stops", async () => {
  const rejected = (body) => ({status: 401, body: enabledPage + `<p>${body}</p>`});
  const {session, requests} = create([enabledPage, image, rejected("登录表单已过期"), enabledPage, image,
    rejected("验证码错误"), enabledPage, image, rejected("密码错误")]);
  await session.prefetch();
  for (const [code, attempt] of [["ONE", 2], ["TWO", 3]]) {
    assert.equal((await session.start("fixture-user", "fixture-password", code)).attempt, attempt);
    assert.equal(session.credentials, null);
  }
  await assert.rejects(session.start("fixture-user", "fixture-password", "THREE"), {code: "BAD_CREDENTIALS"});
  assert.equal(session.credentials, null);
  assert.equal(session.active, false);
  assert.deepEqual(requests.map(x => x.method), ["GET", "GET", "POST", "GET", "GET", "POST", "GET", "GET", "POST"]);
});


test("direct unknown switch retains the successful fallback sequence without extra requests", async () => {
  const required = {status: 401, body: "<p>请输入验证码</p>"};
  const {session, requests} = create([captchaSwitchPage(''), required, enabledPage, ...flow().slice(1)]);
  assert.deepEqual(await session.prefetch(), {});
  assert.ok((await session.start("fixture-user", "fixture-password", "")).imageDataUrl);
  assert.ok((await session.start("fixture-user", "fixture-password", "FICT")).snapshot);
  assert.equal(requests.length, 11);
  assert.deepEqual(requests.slice(0, 5).map(x => x.method), ["GET", "POST", "GET", "GET", "POST"]);
});

test("direct proactive CAPTCHA allows exactly three rejected CAPTCHA POSTs", async () => {
  const wrong = {status: 401, body: "<p>验证码错误</p>"};
  const {session, requests} = create(Array.from({length: 3}, () => [enabledPage, image, wrong]).flat());
  await session.prefetch();
  for (const code of ["ONE", "TWO"]) await session.start("fixture-user", "fixture-password", code);
  await assert.rejects(session.start("fixture-user", "fixture-password", "THREE"), {code: "CAPTCHA_LIMIT"});
  assert.equal(requests.length, 9);
  assert.equal(requests.filter(x => x.method === "POST").length, 3);
  assert.equal(session.active, false);
});

test("direct grade page with no table reports only fixed profile labels, never page text", async () => {
  const html = `<div>FIXTURE_SECRET_TEXT 请先核对 超时 FIXTURE_OTHER</div>
    <form><input type="hidden" name="FIXTURE_FIELD" value="FIXTURE_VALUE"><input type="text" name="x"><input type="weird" name="y"></form>
    <script>var FIXTURE_SCRIPT = "FIXTURE_VALUE"; if (top !== self) { top.location = "FIXTURE_URL"; alert("FIXTURE_ALERT"); }</script>
    <!-- 登录 FIXTURE_COMMENT -->`;
  const {session} = gradeRound([gradeForm(), {status: 200, body: html, headers: {"Content-Type": "text/html; charset=utf-8"}}]);
  await assert.rejects(session.grades(), {code: "GRADE_PAGE"});
  const diagnostic = session.diagnostic();
  assert.match(diagnostic, /grade_result_header_mismatch/);
  assert.match(diagnostic, /页面特征：可见字数 \d+；关键词 \[超时、请先\]；脚本 \[location、top、alert\]；input \{"hidden":1,"text":1,"other":1\}；meta刷新 no/);
  assert.doesNotMatch(JSON.stringify(session.trace) + diagnostic, /FIXTURE|登录|[?]_|semesterId|projectType/);
  assert.match(diagnostic, /耗时：/);
});

test("an evaluation-required grade page is a distinct, non-error outcome that never touches the cache", async () => {
  const gate = `<div>FIXTURE 请先完成评教后再查看成绩</div><input type="hidden" name="a" value="1"><input type="hidden" name="b" value="2">
    <script>if (top !== self) { top.location = "FIXTURE_URL"; }</script>`;
  const initial = JSON.stringify({updatedAt: new Date(0).toISOString(), rows: gradeFixtureRows});
  const storage = perTermGradeStorage();
  storage.saved.set("current", initial);
  const before = [...storage.saved];
  const {session, rounds} = gradeRound([gradeForm(), gate]);
  const api = createGradeApi(session, storage);
  assert.equal(await api.sync(), "GRADE_EVALUATION_REQUIRED");
  assert.equal(api.isUnpublished("current"), true);
  assert.equal(api.unpublishedReason("current"), "GRADE_EVALUATION_REQUIRED");
  assert.deepEqual([...storage.saved], before);
  assert.equal(storage.writes, 0);
  assert.match(session.diagnostic(), /grade_evaluation_required/);
  assert.doesNotMatch(session.diagnostic(), /FIXTURE|[?]_|semesterId/);
  assert.deepEqual(rounds, ["retain"]);
});

test("a vague or large page that merely mentions evaluation is NOT treated as the evaluation gate", async () => {
  const pages = [
    `<div>请先登录并参加评教</div>${"填充".repeat(80)}`,          // too much visible text
    `<div>请先阅读说明</div><input type="hidden" name="a" value="1">`, // no 评教
    `<div>评教已结束</div><input type="hidden" name="a" value="1">`,   // no 请先
    `<table><tr><td>请先完成评教</td></tr></table>`,               // has a table
  ];
  for (const body of pages) {
    const {session} = gradeRound([gradeForm(), body]);
    const api = createGradeApi(session, perTermGradeStorage());
    await assert.rejects(api.sync(), {code: "GRADE_PAGE"});
    assert.doesNotMatch(session.diagnostic(), /grade_evaluation_required/);
  }
});

const evaluationGate = `<div>FIXTURE 请先完成评教</div><input type="hidden" name="a" value="1"><script>top.location = "FIXTURE_URL";</script>`;

test("a gated default term falls back to the newest earlier term and caches only that term", async () => {
  const {session, requests, rounds} = gradeRound([defaultTermPage, evaluationGate,
    fixtureCalendar, projectFixture, switchPage("101"), emptyGradeTable]);
  const storage = perTermGradeStorage();
  const api = createGradeApi(session, storage);
  const result = await api.syncWithFallback();
  assert.equal(result.fellBack, true);
  assert.equal(result.reason, "GRADE_EVALUATION_REQUIRED");
  assert.equal(result.shown, "101");
  assert.equal(result.label, "2098-2099 第 1 学期");
  assert.deepEqual([...storage.saved.keys()], ["101"]);       // default term never written
  assert.equal(api.unpublishedReason("current"), "GRADE_EVALUATION_REQUIRED");
  assert.deepEqual(rounds, ["retain"]);   // single round, never re-login or re-fetch entry
  assert.equal(requests.length, 6);
  assert.equal(requests.filter((r) => r.method === "POST" && /auth/.test(r.url)).length, 0);
  assert.equal((await api.grades("101")).semesterLabel, "2098-2099 第 1 学期");
  await api.refreshTerms();
  assert.equal(requests.length, 6);
  assert.deepEqual(api.terms(), [{id: "101", label: "2098-2099 第 1 学期"}, {id: "122", label: "2097-2098 第 2 学期"}]);
});

test("fallback shows the reminder when the newest earlier term is gated too, writing nothing", async () => {
  const {session, requests} = gradeRound([defaultTermPage, evaluationGate,
    fixtureCalendar, projectFixture, switchPage("101"), evaluationGate]);
  const storage = perTermGradeStorage();
  const api = createGradeApi(session, storage);
  const result = await api.syncWithFallback();
  assert.equal(result.fellBack, false);
  assert.equal(result.reason, "GRADE_EVALUATION_REQUIRED");
  assert.equal(storage.writes, 0);
  assert.equal(requests.length, 6);
  assert.deepEqual([...storage.saved.keys()], []);
});

test("a gated explicitly chosen past term never falls back to another term", async () => {
  const {session, requests} = gradeRound([defaultTermPage, fixtureCalendar,
    defaultTermPage, projectFixture, switchPage("101"), evaluationGate]);
  const storage = perTermGradeStorage();
  const api = createGradeApi(session, storage);
  await api.refreshTerms();
  const before = requests.length;
  const result = await api.syncWithFallback("101");
  assert.equal(result.fellBack, false);
  assert.equal(result.shown, "101");
  assert.equal(requests.length - before, 4);   // skipped redundant semesterCalendar round
  assert.equal(storage.writes, 0);
});

test("a published default term syncs normally without any fallback", async () => {
  const {session, rounds} = gradeRound([defaultTermPage, emptyGradeTable]);
  const storage = perTermGradeStorage();
  const api = createGradeApi(session, storage);
  const result = await api.syncWithFallback();
  assert.equal(result.fellBack, false);
  assert.equal(result.reason, null);
  assert.deepEqual(rounds, ["retain"]);
  assert.deepEqual([...storage.saved.keys()], ["current"]);
});

test("direct login prefetches captcha in background without blocking credentials until first submit", async () => {
  const vm = require("node:vm");
  const nodes = new Map();
  const listeners = new Map();
  const makeNode = (id) => ({
    id, hidden: true, disabled: false, value: "", checked: false, textContent: "", focused: false,
    attrs: new Map(), labels: [{}], classList: {}, dataset: {},
    addEventListener(type, fn) { listeners.set(`${id}:${type}`, fn); },
    replaceChildren() {}, append() {}, focus() { this.focused = true; }, reset() { this.value = ""; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); if (k === "src") delete this.src; },
    hasAttribute(k) { return k === "src" ? typeof this.src === "string" : this.attrs.has(k); },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  let resolvePrefetch;
  const prefetchReady = new Promise((resolve) => { resolvePrefetch = resolve; });
  const calls = [];
  const fakeSession = {
    active: false, challenge: null, prepared: null, authResult: null, trace: [],
    diagnostic: () => "",
    stop() { this.active = false; this.challenge = null; this.prepared = null; },
    async prefetch() {
      calls.push("prefetch");
      await prefetchReady;
      this.active = true;
      this.prepared = {fetchedAt: Date.now()};
      this.challenge = {execution: "e1s1", hasCaptcha: true};
      return {imageDataUrl: "data:image/png;base64,ZmFrZQ==", attempt: 1};
    },
    async start(username, password, code) {
      calls.push(["start", username, password, code]);
      this.challenge = null;
      return {snapshot: {updatedAt: "2026-12-02T10:00:00Z", semesterId: "2026-1"}};
    },
  };
  const hooks = {
    KegeApi: {handle: () => ({status: 200})},
    KegeAppReload: async () => {},
    KegeSession: {SessionError: class extends Error {}},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), {
    document: {getElementById: get}, window: hooks,
    Option: function (label, value) { Object.assign(this, {label, value}); },
    NativeBridge: {authBase: () => authBase, eamsBase: () => eamsBase, beginRound: () => true, endRound() {},
      beginExamRound() {}, beginGradeRound() {}, finishRound() {}},
    NativeStorage: Object.assign(gradeStorage(), {
      clearCredentials: () => true, loadCredentials: () => "", listSemesters: () => "[]",
      saveSnapshot: () => true, saveCredentials: () => true,
    }),
    KegeDirect: {
      DirectSession: function () { return fakeSession; },
      createGradeApi: () => ({terms: () => [], grades: async () => null, isUnpublished: () => false, reset() {}, syncWithFallback: async () => ({reason: null})}),
      createExamApi: () => ({terms: () => [], exams: async () => null, clear: () => true, sync: async () => {}}),
    },
    KegeBridge: {createNativeRequest: () => async () => ({status: 200, body: ""})},
    KegeExams: {createView: () => ({enter() {}, leave() {}})},
    KegeGrades: {createView: () => ({enter() {}, leave() {}})},
    KegeApi: hooks.KegeApi, KegeSession: hooks.KegeSession,
  });

  hooks.KegeNetworkLogin.show();
  assert.deepEqual(calls, ["prefetch"]);
  assert.equal(get("credentials").disabled, false);
  assert.equal(get("submit").disabled, false);
  assert.equal(get("challenge").hidden, true);

  resolvePrefetch();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(get("challenge").hidden, true);
  assert.equal(get("captcha-image").src, "data:image/png;base64,ZmFrZQ==");

  get("username").value = "20240001";
  get("password").value = "secret";
  await listeners.get("direct-form:submit")({preventDefault() {}});
  assert.deepEqual(calls, ["prefetch"]);
  assert.equal(get("challenge").hidden, false);
  assert.equal(get("challenge").disabled, false);
  assert.equal(get("captcha").focused, true);

  get("captcha").value = "ABCD";
  await listeners.get("direct-form:submit")({preventDefault() {}});
  assert.deepEqual(calls, ["prefetch", ["start", "20240001", "secret", "ABCD"]]);
});

test("direct login prioritizes current exams/grades, precaches uncached past grades, and prompts on expired refresh", async () => {
  const vm = require("node:vm");
  const {SessionError: DirectSessionError} = require("../web/native/session.js");
  const nodes = new Map();
  const listeners = new Map();
  const clicked = [];
  const makeNode = (id) => ({
    id, hidden: true, disabled: false, value: id.endsWith("-picker") ? "current" : "", checked: false,
    textContent: "", focused: false, inert: false,
    attrs: new Map(), labels: [{}], classList: {}, dataset: {},
    addEventListener(type, fn) { listeners.set(`${id}:${type}`, fn); },
    replaceChildren(...items) { this.children = items; }, append() {}, focus() { this.focused = true; },
    click() { clicked.push(id); }, reset() { this.value = ""; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); if (k === "src") delete this.src; },
    hasAttribute(k) { return k === "src" ? typeof this.src === "string" : this.attrs.has(k); },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  const order = [];
  let failRefreshWithExpired = false;
  const cachedPast = new Set(["101"]);
  const fakeSession = {
    active: false, challenge: null, prepared: {fetchedAt: Date.now()}, authResult: null, trace: [],
    diagnostic: () => "",
    stop() { this.active = false; this.challenge = null; this.prepared = null; },
    async prefetch() { return {}; },
    async start() { return {snapshot: {updatedAt: "2026-12-02T10:00:00Z", semesterId: "2026-1"}}; },
  };
  const hooks = {
    KegeApi: {handle: () => ({status: 200})},
    KegeAppReload: async () => {},
    KegeSession: {SessionError: DirectSessionError},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), {
    document: {getElementById: get}, window: hooks,
    Option: function (label, value) { Object.assign(this, {label, value}); },
    NativeBridge: {authBase: () => authBase, eamsBase: () => eamsBase, beginRound: () => true, endRound() {},
      beginExamRound() {}, beginGradeRound() {}, finishRound() {}},
    NativeStorage: Object.assign(gradeStorage(), {
      clearCredentials: () => true, loadCredentials: () => "", listSemesters: () => "[]",
      saveSnapshot: () => true, saveCredentials: () => true,
    }),
    KegeDirect: {
      DirectSession: function () { return fakeSession; },
      createGradeApi: () => ({
        terms: () => [{id: "101", label: "2025-2026 第 2 学期"}, {id: "100", label: "2025-2026 第 1 学期"}],
        async refreshTerms() { order.push("grade:terms"); },
        async grades(id) { return cachedPast.has(id) ? {updatedAt: "2026-12-02T00:00:00Z", rows: []} : null; },
        isUnpublished: () => false,
        reset() {},
        async sync(id) { order.push(`grade:sync:${id}`); cachedPast.add(id); },
        async syncWithFallback(id) {
          if (failRefreshWithExpired) throw new DirectSessionError("AUTH_REQUIRED", "会话过期");
          order.push(`grade:current:${id}`);
          return {reason: null};
        },
      }),
      createExamApi: () => ({
        terms: () => [],
        exams: async () => null,
        clear: () => true,
        async sync(id) {
          if (failRefreshWithExpired) throw new DirectSessionError("AUTH_REQUIRED", "会话过期");
          order.push(`exam:${id}`);
        },
      }),
    },
    KegeBridge: {createNativeRequest: () => async () => ({status: 200, body: ""})},
    KegeExams: {createView: () => ({enter() {}, leave() {}})},
    KegeGrades: {createView: () => ({enter() {}, leave() {}})},
    KegeApi: hooks.KegeApi, KegeSession: hooks.KegeSession,
  });

  get("username").value = "20240001";
  get("password").value = "secret";
  await listeners.get("direct-form:submit")({preventDefault() {}});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(order, ["exam:current", "grade:current:current", "grade:terms", "grade:sync:100"]);

  failRefreshWithExpired = true;
  get("grade-refresh").onclick();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(get("session-expired-dialog").hidden, false);
  assert.equal(get("app").inert, true);
  assert.equal(get("expired-goto-settings").focused, true);

  get("expired-goto-settings").onclick();
  assert.equal(get("session-expired-dialog").hidden, true);
  assert.equal(get("app").inert, false);
  assert.deepEqual(clicked, ["settings-entry", "settings-row-account"]);
});

test("direct session extracts homeExt name/id and parses studentDetail in retained round", async () => {
  const detailHtml = fs.readFileSync(path.join(__dirname, "../contract/fixtures/std_detail_synthetic.html"), "utf8");
  const steps = flow();
  steps[5] = '<html><title>教务首页</title><div class="personal-list"><a class="personal-name"> 示例同学(190000000001) </a></div></html>';
  steps.push(detailHtml);
  let profileStarted = 0;
  const {session, rounds} = create(steps, {
    beginProfileRound() { profileStarted++; rounds.push("beginProfile"); return true; },
    finishRound() { rounds.push("finish"); },
  });
  await start(session);
  const {profile} = await session.submitCaptcha("FICT");
  assert.equal(profile.name, "示例同学");
  assert.equal(profile.studentId, "190000000001");
  const full = await session.studentDetail();
  assert.equal(profileStarted, 1);
  assert.equal(full.college, "示例工学院");
  assert.equal(full.major, "示例工程");
  assert.equal(full.className, "2401");
  assert.deepEqual(rounds, ["begin", "finish", "beginProfile", "finish"]);
});

test("direct app reuses cached profile for same studentId and scopes FLAG_SECURE to login", async () => {
  const vm = require("node:vm");
  const {SessionError: DirectSessionError} = require("../web/native/session.js");
  const nodes = new Map();
  const listeners = new Map();
  const makeNode = (id) => ({
    id, hidden: true, disabled: false, value: id.endsWith("-picker") ? "current" : "", checked: false,
    textContent: "", focused: false, inert: false,
    attrs: new Map(), labels: [{}], classList: {}, dataset: {},
    addEventListener(type, fn) { listeners.set(`${id}:${type}`, fn); },
    replaceChildren(...items) { this.children = items; }, append() {}, focus() { this.focused = true; },
    click() {}, reset() { this.value = ""; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); if (k === "src") delete this.src; },
    hasAttribute(k) { return k === "src" ? typeof this.src === "string" : this.attrs.has(k); },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  let savedProfile = JSON.stringify({
    studentId: "190000000001", name: "示例同学", role: "学生", gender: "男", education: "本科",
    college: "示例工学院", major: "示例工程", className: "2401",
    enrollDate: "2024-09-01", graduateDate: "2028-07-01"
  });
  let detailCalls = 0;
  let saveProfileCalls = 0;
  const secureStates = [];
  const fakeSession = {
    active: false, challenge: null, prepared: {fetchedAt: Date.now()}, authResult: null, trace: [],
    diagnostic: () => "",
    stop() { this.active = false; this.challenge = null; this.prepared = null; },
    async prefetch() { return {}; },
    async start(user) {
      return {
        snapshot: {updatedAt: "2026-12-03T10:00:00Z", semesterId: "2026-1"},
        profile: {studentId: user, name: "示例同学", role: "学生", updatedAt: "2026-12-03T10:00:00Z"}
      };
    },
    async studentDetail() {
      detailCalls++;
      return {
        studentId: "190000000002", name: "新同学", role: "学生",
        college: "新学院", major: "新专业", className: "2402"
      };
    },
  };
  const hooks = {
    KegeApi: {handle: () => ({status: 200})},
    KegeAppReload: async () => { get("login").hidden = true; get("app").hidden = false; },
    KegeSession: {SessionError: DirectSessionError},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), {
    document: {getElementById: get, querySelector: () => null, documentElement: {contains: () => true}},
    window: hooks,
    setTimeout: () => 0,
    Option: function (label, value) { Object.assign(this, {label, value}); },
    NativeBridge: {authBase: () => authBase, eamsBase: () => eamsBase, beginRound: () => true, endRound() {},
      beginExamRound() {}, beginGradeRound() {}, beginProfileRound: () => true, finishRound() {}},
    NativeStorage: Object.assign(gradeStorage(), {
      clearCredentials: () => true, loadCredentials: () => "", listSemesters: () => "[]",
      saveSnapshot: () => true, saveCredentials: () => true,
      loadProfile: () => savedProfile,
      saveProfile: (json) => { saveProfileCalls++; savedProfile = json; return true; },
    }),
    KegeDirectUpdate: {
      defaultManifestUrl: () => "",
      currentVersionName: () => "1.3.1",
      currentBundleRevision: () => 1,
      setScreenSecure: (flag) => secureStates.push(flag),
    },
    KegeDirect: {
      DirectSession: function () { return fakeSession; },
      createGradeApi: () => ({terms: () => [], async refreshTerms() {}, async grades() { return null; },
        isUnpublished: () => false, reset() {}, async sync() {}, async syncWithFallback() { return {reason: null}; }}),
      createExamApi: () => ({terms: () => [], exams: async () => null, clear: () => true, async sync() {}}),
    },
    KegeBridge: {createNativeRequest: () => async () => ({status: 200, body: ""})},
    KegeExams: {createView: () => ({enter() {}, leave() {}})},
    KegeGrades: {createView: () => ({enter() {}, leave() {}})},
    KegeApi: hooks.KegeApi, KegeSession: hooks.KegeSession,
  });

  // Same studentId re-login: reuses local cached profile and skips studentDetail()
  assert.equal(get("profile-journey").hidden, false);
  assert.match(get("profile-journey-text").textContent, /^你好，示例同学，这是你在陕理工的第 \d+ 天，距离毕业还有 \d+ 天$/);
  assert.equal(get("profile-detail-name").textContent, "示例同学");
  assert.equal(get("profile-gender").textContent, "男");
  assert.equal(get("profile-education").textContent, "本科");
  hooks.KegeDirectSync();
  assert.equal(secureStates.at(-1), true);
  get("username").value = "190000000001";
  get("password").value = "secret";
  await listeners.get("direct-form:submit")({preventDefault() {}});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(detailCalls, 0);
  assert.equal(saveProfileCalls, 0);
  assert.equal(secureStates.at(-1), false);

  // Different studentId login: fetches studentDetail() and updates cached profile
  fakeSession.prepared = {fetchedAt: Date.now()};
  get("username").value = "190000000002";
  get("password").value = "secret";
  await listeners.get("direct-form:submit")({preventDefault() {}});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(detailCalls, 1);
  assert.equal(JSON.parse(savedProfile).college, "新学院");
});

test("direct resumeTimetable supports EAMS cookie reuse, silent CAS SSO fallback, and full expiry", async () => {
  const ssoSteps = flow().slice(2, 6);
  // Level 1: direct EAMS reuse (3 requests)
  {
    let hasAuth = true, hasEams = true;
    const {session, requests, rounds} = create([page, calendar, data], {
      beginResumeRound() { rounds.push("resume"); return hasAuth || hasEams; },
      finishRound() { rounds.push("retain"); },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      hasEamsSession: () => hasEams,
      clearEamsCookies: () => { hasEams = false; rounds.push("clearEams"); },
      clearAuthCookies: () => { hasAuth = false; rounds.push("clearAuth"); },
    });
    const res = await session.resumeTimetable();
    assert.equal(res.restored, true);
    assert.equal(res.restoredBy, "eams");
    assert.equal(res.snapshot.semesterId, "3");
    assert.equal(requests.length, 3);
    assert.deepEqual(rounds, ["resume", "retain"]);
    assert.equal(hasAuth, true);
    assert.equal(hasEams, true);
  }

  // Level 2: EAMS expired (302), silent CAS SSO succeeds
  {
    let hasAuth = true, hasEams = true;
    const {session, requests, rounds} = create([go(authBase + "/login"), ...ssoSteps, page, calendar, data], {
      beginResumeRound() { rounds.push("resume"); return hasAuth || hasEams; },
      finishRound() { rounds.push("retain"); hasEams = true; },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      hasEamsSession: () => hasEams,
      clearEamsCookies: () => { hasEams = false; rounds.push("clearEams"); },
      clearAuthCookies: () => { hasAuth = false; rounds.push("clearAuth"); },
    });
    const res = await session.resumeTimetable();
    assert.equal(res.restored, true);
    assert.equal(res.restoredBy, "sso");
    assert.equal(res.snapshot.semesterId, "3");
    assert.equal(requests.length, 8);
    assert.equal(requests[1].method, "GET");
    assert.equal(new URL(requests[1].url).pathname, "/authserver/login");
    assert.deepEqual(rounds, ["resume", "clearEams", "retain"]);
    assert.equal(hasAuth, true);
    assert.equal(hasEams, true);
  }

  // Level 2 skip: hasEamsSession() === false skips EAMS probe and starts at silent SSO
  {
    let hasAuth = true, hasEams = false;
    const {session, requests, rounds} = create([...ssoSteps, page, calendar, data], {
      beginResumeRound() { rounds.push("resume"); return hasAuth || hasEams; },
      finishRound() { rounds.push("retain"); hasEams = true; },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      hasEamsSession: () => hasEams,
      clearEamsCookies: () => { hasEams = false; rounds.push("clearEams"); },
      clearAuthCookies: () => { hasAuth = false; rounds.push("clearAuth"); },
    });
    const res = await session.resumeTimetable();
    assert.equal(res.restored, true);
    assert.equal(res.restoredBy, "sso");
    assert.equal(requests.length, 7);
    assert.equal(new URL(requests[0].url).pathname, "/authserver/login");
    assert.deepEqual(rounds, ["resume", "retain"]);
  }

  // Level 3: both EAMS and CAS expired -> clears both jars and returns restored=false
  {
    let hasAuth = true, hasEams = true;
    const {session, rounds} = create([go(authBase + "/login"), login(false)], {
      beginResumeRound() { rounds.push("resume"); return hasAuth || hasEams; },
      finishRound() { rounds.push("retain"); },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      hasEamsSession: () => hasEams,
      clearEamsCookies: () => { hasEams = false; rounds.push("clearEams"); },
      clearAuthCookies: () => { hasAuth = false; rounds.push("clearAuth"); },
    });
    const res = await session.resumeTimetable();
    assert.deepEqual(res, {restored: false, reason: "expired"});
    assert.deepEqual(rounds, ["resume", "clearEams", "clearAuth", "end"]);
    assert.equal(hasAuth, false);
    assert.equal(hasEams, false);
  }

  // Transient transport failure preserves persisted session
  {
    let hasAuth = true, hasEams = true;
    const {session, rounds} = create([{status: 599, reason: "timeout_read"}], {
      beginResumeRound() { rounds.push("resume"); return true; },
      finishRound() { rounds.push("retain"); },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      hasEamsSession: () => hasEams,
    });
    await assert.rejects(session.resumeTimetable(), {code: "TRANSPORT"});
    assert.deepEqual(rounds, ["resume", "retain"]);
    assert.equal(hasAuth, true);
    assert.equal(hasEams, true);
  }
});

test("direct exams and grades perform one-shot silent SSO retry when auth cookie is valid", async () => {
  const ssoSteps = flow().slice(2, 6);

  // Case 1: EAMS cookie expired locally (beginExamRound false) -> silent SSO -> exams succeeds
  {
    let hasAuth = true, hasEams = false;
    const {session, rounds} = create([...ssoSteps, currentExamPage, examTable, emptyExams], {
      beginResumeRound() { rounds.push("resume"); return hasAuth; },
      beginExamRound() { rounds.push("exam"); return hasEams; },
      finishRound() { rounds.push("retain"); hasEams = true; },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      clearEamsCookies: () => { hasEams = false; rounds.push("clearEams"); },
      clearAuthCookies: () => { hasAuth = false; rounds.push("clearAuth"); },
    });
    const exams = await session.exams();
    assert.equal(exams.batches.length, 2);
    assert.deepEqual(rounds, ["exam", "resume", "retain", "exam", "retain"]);
  }

  // Case 2: EAMS cookie rejected by server (302) -> preserves auth -> silent SSO -> exams succeeds
  {
    let hasAuth = true, hasEams = true;
    const {session, rounds} = create([go(authBase + "/login"), ...ssoSteps, currentExamPage, examTable, emptyExams], {
      beginResumeRound() { rounds.push("resume"); return hasAuth; },
      beginExamRound() { rounds.push("exam"); return hasEams; },
      finishRound() { rounds.push("retain"); hasEams = true; },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      clearEamsCookies: () => { hasEams = false; rounds.push("clearEams"); },
      clearAuthCookies: () => { hasAuth = false; rounds.push("clearAuth"); },
    });
    const exams = await session.exams();
    assert.equal(exams.batches.length, 2);
    assert.deepEqual(rounds, ["exam", "clearEams", "retain", "resume", "retain", "exam", "retain"]);
  }

  // Case 3: Grades rejected by server and CAS also expired -> clears session & throws AUTH_REQUIRED once
  {
    let hasAuth = true, hasEams = true;
    const {session, requests, rounds} = create([go(authBase + "/login"), login(false)], {
      beginResumeRound() { rounds.push("resume"); return hasAuth; },
      beginGradeRound() { rounds.push("grade"); return hasEams; },
      finishRound() { rounds.push("retain"); hasEams = true; },
      endRound() { rounds.push("end"); hasAuth = hasEams = false; },
      hasAuthSession: () => hasAuth,
      clearEamsCookies: () => { hasEams = false; rounds.push("clearEams"); },
      clearAuthCookies: () => { hasAuth = false; rounds.push("clearAuth"); },
    });
    await assert.rejects(session.grades(), {code: "AUTH_REQUIRED"});
    assert.equal(requests.length, 2);
    assert.deepEqual(rounds, ["grade", "clearEams", "retain", "resume", "clearAuth", "end"]);
    assert.equal(hasAuth, false);
    assert.equal(hasEams, false);
  }
});

test("direct app runs silent sync via resumeTimetable, handles expiry/relogin, and clears cookie session on logout", async () => {
  const vm = require("node:vm");
  const {SessionError: DirectSessionError} = require("../web/native/session.js");
  const nodes = new Map();
  const listeners = new Map();
  const makeNode = (id) => ({
    id, hidden: true, disabled: false, value: id.endsWith("-picker") ? "current" : "", checked: false,
    textContent: "", focused: false, inert: false,
    attrs: new Map(), labels: [{}], classList: {}, dataset: {},
    addEventListener(type, fn) { listeners.set(`${id}:${type}`, fn); },
    replaceChildren(...items) { this.children = items; }, append() {}, focus() { this.focused = true; },
    click() {}, reset() { this.value = ""; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); if (k === "src") delete this.src; },
    hasAttribute(k) { return k === "src" ? typeof this.src === "string" : this.attrs.has(k); },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  let savedSession = true;
  let resumeResult = {restored: true, restoredBy: "eams", snapshot: {updatedAt: "2026-12-04T05:00:00Z", semesterId: "2026-1"}};
  const events = [];
  const fakeSession = {
    active: false, challenge: null, prepared: {fetchedAt: Date.now()}, authResult: null, trace: [],
    diagnostic: () => "",
    setPersist(flag) { events.push(["setPersist", flag]); },
    stop() { events.push("stop"); this.active = false; this.challenge = null; this.prepared = null; },
    async prefetch() { events.push("prefetch"); return {}; },
    async start() { events.push("start"); return {snapshot: {updatedAt: "2026-12-04T05:00:00Z", semesterId: "2026-1"}}; },
    async resumeTimetable() { events.push("resumeTimetable"); return resumeResult; },
  };
  const hooks = {
    KegeApi: {handle: () => ({status: 200})},
    KegeAppReload: async () => { get("login").hidden = true; get("app").hidden = false; },
    KegeSession: {SessionError: DirectSessionError},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), {
    document: {getElementById: get, querySelector: () => null, documentElement: {contains: () => true}},
    window: hooks,
    setTimeout: () => 0,
    Option: function (label, value) { Object.assign(this, {label, value}); },
    NativeBridge: {
      authBase: () => authBase, eamsBase: () => eamsBase,
      beginRound: () => true, endRound() { events.push("endRound"); },
      beginExamRound() {}, beginGradeRound() {}, finishRound() {},
      hasSavedSession: () => savedSession,
      clearSession: () => { events.push("clearSession"); savedSession = false; return true; },
    },
    NativeStorage: Object.assign(gradeStorage(), {
      clearCredentials: () => true, loadCredentials: () => "", listSemesters: () => "[]",
      saveSnapshot: () => true, saveCredentials: () => true,
    }),
    KegeDirect: {
      DirectSession: function () { return fakeSession; },
      createGradeApi: () => ({terms: () => [], async refreshTerms() {}, async grades() { return null; },
        isUnpublished: () => false, reset() {}, async sync() {}, async syncWithFallback() { return {reason: null}; }}),
      createExamApi: () => ({terms: () => [], exams: async () => null, clear: () => true, async sync() {}}),
    },
    KegeBridge: {createNativeRequest: () => async () => ({status: 200, body: ""})},
    KegeExams: {createView: () => ({enter() {}, leave() {}})},
    KegeGrades: {createView: () => ({enter() {}, leave() {}})},
    KegeApi: hooks.KegeApi, KegeSession: hooks.KegeSession,
  });

  // 1. Silent sync unlocks UI immediately without showing #login, then finishes background exam/grade sync
  get("login").hidden = true;
  get("app").hidden = false;
  await hooks.KegeDirectSync();
  assert.ok(events.includes("resumeTimetable"));
  assert.equal(events.includes("prefetch"), false);
  assert.equal(get("login").hidden, true);
  assert.equal(get("submit").disabled, false);
  assert.equal(get("sync-status").textContent, "课表已同步，正在后台更新考试与成绩…");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(get("sync-status").textContent, "最新课表、考试和成绩已同步。");

  // 2. Expired saved session falls back to #login with expired status
  resumeResult = {restored: false, reason: "expired"};
  await hooks.KegeDirectSync();
  assert.equal(get("login").hidden, false);
  assert.equal(get("sync-status").textContent, "登录状态已过期，请重新登录。");

  // 3. Form submit passes remember flag to setPersist before start()
  get("remember").checked = true;
  get("username").value = "190000000001";
  get("password").value = "secret";
  await listeners.get("direct-form:submit")({preventDefault() {}});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(events.some((e) => Array.isArray(e) && e[0] === "setPersist" && e[1] === true));

  // 4. Relogin forces login page & clears active session even if savedSession is true
  savedSession = true;
  events.length = 0;
  hooks.KegeDirectRelogin();
  assert.equal(get("login").hidden, false);
  assert.ok(events.includes("stop"));

  // 5. Logout calls clearSession()
  events.length = 0;
  assert.equal(hooks.KegeDirectLogout().status, 200);
  assert.ok(events.includes("clearSession"));
});

test("direct detects ORA-00257 database error without clearing retained session", async () => {
  const {session, rounds} = gradeRound(["<html><body>ORA-00257: archiver error</body></html>"]);
  await assert.rejects(session.grades(), {code: "SCHOOL_DB_ERROR"});
  assert.match(session.diagnostic(), /school_db_error/);
  assert.deepEqual(rounds, ["retain"]);
});

test("direct historyGrades fetches all past terms in one request and syncHistory populates per-term storage", async () => {
  const historyHtml = fs.readFileSync(path.join(__dirname, "../contract/fixtures/grades_synthetic.html"), "utf8");
  const calendarPayload = '{yearDom:"y",termDom:"t",semesters:{y0:[{id:999,schoolYear:"2033-2034",name:"1"},{id:998,schoolYear:"2032-2033",name:"2"},{id:997,schoolYear:"2032-2033",name:"1"},{id:996,schoolYear:"2031-2032",name:"2"}]},yearIndex:"0",termIndex:"0",semesterId:"999"}';
  const {session, requests, rounds} = create([gradeForm(), calendarPayload, historyHtml], {
    beginGradeRound: () => true,
    finishRound: () => rounds.push("retain"),
  });
  const saved = new Map();
  const storage = {
    saveGrades(json, _at, key) { saved.set(key, json); return true; },
    loadGrades(key) { return saved.get(key) || ""; },
    listGradeSemesters() { return JSON.stringify([...saved].map(([id, json]) => ({id, label: JSON.parse(json).semesterLabel}))); },
  };
  const api = createGradeApi(session, storage);
  const ok = await api.syncHistory();
  assert.equal(ok, true);
  assert.equal(requests.length, 3);
  assert.equal(new URL(requests[2].url).pathname, "/eams/teach/grade/course/person!historyCourseGrade.action");
  assert.equal(new URL(requests[2].url).searchParams.get("projectType"), "MAJOR");
  assert.deepEqual(rounds, ["retain"]);
  assert.deepEqual(api.terms().map(t => t.id), ["998", "997"]);
  assert.deepEqual(api.populatedTerms().map(t => t.id), ["998", "997"]);
  assert.equal(api.hasCurrentGrades(), false);
  assert.equal((await api.grades("998")).semesterLabel, "2032-2033 第 2 学期");
  assert.equal((await api.grades("998")).rows.length, 3);
  assert.equal((await api.grades("997")).semesterLabel, "2032-2033 第 1 学期");
  assert.equal((await api.grades("997")).rows.length, 1);
  assert.equal(saved.has("999"), false); // current term stays excluded from past terms list
  assert.equal(saved.has("996"), false); // empty past term stays excluded
});

test("direct populatedTerms excludes empty cached terms and fallback empty older terms", async () => {
  const {session} = gradeRound([defaultTermPage, evaluationGate,
    fixtureCalendar, projectFixture, switchPage("101"), emptyGradeTable]);
  const storage = perTermGradeStorage();
  storage.saved.set("122", JSON.stringify({
    updatedAt: new Date(0).toISOString(),
    rows: [],
    semesterLabel: "2097-2098 第 2 学期",
  }));
  const api = createGradeApi(session, storage);
  const res = await api.syncWithFallback();
  assert.equal(res.fellBack, true);
  assert.equal(api.hasCurrentGrades(), false);
  assert.deepEqual(api.populatedTerms(), []);
  storage.saved.set("101", JSON.stringify({
    updatedAt: new Date().toISOString(),
    rows: gradeFixtureRows.map(r => ({...r, semester: "2098-2099 1"})),
    semesterLabel: "2098-2099 第 1 学期",
  }));
  const reopened = createGradeApi({}, storage);
  assert.equal(reopened.hasCurrentGrades(), false);
  assert.deepEqual(reopened.populatedTerms(), [{id: "101", label: "2098-2099 第 1 学期"}]);
});

test("direct smart semester reuse skips dataQuery.action when cached semester matches current date", async () => {
  const pageWithCal = 'addInput(form,"ids","42"); <script>jQuery("#semesterBar9Semester").semesterCalendar({empty:"true",value:"222"});</script>';
  const pageWithInput = 'addInput(form,"ids","42"); <input type="hidden" name="semester.id" value="222"><input id="semesterBar9Semester">';
  for (const html of [pageWithCal, pageWithInput]) {
    const {session, requests} = create([html, data], {
      beginResumeRound: () => true,
      hasEamsSession: () => true,
      finishRound: () => {},
      month: () => 12,
      year: () => 2026,
      cachedSemesters: () => [{id: "222", label: "2026-2027 · 第 1 学期"}],
    });
    const res = await session.resumeTimetable();
    assert.equal(res.restored, true);
    assert.equal(res.restoredBy, "eams");
    assert.equal(res.snapshot.semesterId, "222");
    assert.equal(res.snapshot.semesterLabel, "2026-2027 · 第 1 学期");
    assert.deepEqual(requests.map(({method, url}) => [method, new URL(url).pathname]), [
      ["GET", "/eams/courseTableForStd.action"],
      ["POST", "/eams/courseTableForStd!courseTable.action"],
    ]);
  }
});

test("direct smart semester reuse falls back to dataQuery.action when cached term is stale or missing", async () => {
  const pageWithCal = 'addInput(form,"ids","42"); <input id="semesterBar9Semester"><script>jQuery("#semesterBar9Semester").semesterCalendar({empty:"true",value:"222"});</script>';
  for (const cached of [
    [{id: "222", label: "2025-2026 · 第 2 学期"}],
    [{id: "999", label: "2026-2027 · 第 1 学期"}],
  ]) {
    const {session, requests} = create([pageWithCal, calendar, data], {
      beginResumeRound: () => true,
      hasEamsSession: () => true,
      finishRound: () => {},
      month: () => 11,
      year: () => 2098,
      cachedSemesters: () => cached,
    });
    const res = await session.resumeTimetable();
    assert.equal(res.restored, true);
    assert.equal(res.snapshot.semesterId, "3");
    assert.deepEqual(requests.map(({method, url}) => [method, new URL(url).pathname]), [
      ["GET", "/eams/courseTableForStd.action"],
      ["POST", "/eams/dataQuery.action"],
      ["POST", "/eams/courseTableForStd!courseTable.action"],
    ]);
  }
});

test("diagnostics stay hidden by default and toggle on/off via 5 version taps", async () => {
  const vm = require("node:vm");
  const nodes = new Map();
  const listeners = new Map();
  const store = new Map();
  const mockLocalStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const makeNode = (id) => ({
    id, hidden: true,
    disabled: false, value: "", checked: false, textContent: "", focused: false,
    attrs: new Map(), labels: [{}], classList: {}, dataset: {},
    addEventListener(type, fn) {
      const list = listeners.get(`${id}:${type}`) || [];
      list.push(fn);
      listeners.set(`${id}:${type}`, list);
    },
    click() {
      for (const fn of listeners.get(`${id}:click`) || []) fn();
      if (typeof this.onclick === "function") this.onclick();
    },
    replaceChildren() {}, append() {}, focus() { this.focused = true; }, reset() { this.value = ""; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); if (k === "src") delete this.src; },
    hasAttribute(k) { return k === "src" ? typeof this.src === "string" : this.attrs.has(k); },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  const fakeDiag = "诊断：#1 preflight GET https authserver.snut.edu.cn /authserver/login HTTP 0 network_error";
  const fakeSession = {
    active: false, challenge: null, prepared: null, authResult: null, trace: [],
    diagnostic: () => fakeDiag,
    stop() {},
    async prefetch() { throw new Error("network"); },
  };
  const hooks = {
    KegeApi: {handle: () => ({status: 200})},
    KegeAppReload: async () => {},
    KegeSession: {SessionError: class extends Error {}},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), {
    document: {getElementById: get, querySelector: () => null},
    window: hooks,
    localStorage: mockLocalStorage,
    KegeDirectUpdate: {
      defaultManifestUrl: () => "https://example.com/version.json",
      currentVersionName: () => "1.3.4",
      currentBundleRevision: () => 10,
    },
    Option: function (label, value) { Object.assign(this, {label, value}); },
    NativeBridge: {authBase: () => authBase, eamsBase: () => eamsBase, beginRound: () => true, endRound() {},
      beginExamRound() {}, beginGradeRound() {}, finishRound() {}},
    NativeStorage: Object.assign(gradeStorage(), {
      clearCredentials: () => true, loadCredentials: () => "", listSemesters: () => "[]",
      saveSnapshot: () => true, saveCredentials: () => true,
    }),
    KegeDirect: {
      DirectSession: function () { return fakeSession; },
      createGradeApi: () => ({terms: () => [], populatedTerms: () => [], hasCurrentGrades: () => false, grades: async () => null, isUnpublished: () => false, reset() {}, syncWithFallback: async () => ({reason: null})}),
      createExamApi: () => ({terms: () => [], exams: async () => null, clear: () => true, markCached() {}, sync: async () => { throw new Error("boom"); }}),
    },
    KegeBridge: {createNativeRequest: () => async () => ({status: 200, body: ""})},
    KegeExams: {createView: () => ({enter() {}, leave() {}})},
    KegeGrades: {createView: () => ({enter() {}, leave() {}})},
    KegeApi: hooks.KegeApi, KegeSession: hooks.KegeSession,
    setTimeout, clearTimeout,
  });

  // Default state: diagnostic menu item stays hidden.
  assert.equal(get("settings-item-diagnostic").hidden, true);
  assert.equal(get("sync-diagnostic").hidden, true);

  // Trigger a login prefetch failure -> diagnostic stays hidden from regular users.
  hooks.KegeNetworkLogin.show();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(get("settings-item-diagnostic").hidden, true);
  assert.equal(get("sync-diagnostic").hidden, true);
  assert.equal(get("sync-diagnostic").value, "");
  assert.equal(get("login-diagnostic-slot").hidden, true);

  // Trigger an exam sync failure -> status shows friendly message only, without diagnostic suffix.
  get("login").hidden = true;
  get("sync-exams").click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(get("exam-round-status").textContent, "考试同步失败，已保留本机已有的考试安排。");
  assert.doesNotMatch(get("exam-round-status").textContent, /诊断：#/);

  // 4 taps are not enough.
  for (let i = 0; i < 4; i++) get("update-version").click();
  assert.equal(get("settings-item-diagnostic").hidden, true);
  assert.equal(store.get("kege.direct.diagnosticMode"), undefined);

  // 5th tap enables diagnostic mode and reveals captured diagnostics.
  get("update-version").click();
  assert.equal(store.get("kege.direct.diagnosticMode"), "1");
  assert.equal(get("settings-item-diagnostic").hidden, false);
  assert.equal(get("sync-diagnostic").hidden, false);
  assert.equal(get("sync-diagnostic").value, fakeDiag);
  assert.equal(get("login-diagnostic-slot").hidden, false);
  assert.equal(get("exam-round-status").textContent, `考试同步失败，已保留本机已有的考试安排。 ${fakeDiag}`);
  assert.equal(get("update-status").textContent, "已开启脱敏诊断（返回「我的」查看）");

  // 5 more taps hide diagnostic mode again.
  for (let i = 0; i < 5; i++) get("update-version").click();
  assert.equal(store.has("kege.direct.diagnosticMode"), false);
  assert.equal(get("settings-item-diagnostic").hidden, true);
  assert.equal(get("sync-diagnostic").hidden, true);
  assert.equal(get("sync-diagnostic").value, "");
  assert.equal(get("login-diagnostic-slot").hidden, true);
  assert.equal(get("exam-round-status").textContent, "考试同步失败，已保留本机已有的考试安排。");
  assert.equal(get("update-status").textContent, "已隐藏脱敏诊断");
});

test("createExamApi persists remote exam terms across cold restarts and clears them on logout", async () => {
  const current = examEntryPage("102", entry.replace('value="102"', 'selected value="102"'));
  const ctx = examFlow([current, fixtureCalendar]);
  await loginThenExam(ctx);
  const saved = new Map();
  let pointer;
  const storage = {
    saveExams(json, _time, id, isCurrent) { saved.set(id, json); if (isCurrent) pointer = id; return true; },
    loadExams(id) { return saved.get(id === "current" ? pointer : id); },
    listExamSemesters() { return JSON.stringify([...saved].map(([id, json]) => ({id, label: JSON.parse(json).semesterLabel}))); },
    clearSnapshot() { saved.clear(); pointer = null; return true; }
  };
  const store = new Map();
  const mockLocal = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const api = createExamApi(ctx.session, storage, mockLocal);
  await api.refreshTerms();
  assert.deepEqual(api.terms().map(t => t.id), ["101", "122"]);

  // Cold restart with empty exams storage still preserves persisted past terms.
  const reopened = createExamApi({}, storage, mockLocal);
  assert.deepEqual(reopened.terms().map(t => t.id), ["101", "122"]);
  const missing = await reopened.exams("101");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, "EXAM_NOT_CACHED");

  // Logout / clear wipes persisted terms as well.
  assert.equal(reopened.clear(), true);
  assert.deepEqual(reopened.terms(), []);
  assert.equal(store.size, 0);
});

test("past exam round falls back to first batch option when selected attribute is omitted, still rejecting duplicates", async () => {
  const noSelected = examEntryPage("102", entry);
  const switched = examEntryPage("101", batchSelect("77701"));
  const ctx = examFlow([noSelected, fixtureCalendar, projectFixture, switched, examTable]);
  await loginThenExam(ctx);
  const result = await ctx.session.exams("101");
  assert.equal(result.semesterId, "101");
  assert.equal(result.batches.length, 1);
  assert.equal(ctx.requests.at(-2).body, "semester.id=101&examBatch.id=101&project.id=44123");

  const dupSelected = examEntryPage("102", entry.replaceAll("<option ", "<option selected "));
  const badCtx = examFlow([dupSelected, fixtureCalendar]);
  await loginThenExam(badCtx);
  await assert.rejects(badCtx.session.exams("101"), {code: "EXAM_PAGE"});
});

test("direct post-login refreshes exam terms, precaches up to 2 recent uncached past semesters, and auto-syncs uncached picks", async () => {
  const vm = require("node:vm");
  const {SessionError: DirectSessionError} = require("../web/native/session.js");
  const nodes = new Map();
  const listeners = new Map();
  const makeNode = (id) => ({
    id, hidden: true, disabled: false, value: id.endsWith("-picker") ? "current" : "", checked: false,
    textContent: "", focused: false, inert: false, children: [],
    attrs: new Map(), labels: [{}], classList: {}, dataset: {},
    addEventListener(type, fn) { listeners.set(`${id}:${type}`, fn); },
    replaceChildren(...items) { this.children = items; }, append() {}, focus() { this.focused = true; },
    click() { if (typeof this.onclick === "function") this.onclick(); }, reset() { this.value = ""; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); if (k === "src") delete this.src; },
    hasAttribute(k) { return k === "src" ? typeof this.src === "string" : this.attrs.has(k); },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  const order = [];
  const cachedExams = new Set(["current", "102"]);
  const termList = [
    {id: "103", label: "2026-2027 第 1 学期"},
    {id: "102", label: "2025-2026 第 2 学期"},
    {id: "101", label: "2025-2026 第 1 学期"},
    {id: "100", label: "2024-2025 第 2 学期"},
  ];
  let termsLoaded = false;
  let hasSession = true;
  let examViewEnters = 0;
  let examViewLeaves = 0;
  const fakeSession = {
    active: false, challenge: null, prepared: {fetchedAt: Date.now()}, authResult: null, trace: [],
    diagnostic: () => "",
    stop() { this.active = false; this.challenge = null; this.prepared = null; },
    async prefetch() { return {}; },
    async start() { return {snapshot: {updatedAt: "2026-12-14T08:00:00Z", semesterId: "104"}}; },
  };
  const hooks = {
    KegeApi: {handle: () => ({status: 200})},
    KegeAppReload: async () => { get("login").hidden = true; get("app").hidden = false; },
    KegeSession: {SessionError: DirectSessionError},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../web/native/direct_app.js"), "utf8"), {
    document: {getElementById: get, querySelector: () => null, documentElement: {contains: () => true}},
    window: hooks,
    Option: function (label, value) { Object.assign(this, {label, value}); },
    NativeBridge: {
      authBase: () => authBase, eamsBase: () => eamsBase, beginRound: () => true, endRound() {},
      beginExamRound() {}, beginGradeRound() {}, finishRound() {},
      hasSavedSession: () => hasSession,
    },
    NativeStorage: Object.assign(gradeStorage(), {
      clearCredentials: () => true, loadCredentials: () => "", listSemesters: () => "[]",
      saveSnapshot: () => true, saveCredentials: () => true,
    }),
    KegeDirect: {
      DirectSession: function () { return fakeSession; },
      createGradeApi: () => ({
        terms: () => [], populatedTerms: () => [], hasCurrentGrades: () => false,
        async refreshTerms() {}, async grades() { return null; },
        isUnpublished: () => false, reset() {}, async sync() {},
        async syncWithFallback() { return {reason: null}; },
      }),
      createExamApi: () => ({
        terms: () => (termsLoaded ? termList : []),
        async refreshTerms() { order.push("exam:terms"); termsLoaded = true; },
        async exams(id) {
          return cachedExams.has(id)
            ? {status: 200, body: {updated_at: "2026-12-14T08:00:00Z", updated_ts: 1, batches: [{label: "期末", rows: []}]}}
            : {status: 404, body: {code: "EXAM_NOT_CACHED"}};
        },
        clear: () => true,
        markCached() {},
        async sync(id) {
          order.push(`exam:sync:${id}`);
          cachedExams.add(id);
        },
      }),
    },
    KegeBridge: {createNativeRequest: () => async () => ({status: 200, body: ""})},
    KegeExams: {createView: () => ({enter() { examViewEnters++; }, leave() { examViewLeaves++; }})},
    KegeGrades: {createView: () => ({enter() {}, leave() {}})},
    KegeApi: hooks.KegeApi, KegeSession: hooks.KegeSession,
    setTimeout, clearTimeout,
  });

  // Initially no terms loaded: inline history button is visible.
  assert.equal(get("exam-history-btn").hidden, false);

  get("username").value = "20240001";
  get("password").value = "secret";
  await listeners.get("direct-form:submit")({preventDefault() {}});
  await new Promise((resolve) => setTimeout(resolve, 30));

  // Post-login fetched exam terms and synced only the uncached term among the 2 most recent past semesters (103, skipping already-cached 102 and ignoring older 101/100).
  assert.deepEqual(order, ["exam:sync:current", "exam:terms", "exam:sync:103"]);
  assert.equal(get("exam-history-btn").hidden, true);
  assert.deepEqual(get("exam-picker").children.map((o) => o.value), ["current", "103", "102", "101", "100"]);

  // Switching to cached term 102 reads cache without syncing.
  order.length = 0;
  const beforeEnters = examViewEnters;
  get("exam-picker").value = "102";
  await get("exam-picker").onchange();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(order, []);
  assert.equal(examViewEnters, beforeEnters + 1);

  // Switching to uncached term 101 with an active session auto-syncs it.
  get("exam-picker").value = "101";
  await get("exam-picker").onchange();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(order, ["exam:sync:101"]);
  assert.equal(examViewLeaves > 0, true);

  // Switching to uncached term 100 without a saved session does not trigger network sync.
  order.length = 0;
  hasSession = false;
  get("exam-picker").value = "100";
  await get("exam-picker").onchange();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(order, []);
});
