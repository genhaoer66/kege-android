"use strict";

const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");
const {parseProfileTable, ProfileParseError, parseStudentDetail, parseHomeProfile} = require("../web/native/parse_profile.js");
const golden = require("../contract/golden/profile_synthetic.json");
const fixture = readFileSync(join(__dirname, "../contract/fixtures/profile_synthetic.html"), "utf8");
const detailGolden = require("../contract/golden/std_detail_synthetic.json");
const detailFixture = readFileSync(join(__dirname, "../contract/fixtures/std_detail_synthetic.html"), "utf8");

test("account fixture matches Python golden with only allowlisted display fields", () => {
  assert.deepEqual(parseProfileTable(fixture), golden);
  assert.deepEqual(golden.sections[0].fields, [
    {label: "姓名", value: "示例用户"}, {label: "状态", value: "示例启用"}, {label: "有效期限", value: null}
  ]);
  assert.doesNotMatch(JSON.stringify(golden), /FIXTURE-|电子邮件|密码过期/);
});

test("account parser extracts inert text and normalizes blank values", () => {
  const noisy = fixture.replace("示例用户", "<!--无关--><script>throw 1;</script>示例&nbsp;用户").replace("状态:", "状态：");
  assert.equal(parseProfileTable(noisy).sections[0].fields[0].value, "示例 用户");
  assert.equal(parseProfileTable(fixture.replace("示例用户", " ")).sections[0].fields[0].value, null);
});

test("account parser rejects unknown, ambiguous, partial and oversized structures", () => {
  for (const html of ['<form><input type="password"></form>', fixture + fixture,
    fixture.replace("名称:", "未知:"), fixture.replace("<td>FIXTURE-NOTE</td>", ""),
    fixture.replace("示例用户", "x".repeat(129)), fixture.replace("示例用户", "&#1;"),
    fixture.replace("示例用户", "🙂".repeat(65)), "x".repeat(2 * 1024 * 1024 + 1)]) {
    assert.throws(() => parseProfileTable(html), ProfileParseError);
  }
});

test("student detail fixture matches Python golden and excludes contact/family tables", () => {
  assert.deepEqual(parseStudentDetail(detailFixture), detailGolden);
  assert.doesNotMatch(JSON.stringify(detailGolden), /FIXTURE-|联系电话|家庭成员/);
});

test("student detail rejects missing required fields and home profile extracts header name/id", () => {
  assert.throws(() => parseStudentDetail(detailFixture.replaceAll("学籍信息", "未知信息")), ProfileParseError);
  assert.throws(() => parseStudentDetail(detailFixture.replace("190000000001", " ")), ProfileParseError);
  const home = '<div class="personal-list"><a href="/eams/security/my.action" class="personal-name"> 示例同学(190000000001) </a></div>';
  assert.deepEqual(parseHomeProfile(home), {name: "示例同学", studentId: "190000000001"});
  assert.equal(parseHomeProfile("<html><title>教务首页</title></html>"), null);
});

test("WebView global script context exposes kegeReadMatchedTable for parseStudentDetail", () => {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(join(__dirname, "../web/native/parse_html_table.js"), "utf8"), ctx);
  vm.runInContext(readFileSync(join(__dirname, "../web/native/parse_profile.js"), "utf8"), ctx);
  assert.equal(typeof ctx.kegeReadKnownRows, "function");
  assert.equal(typeof ctx.kegeReadMatchedTable, "function");
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.KegeProfile.parseStudentDetail(detailFixture))), detailGolden);
});
