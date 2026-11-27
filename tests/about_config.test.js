"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {aboutDocumentUrl, readAboutContact} = require("../web/native/about_config.js");
const host = "contact.example.invalid";
const hosts = [host];
const source = `https://${host}/about.json`;
const page = `https://${host}/support`;
const from = value => Buffer.from(JSON.stringify(value), "utf8");
const read = value => readAboutContact(from(value), source, hosts);
const invalid = {message: "Invalid about contact configuration"};

test("about config validates source and returns visible text and an exact-host HTTPS link", () => {
  assert.equal(aboutDocumentUrl(`https://${host.toUpperCase()}:443/config/about.json`, hosts),
    `https://${host}/config/about.json`);
  assert.deepEqual(read({contact: {label: "  项目反馈  ", url: page}}), {label: "项目反馈", url: page});
});

test("about config hides the whole block when unset", () => {
  for (const config of [{}, {contact: null}, {contact: {label: " ", url: ""}}]) assert.equal(read(config), null);
});

test("about document source must be a pre-approved HTTPS about.json URL", () => {
  for (const url of [source.replace("https:", "http:"), `${source}?track=1`, `${source}#section`,
    `https://${host}.example.invalid/about.json`, `https://${host}:8443/about.json`,
    `https://${host}/version.json`, `https://alias@${host}/about.json`, source + "\n"]) {
    assert.throws(() => readAboutContact(from({}), url, hosts), invalid);
  }
  assert.throws(() => aboutDocumentUrl(source, []), invalid);
});

test("about contact rejects unsafe links, incomplete fields and deceptive control text", () => {
  for (const url of [page.replace("https:", "http:"), `${page}#section`, `${page}?track=1`,
    "javascript:alert(1)", "//contact.example.invalid/support", "mailto:fixture",
    `https://${host}@other.example.invalid/`, `https://other.example.invalid@${host}/`,
    `https://${host}:444/support`, `https://${host}./support`, `https://${host}\\support`, ""]) {
    assert.throws(() => read({contact: {label: "项目反馈", url}}), invalid);
  }
  for (const config of [[], null, {extra: true}, {contact: []}, {contact: {url: page}},
    {contact: {label: "", url: page}}, {contact: {label: "反馈\u202e", url: page}},
    {contact: {label: "x".repeat(81), url: page}}, {contact: {label: "反馈", url: page, hidden: true}}]) {
    assert.throws(() => read(config), invalid);
  }
});

test("about config rejects invalid UTF-8, invalid JSON, and oversized source", () => {
  for (const bytes of [Buffer.from([0xff]), Buffer.from("{"), Buffer.alloc(4097)]) {
    assert.throws(() => readAboutContact(bytes, source, hosts), invalid);
  }
});

test("about preview hides invalid configuration and resets any previously displayed label", () => {
  const {renderAboutPreview} = require("../web/data/about_preview.js");
  const policy = {readAboutContact};
  const block = {hidden: true};
  const label = {textContent: ""};
  for (const bytes of [from({}), from({contact: null}), from({contact: {label: " ", url: ""}}),
    from({contact: {label: "反馈", url: "https://other.example.invalid/"}}), Buffer.from("{")]) {
    renderAboutPreview(block, label, from({contact: {label: "<b>反馈</b>", url: page}}), policy);
    assert.equal(block.hidden, false);
    assert.equal(label.textContent, "<b>反馈</b>");
    renderAboutPreview(block, label, bytes, policy);
    assert.equal(block.hidden, true);
    assert.equal(label.textContent, "");
  }
});

test("offline HTML wires the browser fixture in order, with no navigable link", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const path = require("node:path");
  const web = name => fs.readFileSync(path.join(__dirname, "../web", name), "utf8");
  const html = web("index.html");
  const scripts = [...html.matchAll(/<script defer src="\/([^"]+)" data-about-preview="offline"><\/script>/g)]
    .map(match => match[1]);
  assert.deepEqual(scripts, ["native/about_config.js", "data/about_preview.js"]);
  const markup = html.match(/<section id="about-preview".*?<\/section>/u)[0];
  assert.match(markup, / hidden>/u);
  assert.doesNotMatch(markup, /<a\b|href=/u);
  const block = {hidden: true};
  const label = {textContent: ""};
  const elements = {"about-preview": block, "about-preview-label": label};
  const context = vm.createContext({window: {}, URL, TextDecoder, TextEncoder, Uint8Array,
    document: {getElementById: id => elements[id]}});
  vm.runInContext(web(scripts[1]), context);
  assert.equal(block.hidden, true, "missing policy fails closed");
  for (const script of scripts) vm.runInContext(web(script), context);
  assert.equal(block.hidden, false);
  assert.equal(label.textContent, "项目反馈（示例）");
});
