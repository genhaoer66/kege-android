"use strict";

// 仅供本机模拟联调，验证入口、页面选项、表单请求和结果判定的顺序。
// 真实动态学期选项与会话确认尚无完整证据，此适配不得装入任何 APK。
const {SessionError} = require("./session.js");
const {parseExamTable} = require("./parse_exams.js");
const BATCH_LABELS = {final: "期末考试", retake: "重修考试"};
const COLUMNS = ["课程名称", "考试日期", "考试安排", "考试地点", "时间状态"];
const TOKEN = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_PAGE = 2 * 1024 * 1024;

function fail(code, message) { throw new SessionError(code, message); }
function invalid() { fail("INVALID_UPSTREAM_DATA", "无法确认教务考试页面的格式或查询范围"); }
function authRequired() { fail("AUTH_REQUIRED", "考试查询会话已失效，请重新登录"); }
function token(value) { return typeof value === "string" && TOKEN.test(value); }
function loopbackBase(value, path) {
  const u = new URL(value);
  if (u.protocol !== "http:" || u.hostname !== "127.0.0.1" || !u.port ||
      u.username || u.password || u.pathname !== path || u.search || u.hash) {
    throw new TypeError("exam fixtures require an explicit local loopback endpoint");
  }
  return u;
}

function buildCatalog(data) {
  if (!data || !token(data.project) || !token(data.currentSemester) ||
      !Array.isArray(data.semesters) || !data.semesters.length || data.semesters.length > 64 ||
      !Array.isArray(data.batches) || data.batches.length !== 2) invalid();
  const used = new Set(), values = new Set();
  let currentId = null;
  const semesters = data.semesters.map((term, index) => {
    if (!term || !token(term.value) || used.has(term.value) || typeof term.label !== "string" ||
        !term.label.trim() || term.label.length > 80) invalid();
    used.add(term.value);
    const id = "mock-term-" + (index + 1);
    if (term.value === data.currentSemester) currentId = id;
    return {id, label: term.label, value: term.value};
  });
  if (!currentId) invalid();
  const batches = new Map();
  for (const entry of data.batches) {
    const key = entry && Object.keys(BATCH_LABELS).find(id => BATCH_LABELS[id] === entry.label);
    if (!key || !token(entry.value) || batches.has(key) || values.has(entry.value)) invalid();
    batches.set(key, entry.value);
    values.add(entry.value);
  }
  return {project: data.project, currentId, semesters, batches};
}

function createMockExamQuery(settings) {
  const entry = loopbackBase(settings.eamsBase, "/eams").href + "/stdExamTable.action";
  const login = new URL(loopbackBase(settings.authBase, "/authserver").href + "/login");
  const request = settings.request;
  const decodeOptions = settings.decodeOptions;
  const decodeSelected = settings.decodeSelected;
  const now = settings.now || (() => new Date());
  if ([request, decodeOptions, decodeSelected].some(fn => typeof fn !== "function")) {
    throw new TypeError("exam fixture transport and structure decoders are required");
  }
  let revision = 0, catalog = null;
  function clear() { revision += 1; catalog = null; }
  function checkRevision(expected) {
    if (expected !== revision) fail("EXAM_CONTEXT_CHANGED", "考试查询范围已变化，请重试");
  }
  function header(response, name) {
    const headers = response.headers || {};
    const key = Object.keys(headers).find(k => k.toLowerCase() === name);
    return key ? headers[key] : "";
  }
  function isLoginUrl(target) {
    return target && target.origin === login.origin && target.pathname === login.pathname &&
      !target.username && !target.password;
  }
  function address(value) {
    try { return new URL(value, entry); } catch (_) { invalid(); }
  }
  async function read(method, fields, expected) {
    const options = {method, url: entry, redirect: "manual"};
    if (fields) {
      options.headers = {"Content-Type": "application/x-www-form-urlencoded"};
      options.body = new URLSearchParams(fields).toString();
    }
    let response;
    try { response = await request(options); }
    catch (error) {
      checkRevision(expected);
      if (error instanceof SessionError) throw error;
      fail("UPSTREAM_FAILED", "无法读取模拟教务考试页面");
    }
    checkRevision(expected);
    if (!response || !Number.isInteger(response.status)) invalid();
    if (response.status === 429) fail("RATE_LIMITED", "考试查询过快，请稍后再试");
    if (response.status === 401) authRequired();
    if (response.status === 403) fail("ACCESS_DENIED", "教务拒绝了考试查询");
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const target = header(response, "location");
      if (target && isLoginUrl(address(target))) authRequired();
      fail("UPSTREAM_FAILED", "考试查询出现未识别的重定向");
    }
    if (response.status !== 200) fail("UPSTREAM_FAILED", "考试页面请求未成功");
    if (!response.url) invalid();
    const finalUrl = address(response.url);
    if (isLoginUrl(finalUrl)) authRequired();
    if (finalUrl.href !== entry || typeof response.body !== "string" ||
        response.body.length > MAX_PAGE || !/^text\/html(?:\s*;|$)/i.test(header(response, "content-type"))) invalid();
    const page = response.body.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
    if (/过快点击|访问过于频繁/.test(page)) fail("RATE_LIMITED", "考试查询过快，请稍后再试");
    if (/<input\b[^>]*\btype\s*=\s*(?:"password"|'password'|password(?=[\s>]))/i.test(page)) authRequired();
    return response.body;
  }
  function decode(decoder, html) {
    try { return decoder(html); } catch (_) { invalid(); }
  }
  return {
    clear,
    async options() {
      clear();
      const expected = revision;
      const html = await read("GET", null, expected);
      checkRevision(expected);
      catalog = buildCatalog(decode(decodeOptions, html));
      return {mock: true, currentId: catalog.currentId,
        semesters: catalog.semesters.map(({id, label}) => ({id, label}))};
    },
    async query(semesterId, examBatch) {
      if (!catalog) fail("EXAM_CONTEXT_CHANGED", "请先读取考试筛选选项");
      const expected = revision;
      const semester = catalog.semesters.find(item => item.id === semesterId);
      const batch = catalog.batches.get(examBatch);
      if (!semester || !batch) fail("BAD_REQUEST", "学期或考试批次无效，请重新选择");
      const fields = {"semester.id": semester.value, "examBatch.id": batch, "project.id": catalog.project};
      const html = await read("POST", fields, expected);
      checkRevision(expected);
      const selected = decode(decodeSelected, html);
      if (!selected || Object.keys(fields).some(key => selected[key] !== fields[key])) invalid();
      const rows = decode(page => parseExamTable(page, now()), html);
      return {mock: true, semesterId, examBatch, columns: COLUMNS.slice(), rows};
    }
  };
}

module.exports = {createMockExamQuery};
