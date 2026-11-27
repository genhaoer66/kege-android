"use strict";

// 只在本机回环验证两段查询；学期值与 HTML 标记都是虚构的，不是上游契约。
const {SessionError} = require("./session.js");
const {parseGradeTable} = require("./parse_grades.js");
const ENTRY = "/eams/teach/grade/course/person.action";
const SEARCH = "/eams/teach/grade/course/person!search.action";
const MAX_PAGE = 2 * 1024 * 1024;
const DIGITS = /^[0-9]{1,12}$/;
const TERM = /^[0-9]{4}-[0-9]{4} [12]$/;

function fail(code, message) { throw new SessionError(code, message); }
function invalid() { return fail("INVALID_UPSTREAM_DATA", "无法确认模拟成绩页面或所属学期"); }
function auth() { return fail("AUTH_REQUIRED", "成绩查询会话已失效"); }
function confirmScope(html, fields) {
  const context = /<script type="application\/json" id="mock-grade-scope">([^<]*)<\/script>/g;
  const page = html.replace(/<!--[\s\S]*?-->/g, " ");
  const match = context.exec(page);
  if (!match || context.test(page)) invalid();
  let marker;
  try { marker = JSON.parse(match[1]); } catch (_) { invalid(); }
  if (!marker || Object.keys(marker).length !== Object.keys(fields).length ||
      Object.keys(fields).some(key => marker[key] !== fields[key])) invalid();
}

function createMockGradeQuery(base, fixture, now = Date.now) {
  if (typeof base !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/.test(base)) {
    throw new TypeError("grade fixtures require an explicit local loopback origin");
  }
  const origin = new URL(base);
  if (!fixture || typeof fixture.project !== "string" || !DIGITS.test(fixture.project) ||
      typeof fixture.projectType !== "string" || (fixture.projectType !== "" && !DIGITS.test(fixture.projectType)) ||
      !Array.isArray(fixture.terms) || !fixture.terms.length || fixture.terms.length > 64) invalid();
  const {project, projectType} = fixture;
  const catalog = new Map(), values = new Set(), labels = new Set();
  for (const term of fixture.terms) {
    if (!term || typeof term.id !== "string" || !/^mock-grade-[a-z0-9-]{1,40}$/.test(term.id) ||
        typeof term.value !== "string" || !DIGITS.test(term.value) || typeof term.label !== "string" ||
        !TERM.test(term.label) || catalog.has(term.id) || values.has(term.value) || labels.has(term.label)) invalid();
    catalog.set(term.id, {value: term.value, label: term.label});
    values.add(term.value); labels.add(term.label);
  }
  let active;
  function clear() { if (active) active.abort(); active = null; }
  function requireActive(controller) {
    if (controller !== active) fail("GRADE_CONTEXT_CHANGED", "成绩查询已取消或学期已变化");
  }
  function loginAddress(value, url) {
    try {
      const target = new URL(value, url);
      return target.origin === origin.origin && target.pathname === "/authserver/login";
    } catch (_) { return false; }
  }
  async function read(url, init, controller) {
    let response, text;
    try {
      response = await fetch(url, {...init, redirect: "manual", signal: controller.signal});
      requireActive(controller);
      if (response.status === 401 || (response.status >= 300 && response.status < 400 &&
          loginAddress(response.headers.get("location"), url))) auth();
      if (response.status === 429) fail("RATE_LIMITED", "成绩查询过快，请稍后再试");
      if (response.status === 403) fail("ACCESS_DENIED", "模拟教务拒绝了成绩查询");
      if (response.status !== 200) fail("UPSTREAM_FAILED", "模拟成绩请求未成功");
      if (response.url !== url.href || !/^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type") || "")) invalid();
      // 限制分块响应的累计大小，不读取或解析无限页面。
      const reader = response.body && response.body.getReader(), decoder = new TextDecoder();
      if (!reader) invalid();
      let size = 0;
      text = "";
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_PAGE) { await reader.cancel(); invalid(); }
        text += decoder.decode(value, {stream: true});
      }
      text += decoder.decode();
    } catch (error) {
      requireActive(controller);
      if (error instanceof SessionError) throw error;
      fail("UPSTREAM_FAILED", "无法读取模拟成绩页面");
    }
    requireActive(controller);
    const visible = text.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
    if (/过快点击|访问过于频繁/.test(visible)) fail("RATE_LIMITED", "成绩查询过快，请稍后再试");
    if (/<input\b[^>]*\btype\s*=\s*(?:"password"|'password'|password(?=[\s/>]))/i.test(visible)) auth();
    return text;
  }
  return {clear, async query(semesterId) {
    const term = catalog.get(semesterId);
    if (!term) fail("BAD_REQUEST", "未知的成绩样例学期");
    clear();
    const controller = new AbortController();
    active = controller;
    try {
      const fields = {"project.id": project, "semester.id": term.value};
      const first = await read(new URL(ENTRY, origin), {method: "POST", body: new URLSearchParams(fields)}, controller);
      requireActive(controller);
      confirmScope(first, fields);
      const url = new URL(SEARCH, origin);
      const scope = {semesterId: term.value, projectType};
      const stamp = now();
      if (!Number.isSafeInteger(stamp) || stamp < 0) invalid();
      url.search = new URLSearchParams({...scope, _: String(stamp)}).toString();
      const html = await read(url, {method: "GET"}, controller);
      requireActive(controller);
      confirmScope(html, scope);
      let rows;
      try { rows = parseGradeTable(html); } catch (_) { invalid(); }
      if (rows.some(row => row.semester !== term.label)) invalid();
      return {mock: true, semesterId, rows};
    } finally {
      if (active === controller) clear();
    }
  }};
}

module.exports = {createMockGradeQuery};
