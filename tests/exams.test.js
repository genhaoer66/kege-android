"use strict";
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {parseExamTable, ExamParseError} = require("../web/native/parse_exams.js");

const source = readFileSync(join(__dirname, "../contract/fixtures/exams_synthetic.html"), "utf8");
const golden = require("../contract/golden/exams_synthetic.json");
const asOf = new Date(golden.as_of);

test("exam table matches the Python golden with a Beijing clock and never emits identifiers or seats", () => {
  assert.deepEqual(parseExamTable(source, asOf), golden.exams);
  const justBefore = new Date(asOf.getTime() - 1);
  assert.equal(parseExamTable(source, justBefore)[0].status, "scheduled");
  assert.equal(parseExamTable(source)[0].status, "scheduled");
  assert.equal(parseExamTable(source)[1].source_status, "正常");
  assert.doesNotMatch(JSON.stringify(parseExamTable(source)), /FIXTURE-[ABC]|示例座位/);
});

test("inert text reader skips script, style, comments and nested tables; understands quoted bracket and escapes", () => {
  const noisy = source.replace("<span>示例课程甲</span> &amp; 实验", [
    "<!--<tr>不是一条记录</tr>--><script>throw '<table>bad</table>';</script>",
    "<style>span{content:'<table>';}</style><table><tr><td>嵌套旁表</td></tr></table>",
    "<span title='意外 > 字符'>示例课程甲</span>&#32;&#x26;&nbsp;实验"
  ].join(""));
  assert.deepEqual(parseExamTable(noisy, asOf), golden.exams);
});

test("login, malformed and ambiguous response are errors, not zero exams", () => {
  for (const html of ["<html><input type='password'></html>", source + source,
    source.replace("2031-04-08", "2031-04-31"), source.replace("08:20~10:05", "10:05~08:20"),
    source.replace("08:20~10:05", "27:00~29:30"), source.replace("<td>示例座位甲</td>", ""),
    source.replace("2031-04-08", "时间未安排"), source.replace("<title>", '<title title="missing')]) {
    assert.throws(() => parseExamTable(html, asOf), ExamParseError);
  }
  assert.throws(() => parseExamTable(source, "2031-04-08"), TypeError);
  assert.throws(() => parseExamTable(source, new Date(NaN)), TypeError);
});

test("accepts a real empty table and valid leap day, but not a missing table", () => {
  const empty = source.slice(0, source.indexOf("<tbody>")) + "</table>";
  assert.deepEqual(parseExamTable(empty), []);
  assert.equal(parseExamTable(source.replace("2031-04-08", "2032-02-29"))[0].date, "2032-02-29");
  assert.throws(() => parseExamTable(source.replace("2031-04-08", "2031-02-29")), ExamParseError);
});

test("source exam category stays independent from the selected batch", () => {
  const mixed = source.replace("<td>期末考试</td>", "<td>重修考试</td>");
  assert.deepEqual(parseExamTable(mixed).map(row => row.kind), ["重修考试", "期末考试", "期末考试"]);
});
