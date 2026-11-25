"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../web/native/local_bridge_client.js"), "utf8");

function element(tagName, id) {
  return {
    tagName: tagName.toUpperCase(), id: id || "", children: [], listeners: {}, attributes: {},
    hidden: false, value: "", checked: false, textContent: "", disabled: false,
    appendChild(child) { this.children.push(child); return child; },
    addEventListener(type, listener) { this.listeners[type] = listener; },
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; }
  };
}

function createBrowser(hash) {
  const ids = {};
  ["boot", "fatal", "login", "app", "login-title", "login-form", "login-username",
    "login-password", "login-captcha", "captcha-panel", "captcha-image", "login-error",
    "login-submit", "probe-success", "network-warning"].forEach((id) => {
    ids[id] = element("div", id);
  });
  ids.login.hidden = true;
  ids.fatal.hidden = true;
  ids.app.hidden = true;
  ids["captcha-panel"].hidden = true;
  const subtitle = element("p");
  const inserted = [];
  const document = {
    hidden: false,
    body: {
      firstChild: null,
      insertBefore(node) {
        inserted.unshift(node);
        const visit = (item) => {
          if (item.id) ids[item.id] = item;
          item.children.forEach(visit);
        };
        visit(node);
      }
    },
    getElementById(id) { return ids[id] || null; },
    createElement(tag) { return element(tag); },
    querySelector(selector) {
      if (selector === "#bridge-unlock button") {
        const form = ids["bridge-unlock"].children.find((item) => item.tagName === "FORM");
        return form.children.find((item) => item.tagName === "BUTTON");
      }
      if (selector === "#login .subtitle") return subtitle;
      return null;
    }
  };
  const calls = [];
  const history = {replaced: null, replaceState(_state, _title, url) { this.replaced = url; }};
  const location = {hash: hash || "", pathname: "/", search: "", origin: "http://127.0.0.1:8765"};
  const window = {document};
  const context = {
    window, document, location, history, URL, URLSearchParams,
    fetch: async (url, options) => {
      calls.push({url, options});
      if (url === "/api/health") {
        const authorized = options.headers.Authorization.endsWith("K".repeat(43)) ||
          options.headers.Authorization.endsWith("T".repeat(43));
        return {ok: authorized, status: authorized ? 200 : 403,
          json: async () => authorized ? ({ok: true, mode: "local"}) : ({code: "BRIDGE_AUTH_REQUIRED"})};
      }
      return {ok: true, status: 200, json: async () => ({ok: true})};
    }
  };
  vm.runInNewContext(source, context, {filename: "local_bridge_client.js"});
  return {window, document, history, location, ids, calls, subtitle};
}

test("API requests wait at the unlock gate and bearer stays out of page storage", async () => {
  const browser = createBrowser("");
  assert.equal(browser.ids["bridge-unlock"].hidden, true);
  const pending = browser.window.KegeApi.handle("/api/health", null, "GET");
  assert.equal(browser.ids.boot.hidden, true);
  assert.equal(browser.ids["bridge-unlock"].hidden, false);
  const form = browser.ids["bridge-unlock"].children.find((item) => item.tagName === "FORM");
  const input = form.children.find((item) => item.tagName === "INPUT");
  const button = form.children.find((item) => item.tagName === "BUTTON");
  input.value = "K".repeat(43);
  form.listeners.submit({preventDefault() {}});
  await new Promise((resolve) => setImmediate(resolve));
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(browser.calls[0].options.headers.Authorization, "Bearer " + "K".repeat(43));
  assert.equal(browser.calls.length, 2);
  assert.equal(input.value, "");
  assert.equal(button.textContent, "验证并继续");
  assert.equal(Object.prototype.hasOwnProperty.call(browser.window, "localStorage"), false);
});

test("fragment token is removed from the address bar before API use", async () => {
  const secret = "T".repeat(43);
  const browser = createBrowser("#kege=" + secret);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(browser.history.replaced, "/");
  assert.equal(browser.ids["bridge-unlock"].hidden, true);
  const response = await browser.window.KegeApi.handle("/api/settings", null, "GET");
  assert.equal(response.status, 200);
  assert.equal(browser.calls[0].options.headers.Authorization, "Bearer " + secret);
});

test("invalid fragment token leaves the unlock gate visible", async () => {
  const browser = createBrowser("#kege=" + "X".repeat(43));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(browser.ids["bridge-unlock"].hidden, false);
  assert.equal(browser.ids["bridge-passcode-error"].hidden, false);
  assert.equal(browser.ids["bridge-passcode"].value, "");
});

test("API adapter rejects cross-origin paths before fetch", async () => {
  const browser = createBrowser("");
  const result = await browser.window.KegeApi.handle("https://example.invalid/api/login", {}, "POST");
  assert.equal(result.status, 404);
  assert.equal(browser.calls.length, 0);
});
