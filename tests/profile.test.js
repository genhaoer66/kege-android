"use strict";

const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {parseProfileTable, ProfileParseError} = require("../web/native/parse_profile.js");
const golden = require("../contract/golden/profile_synthetic.json");
const fixture = readFileSync(join(__dirname, "../contract/fixtures/profile_synthetic.html"), "utf8");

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
