"use strict";
const {readFileSync} = require("node:fs");
const assert = require("node:assert/strict");
const {test} = require("node:test");

const css = readFileSync("web/style.css", "utf8");
const themeIds = ["colorgrid", "drafting", "timetable", "claude", "codex", "deepseek", "matcha", "bauhaus"];
const schemeIds = ["system", "light", "dark"];
const palettes = new Map();

for (const [, id, scheme, body] of css.matchAll(
  /^:root(?:[^\n{]*,)?\s*:?r?o?o?t?\[data-theme="([a-z]+)"\]\[data-scheme="(light|dark)"\](?:,[^\n{]*)?\s*\{([^}]+)\}/gm
)) {
  if (palettes.has(`${id}:${scheme}`)) continue;
  palettes.set(`${id}:${scheme}`, Object.fromEntries(
    [...body.matchAll(/--([a-z0-9-]+):\s*(#[\da-f]{6})\b/gi)].map(([, token, value]) => [token, value])
  ));
}

function luminance(hex) {
  assert.match(hex || "", /^#[\da-f]{6}$/i);
  const linear = hex.slice(1).match(/../g).map((pair) => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(a, b) {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

test("八套外观各自提供浅色与深色令牌，色块日历为默认主题且明暗独立选择", () => {
  const expectedKeys = themeIds.flatMap((id) => [`${id}:light`, `${id}:dark`]);
  assert.deepEqual([...palettes.keys()], expectedKeys);
  assert.match(css, /^:root,\s*:root\[data-theme="colorgrid"\],\s*:root\[data-theme="colorgrid"\]\[data-scheme="light"\]/m);
  for (const entry of ["web/index.html", "web/native/direct_login.html"]) {
    const html = readFileSync(entry, "utf8");
    assert.deepEqual([...html.matchAll(/role="radio" data-theme="([a-z]+)"/g)].map(([, id]) => id), themeIds);
    assert.deepEqual([...html.matchAll(/role="radio" data-scheme="([a-z]+)"/g)].map(([, id]) => id), schemeIds);
  }
});

for (const id of themeIds) {
  for (const scheme of ["light", "dark"]) {
    const key = `${id}:${scheme}`;
    test(`${key} 的主题令牌满足对比度阈值`, (t) => {
      const palette = palettes.get(key);
      assert.ok(palette && palette.accent && palette["on-accent"] && palette.focus, `missing tokens for ${key}`);
      const results = [];
      function check(fg, bg, min) {
        const ratio = contrast(palette[fg], palette[bg]);
        results.push(`${fg}/${bg} ${ratio.toFixed(2)}`);
        assert.ok(ratio >= min, `${key} ${fg}/${bg}: ${ratio.toFixed(2)} < ${min}`);
      }
      for (const fg of ["text", "text-2", "text-3"]) {
        for (const bg of ["bg", "surface", "surface-2"]) check(fg, bg, 4.5);
      }
      check("on-accent", "accent", 4.5);
      check("accent", "bg", 3);
      check("accent", "surface", 4.5);
      check("accent", "surface-2", 4.5);
      check("focus", "bg", 3);
      check("focus", "surface", 3);
      t.diagnostic(results.join("; "));
    });
  }
}
