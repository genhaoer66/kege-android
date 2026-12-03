"use strict";
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const {parseGradeTable, GradeParseError} = require("../web/native/parse_grades.js");

const source = readFileSync(join(__dirname, "../contract/fixtures/grades_synthetic.html"), "utf8");
const {grades} = require("../contract/golden/grades_synthetic.json");

test("grade parser matches the Python golden, preserves attempts and exposes no IDs", () => {
  const rows = parseGradeTable(source);
  assert.deepEqual(rows, grades);
  assert.equal(rows[0].name, rows[1].name);
  assert.notEqual(rows[0].semester, rows[1].semester);
  assert.equal(rows[2].overall, null);
  assert.equal(rows[2].final, "合格");
  assert.doesNotMatch(JSON.stringify(rows), /VIRTUAL-|ROW-/);
  const sameTerm = parseGradeTable(source.replace("2032-2033 1", "2032-2033 2"));
  assert.equal(sameTerm.length, rows.length);
  assert.equal(sameTerm[0].semester, sameTerm[1].semester);
  assert.notEqual(sameTerm[0].final, sameTerm[1].final);
});

test("grade parser reads neither executable markup nor unrelated nested tables", () => {
  const noisy = source.replace("<span>虚构基础课</span>", [
    "<!--<td>伪成绩</td>--><script>throw '<tr>';</script>",
    "<style>.x{content:'<table>';}</style><table><tr><td>旁表</td></tr></table>",
    "<span title='含大于号 >'>虚构基础课</span>"
  ].join(""));
  assert.deepEqual(parseGradeTable(noisy), grades);
  assert.deepEqual(parseGradeTable(source.split("<tbody>")[0] + "</table>"), []);
});

test("grade parser rejects unrelated, login, ambiguous and malformed HTML", () => {
  for (const bad of ["<form><input type='password'></form>", source + source,
    source.replace("<th>最终</th>", "<th>未识别</th>"),
    source.replace("2032-2033 1", "2032-2034 1"), source.replace("2032-2033 1", "2032-2033 9"),
    source.replace("<td>3.20</td>", "<td>—</td>"), source.replace("<td>2.50</td>", "<td>非学分</td>"),
    source.replace("<td>B+</td>", "<td>未知&#64;值</td>"), source.replace("<td>0.00</td>", ""),
    source.split("<tbody>")[0] + '<tr><td colspan="9">未知空态</td></tr></table>',
    "x".repeat(2 * 1024 * 1024 + 1)]) {
    assert.throws(() => parseGradeTable(bad), GradeParseError);
  }
});

test("shared browser script loads before exam parser and supports grade parser without a DOM", () => {
  const html = readFileSync(join(__dirname, "../web/index.html"), "utf8");
  const shared = html.indexOf('src="/native/parse_html_table.js"');
  assert.ok(shared >= 0 && shared < html.indexOf('src="/native/parse_exams.js"'));
  assert.ok(shared < html.indexOf('src="/native/parse_grades.js" data-grade-preview'));
  assert.ok(html.indexOf('src="/native/parse_grades.js"') < html.indexOf('src="/data/grades.js"'));
  const context = vm.createContext({});
  ["parse_html_table.js", "parse_exams.js", "parse_grades.js"].forEach((file) => {
    vm.runInContext(readFileSync(join(__dirname, "../web/native", file), "utf8"), context);
  });
  const examSource = readFileSync(join(__dirname, "../contract/fixtures/exams_synthetic.html"), "utf8");
  assert.ok(context.parseExamTable(examSource).length > 0);
  assert.deepEqual(JSON.parse(JSON.stringify(context.parseGradeTable(source))), grades);
});

const {createPreviewLoader, rowsForTerm, summarizeGrades} = require("../web/data/grades.js");

test("summarizeGrades computes credit-weighted GPA locally and handles empty or zero-credit rows", () => {
  const empty = summarizeGrades([]);
  assert.deepEqual({gpaText: empty.gpaText, creditsText: empty.creditsText, courseCount: empty.courseCount},
    {gpaText: "—", creditsText: "0", courseCount: 0});
  const stats = summarizeGrades([
    {credits: "2.50", gpa: "3.20"},
    {credits: "1.50", gpa: "4.00"},
    {credits: "0", gpa: "0"}
  ]);
  assert.equal(stats.courseCount, 3);
  assert.equal(stats.creditsText, "4");
  assert.equal(stats.gpaText, "3.50");
});

test("sample terms keep original order and separate empty from unknown", () => {
  assert.deepEqual(rowsForTerm(grades, "2032-2033 2"), grades.slice(1));
  assert.deepEqual(rowsForTerm(grades, "2032-2033 1"), grades.slice(0, 1));
  assert.deepEqual(rowsForTerm(grades, "2031-2032 2"), []);
  assert.throws(() => rowsForTerm(grades, "final"), RangeError);
});

test("preview fetch retries after errors and reuses one successful asset load", async () => {
  let calls = 0;
  const load = createPreviewLoader(() => {
    calls++;
    if (calls === 1) throw new Error("missing asset");
    return source;
  }, parseGradeTable);
  await assert.rejects(load(), /missing asset/);
  assert.equal(load(), load());
  assert.deepEqual(await load(), grades);
  assert.equal(calls, 2);
  const wrong = createPreviewLoader(() => source.replaceAll("2032-2033", "2040-2041"), parseGradeTable);
  await assert.rejects(wrong(), /Unexpected grade preview data/);
});


test("direct grade view shows each actual term and cache timestamp, without a preview term selector", async () => {
  const {createView} = require("../web/data/grades.js");
  function node(tag, className, text) {
    return {tag, className, _text: text, children: [], set textContent(value) { this._text = value; this.children = []; },
      get textContent() { return this._text; }, appendChild(child) { this.children.push(child); },
      addEventListener() {}, setAttribute() {}};
  }
  const ids = new Map(["grade-page", "grade-summary", "grade-list", "grade-retry", "grade-status", "grade-title", "grade-freshness"]
    .map((id) => [id, node("stub")]));
  let snapshot = null;
  const view = createView((id) => ids.get(id), node, async () => snapshot, {direct: true});
  await view.enter();
  assert.match(ids.get("grade-status").textContent, /暂无所选学期的成绩缓存/);
  assert.equal(ids.get("grade-summary").hidden, true);
  snapshot = {rows: grades, stale: true, updatedAt: new Date(0).toISOString()};
  await view.enter();
  assert.match(ids.get("grade-freshness").textContent, /正在显示本机缓存.*更新时间/);
  assert.equal(ids.get("grade-summary").hidden, false);
  const expectedStats = summarizeGrades(grades);
  assert.equal(ids.get("grade-summary").children[0].children[1].textContent, expectedStats.gpaText);
  const records = ids.get("grade-list").children;
  assert.equal(records.length, grades.length);
  records.forEach((record, i) => assert.match(record.children[1].textContent,
    new RegExp(grades[i].semester.endsWith("1") ? "第一学期" : "第二学期")));
  snapshot = {...snapshot, rows: [], stale: false};
  await view.enter();
  assert.equal(ids.get("grade-summary").hidden, true);
  assert.match(ids.get("grade-freshness").textContent, /已从学校同步/);
  assert.match(ids.get("grade-status").textContent, /该学期暂无成绩记录/);
});
