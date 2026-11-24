"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const {test} = require("node:test");

test("frontend uses the injected API capability without an isApp branch", function () {
  const source = fs.readFileSync("web/app.js", "utf8");
  assert.doesNotMatch(source, /isApp/);
  assert.match(source, /KegeApi\s*&&\s*typeof\s+window\.KegeApi\.handle/);
  assert.match(source, /api\("\/api\/settings",\s*null,\s*"GET"\)/);
  assert.match(source, /api\("\/api\/settings",\s*\{campus:[^}]+\},\s*"POST"\)/);
});
