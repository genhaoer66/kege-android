"use strict";
const {readFileSync} = require("node:fs");
const assert = require("node:assert/strict");
const {test} = require("node:test");

const css = readFileSync("web/style.css", "utf8");
const ids = ["blueprint", "claude", "codex", "deepseek", "matcha", "bauhaus", "amber", "aurora"];
const palettes = new Map();
const schemes = new Map();
for (const [, id, body] of css.matchAll(/^.*:root\[data-theme="([a-z]+)"\][^{]*\{([^}]+)\}/gm)) {
  schemes.set(id, body.match(/color-scheme:\s*(light|dark)\b/)?.[1]);
  palettes.set(id, Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[\da-f]{6})\b/gi)].map(([, token, value]) => [token, value])));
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

test("八套精选外观有独立色值，蓝图也是无属性时的默认主题", () => {
  assert.deepEqual([...palettes.keys()], ids);
  assert.deepEqual([...schemes.values()], [
    "dark", "light", "dark", "light", "light", "light", "dark", "dark",
  ]);
  assert.match(css, /^:root, :root\[data-theme="blueprint"\]/m);
  for (const entry of ["web/index.html", "web/native/direct_login.html"]) {
    const html = readFileSync(entry, "utf8");
    assert.deepEqual([...html.matchAll(/role="radio" data-theme="([a-z]+)"/g)].map(([, id]) => id), ids);
  }
});
for (const id of ids) {
  test(`${id} 的主题令牌满足对比度阈值`, (t) => {
    const palette = palettes.get(id);
    assert.ok(palette.accent && palette["on-accent"] && palette.focus);
    const results = [];
    function check(fg, bg, min) {
      const ratio = contrast(palette[fg], palette[bg]);
      results.push(`${fg}/${bg} ${ratio.toFixed(2)}`);
      assert.ok(ratio >= min, `${fg}/${bg}: ${ratio.toFixed(2)} < ${min}`);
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
