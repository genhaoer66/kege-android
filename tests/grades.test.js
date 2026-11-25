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
  assert.doesNotMatch(html, /src="\/native\/parse_grades\.js"/);
  const context = vm.createContext({});
  ["parse_html_table.js", "parse_exams.js", "parse_grades.js"].forEach((file) => {
    vm.runInContext(readFileSync(join(__dirname, "../web/native", file), "utf8"), context);
  });
  const examSource = readFileSync(join(__dirname, "../contract/fixtures/exams_synthetic.html"), "utf8");
  assert.ok(context.parseExamTable(examSource).length > 0);
  assert.deepEqual(JSON.parse(JSON.stringify(context.parseGradeTable(source))), grades);
});
