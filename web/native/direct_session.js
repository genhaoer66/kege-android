(function () {
"use strict";
const {parseLoginPage, SessionError} = typeof require === "function" ? require("./session.js") : globalThis.KegeSession;
const cryptoApi = typeof require === "function" ? require("./crypto.js") : globalThis.KegeCrypto;
const parseTimetable = typeof require === "function" ? require("./parse_timetable.js") : globalThis.parseTimetable;
const parseExamTable = typeof require === "function" ? require("./parse_exams.js").parseExamTable : globalThis.parseExamTable;
const {parseGradeTable, GradeParseError, validGradeRow} = typeof require === "function" ? require("./parse_grades.js") : globalThis.KegeGradeParser;
const {parseStudentDetail, parseHomeProfile} = typeof require === "function" ? require("./parse_profile.js") : globalThis.KegeProfile;
const {normalizeExamSnapshot} = typeof require === "function" ? require("./api.js") : globalThis.KegeApiFactory;
const examEntry = "/stdExamTable.action";
const examBatch = "/stdExamTable!examTable.action";
const examUnknown = () => error("EXAM_PAGE", "无法识别考试页面，保留本机缓存");
const examExpired = () => error("AUTH_REQUIRED", "教务会话已失效，请重新同步课表登录后再同步考试");
const stripInert = (html) => html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "");
function attr(tag, name, duplicate = examUnknown) {
  const attributes = /([^\s=<>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"']+)))?/g;
  const values = [...tag.replace(/^<\w+/, "").matchAll(attributes)]
    .filter((part) => part[1].toLowerCase() === name);
  if (values.length > 1) duplicate();
  return values.length ? values[0][2] ?? values[0][3] ?? values[0][4] ?? "" : null;
}
function parseExamBatches(html, selection = false) {
  const source = stripInert(html);
  const tags = /<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi;
  const ids = new Set(), options = [];
  let selected = false, found = false, inSelect = false;
  for (const tag of source.matchAll(tags)) {
    const name = tag[2].toLowerCase();
    if (name === "select") {
      if (tag[1]) { selected = inSelect = false; continue; }
      if (inSelect) examUnknown();
      inSelect = true;
      selected = attr(tag[0], "name") === "examBatch.id";
      if (selected && found) examUnknown();
      found ||= selected;
    } else if (selected && name === "option" && !tag[1]) {
      if (options.length === 4) error("EXAM_BATCH_LIMIT", "考试批次超过上限，已停止同步并保留本机缓存");
      const id = attr(tag[0], "value"), start = tag.index + tag[0].length, end = source.indexOf("<", start);
      const label = end >= 0 ? source.slice(start, end).trim() : "";
      if (!id || !/^[0-9]{1,10}$/.test(id) || ids.has(id) || !label || attr(tag[0], "disabled") !== null) examUnknown();
      ids.add(id);
      options.push({id, label, ...(selection ? {selected: attr(tag[0], "selected") !== null} : {})});
    }
  }
  if (!found || inSelect || !options.length) examUnknown();
  return options;
}

const gradeEntry = "/teach/grade/course/person.action";
const gradeResult = "/teach/grade/course/person!search.action";
const gradeHistory = "/teach/grade/course/person!historyCourseGrade.action";
const gradeFailures = new WeakMap();
const gradeUnknown = (gradeKind = "grade_result_other") => {
  const reason = new SessionError("GRADE_PAGE", "无法识别成绩页面，保留本机缓存");
  gradeFailures.set(reason, gradeKind);
  throw reason;
};
const semesterDuplicate = () => gradeUnknown("grade_semester_duplicate");
const semesterMissing = () => gradeUnknown("grade_semester_missing");
const semesterMismatch = () => gradeUnknown("grade_semester_mismatch");

const gradeParseKinds = new Map([
  ["html_input", "grade_result_other"], ["html_tag", "grade_result_other"],
  ["header_missing", "grade_result_header_mismatch"],
  ["multiple_tables", "grade_result_ambiguous"], ["repeated_header", "grade_result_ambiguous"],
  ["row_width", "grade_result_row_malformed"], ["empty_row", "grade_result_row_malformed"],
  ["row_value", "grade_result_row_malformed"],
]);
const gradeExpired = () => error("AUTH_REQUIRED", "教务会话已失效，请重新同步课表登录后再同步成绩");

const stripComments = (html) => html.replace(/<!--[\s\S]*?(?:-->|$)/g, " ");

function gradeScriptSemester(source, calendarTags, exam) {
  // Consume whole tags (including quoted attributes) and skip other inert elements.
  // This prevents script-shaped text inside an attribute or textarea from counting.
  const elements = /<(script|style|textarea|template|title|xmp|iframe|noembed|noframes|noscript)\b(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>[\s\S]*?(?:<\/\1\s*>|$)|<\/?[a-z][\w:-]*(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi;
  const searches = [], calendars = [];
  for (const [element, type] of source.matchAll(elements)) {
    if (type?.toLowerCase() !== "script") continue;
    const script = /^<script\b((?:"[^"]*"|'[^']*'|[^<>"'])*)>([\s\S]*)<\/script\s*>$/i.exec(element);
    if (!script) gradeUnknown();
    const scriptType = attr("<script" + script[1], "type", semesterDuplicate);
    if (attr("<script" + script[1], "src", semesterDuplicate) !== null ||
        (scriptType && !/^(?:text|application)\/(?:java|ecma)script$/i.test(scriptType.trim()))) continue;
    const body = script[2];
    // Collect calls only at code positions, not inside quoted strings or JS comments.
    const tokens = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\b(bg)\s*\.\s*Go\s*\(|\.\s*(semesterCalendar)\s*\(/g;
    for (const match of body.matchAll(tokens)) {
      const args = body.slice(match.index + match[0].length);
      if (match[1]) {
        const search = /^\s*(['"])\/eams\/teach\/grade\/course\/person!search\.action\?semesterId=([0-9]{1,10})&projectType=\1\s*,\s*(['"])semesterGrade\3\s*\)/.exec(args);
        // Other bg.Go calls can exist; only grade-result calls are relevant.
        if (search) searches.push(search[2]);
        else if (/^\s*['"]\/eams\/teach\/grade\/course\/person!search\.action/.test(args)) gradeUnknown();
      } else if (match[2]) {
        if (calendarTags) {
          const prefix = body.slice(Math.max(0, match.index - 256), match.index);
          const selector = /(?:\bjQuery|\$)\s*\(\s*(["'])#(semesterBar[0-9]+Semester)\1\s*\)\s*$/.exec(prefix);
          if (!selector) semesterMissing();
          calendarTags.add(selector[2]);
        }
        const object = /^\s*\{((?:"[^"\\]*"|'[^'\\]*'|[^{}"'])*)\}\s*[,)]/.exec(args);
        if (!object) gradeUnknown();
        // Read plain properties in order so a quoted value cannot impersonate a key.
        const property = /\s*([\w$]+|"[\w$]+"|'[\w$]+')\s*:\s*("[^"\\]*"|'[^'\\]*'|[\w$]+)\s*(,|$)/y;
        let cursor = 0, value;
        const properties = new Map();
        while (cursor < object[1].length) {
          property.lastIndex = cursor;
          const field = property.exec(object[1]);
          if (!field) gradeUnknown();
          cursor = property.lastIndex;
          const key = field[1].replace(/["']/g, "");
          if (properties.has(key)) semesterDuplicate();
          properties.set(key, field[2]);
          if (key !== "value") continue;
          const digits = /^(['"])([0-9]{1,10})\1$/.exec(field[2]);
          if (value !== undefined) semesterDuplicate();
          if (!digits) semesterMismatch();
          value = digits[2];
        }
        if (value === undefined) semesterMissing();
        if (calendarTags && !/^(?:"false"|'false')$/.test(properties.get("empty"))) semesterMismatch();
        calendars.push(value);
      }
    }
  }
  if (searches.length > 1 || calendars.length > 2) semesterDuplicate();
  const value = exam ? calendars[0] : searches[0];
  if (!value || !calendars.length) semesterMissing();
  if (calendars.some(item => item !== value)) semesterMismatch();
  return value;
}

function parseGradeSemester(html, entryUrl, details = false, exam = false) {
  const tags = /<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi;
  const source = stripComments(html);
  let form = null, semester = null, projectForm = null;
  let closed = false;
  try {
    for (const [tag, closing, type] of stripInert(source).matchAll(tags)) {
      const name = type.toLowerCase();
      if (name === "form") {
        if (closing) {
          if (semester?.form === form) closed = true;
          form = null;
        } else {
          if (form) gradeUnknown();
          const action = attr(tag, "action");
          const target = action && new URL(action, entryUrl);
          form = {valid: target && target.origin === new URL(entryUrl).origin &&
            !target.username && !target.password && !target.search && !target.hash &&
            route(target) === new URL(entryUrl).pathname};
        }
      } else if (!closing) {
        const field = attr(tag, "name", semesterDuplicate);
        if (field?.includes("&")) gradeUnknown();
        if (field === "semester.id") {
          const value = attr(tag, "value", semesterDuplicate);
          if (semester) semesterDuplicate();
          if (!form?.valid || name !== "input" || attr(tag, "type")?.toLowerCase() !== "hidden" ||
              attr(tag, "form") !== null || attr(tag, "disabled") !== null || (value !== "" && !/^[0-9]{1,10}$/.test(value))) gradeUnknown();
          semester = {form, value};
        } else if (field === "project.id") {
          if (projectForm || !form?.valid || name !== "select" || attr(tag, "form") !== null ||
              (details && (attr(tag, "disabled") !== null || attr(tag, "multiple") !== null))) gradeUnknown();
          projectForm = form;
        }
      }
    }
    if (!semester || !projectForm) semesterMissing();
    if (form || !closed || semester.form !== projectForm) semesterMismatch();
    const calendarTags = details ? new Set() : null;
    const scriptValue = gradeScriptSemester(source, calendarTags, exam);
    if (semester.value !== "" && semester.value !== scriptValue) semesterMismatch();
    if (!details) return scriptValue;
    const [tagId] = calendarTags;
    if (calendarTags.size !== 1) semesterDuplicate();
    return {semester: scriptValue, tagId};
  } catch (reason) {
    if (gradeFailures.has(reason)) throw reason;
    gradeUnknown();
  }
}

const gradeId = (value) => typeof value === "string" && /^[0-9]{1,10}$/.test(value);
const gradeTermLabel = /^([0-9]{4})-([0-9]{4}) 第 ([12]) 学期$/;
const gradeRowTerm = (label) => label.replace(/ 第 ([12]) 学期$/, " $1");
const defaultGradeKey = "current";
const gradeNotPublished = "GRADE_NOT_PUBLISHED";
const gradeEvaluationRequired = "GRADE_EVALUATION_REQUIRED";
function queryFailure(code, kind, message) {
  const reason = new SessionError(code, message);
  gradeFailures.set(reason, kind);
  throw reason;
}
const gradeListUnknown = (kind = "semester_list_invalid") => queryFailure("GRADE_SEMESTERS", kind, "无法获取往期学期，保留本机缓存");
const projectUnknown = (kind = "project_missing") => queryFailure("PROJECT_VALUE", kind, "无法确认教务项目，保留本机缓存");
const switchMismatch = () => queryFailure("SWITCH_MISMATCH", "switch_mismatch", "返回页面与所选学期不一致，保留本机缓存");
const newestFirst = (a, b) => b.label.localeCompare(a.label);

// Scan the entire object literal; opaque DOM strings are consumed, never decoded or executed.
function parseGradeTerms(source) {
  const entry = /\s*\{\s*id\s*:\s*([0-9]{1,10})\s*,\s*schoolYear\s*:\s*"([0-9]{4})-([0-9]{4})"\s*,\s*name\s*:\s*"([12])"\s*\}/y;
  let index = 0, semesterId;
  const terms = [], ids = new Set(), labels = new Set(), groups = new Set(), keys = new Set();
  function take(pattern) {
    pattern.lastIndex = index;
    const match = pattern.exec(source);
    if (match) index = pattern.lastIndex;
    return match;
  }
  function need(pattern) { return take(pattern) || gradeListUnknown(); }
  function unique(set, key) {
    if (set.has(key)) gradeListUnknown("semester_list_dup");
    set.add(key);
  }
  function semesters() {
    need(/\s*\{/y);
    do {
      unique(groups, need(/\s*(y(?:[0-9]|[1-3][0-9]))\s*:/y)[1]);
      need(/\s*\[/y);
      if (take(/\s*\]/y)) continue;
      do {
        const [, id, start, end, term] = need(entry);
        const label = `${start}-${end} 第 ${term} 学期`;
        if (terms.length >= 40 || Number(start) < 1 || Number(end) !== Number(start) + 1) gradeListUnknown();
        unique(ids, Number(id));
        unique(labels, label);
        terms.push({id, label});
      } while (take(/\s*,/y));
      need(/\s*\]/y);
    } while (take(/\s*,/y));
    need(/\s*\}/y);
  }
  need(/\s*\{/y);
  do {
    const key = need(/\s*(yearDom|termDom|semesters|yearIndex|termIndex|semesterId)\s*:/y)[1];
    unique(keys, key);
    if (key === "semesters") semesters();
    else if (key === "yearDom" || key === "termDom") need(/\s*"(?:[^"\\\x00-\x1f]|\\(?:["'\\/bfnrtv]|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}))*"/y);
    else {
      const value = need(/\s*"([0-9]{1,10})"/y)[1];
      if (key === "semesterId") semesterId = value;
    }
  } while (take(/\s*,/y));
  need(/\s*\}/y);
  if (source.slice(index).trim()) gradeListUnknown();
  if (keys.size !== 6 || !terms.length) gradeListUnknown("semester_list_missing");
  return {terms: terms.sort(newestFirst), semesterId};
}

function parseProjectValue(source) {
  const option = /\s*(<option\b(?=[\s>])(?:"[^"]*"|'[^']*'|[^<>"'])*>)[^<>]*<\/option\s*>/iy;
  let cursor = 0, selected = null;
  while (source.slice(cursor).trim()) {
    option.lastIndex = cursor;
    const match = option.exec(source);
    if (!match) projectUnknown();
    cursor = option.lastIndex;
    const duplicate = () => projectUnknown("project_ambiguous");
    if (attr(match[1], "selected", duplicate) === null) continue;
    if (selected !== null) duplicate();
    const value = attr(match[1], "value", duplicate);
    if (!gradeId(value) || attr(match[1], "disabled", duplicate) !== null) projectUnknown();
    selected = value;
  }
  if (selected === null) projectUnknown();
  return selected;
}

function createGradeApi(session, storage) {
  // key -> why the school returned no grade table (not published yet / evaluation required).
  const fresh = new Map(), unpublished = new Map();
  let remote = null;
  function validate(value, key) {
    if (!value || typeof value.updatedAt !== "string" || !Number.isFinite(Date.parse(value.updatedAt)) ||
        !Array.isArray(value.rows) || !value.rows.every(validGradeRow)) return null;
    const label = key === defaultGradeKey ? null : value.semesterLabel;
    if (key !== defaultGradeKey && (typeof label !== "string" || !gradeTermLabel.test(label) ||
        value.rows.some(row => row.semester !== gradeRowTerm(label)))) return null;
    return {updatedAt: value.updatedAt, rows: value.rows, ...(label ? {semesterLabel: label} : {})};
  }
  function storeGradeResult(key, result) {
    if (result?.code === gradeNotPublished || result?.code === gradeEvaluationRequired) {
      unpublished.set(key, result.code);
      return result.code;
    }
    const value = validate(result, key);
    if (!value) gradeUnknown();
    if (!storage.saveGrades(JSON.stringify(value), value.updatedAt, key)) {
      error("GRADE_STORAGE", "已读取成绩，但未能写入本机缓存");
    }
    fresh.set(key, value);
  }
  return {
    async refreshTerms() { remote = await session.gradeTerms(); },
    terms() {
      if (remote) return [...remote];
      const options = new Map();
      try {
        for (const {id, label} of JSON.parse(storage.listGradeSemesters() || "[]")) {
          if (gradeId(id) && typeof label === "string" && gradeTermLabel.test(label) && !options.has(id)) options.set(id, {id, label});
        }
      } catch (_) { /* no usable local index */ }
      return [...options.values()].sort(newestFirst);
    },
    async sync(key = defaultGradeKey) {
      fresh.delete(key);
      unpublished.delete(key);
      const result = await session.grades(key);
      return storeGradeResult(key, result);
    },
    // Sync the school's default term; when the school gates it (evaluation required / not published),
    // fall back to the newest earlier term. Nothing is overwritten unless a term really syncs.
    async syncWithFallback(key = defaultGradeKey) {
      if (key === defaultGradeKey && typeof session.gradesWithFallback === "function") {
        fresh.delete(key);
        unpublished.delete(key);
        const res = await session.gradesWithFallback();
        if (res.older) remote = res.older;
        if (res.reason) unpublished.set(key, res.reason);
        if (res.fellBack) {
          fresh.delete(res.shown);
          unpublished.delete(res.shown);
          storeGradeResult(res.shown, res.value);
          return {outcome: undefined, shown: res.shown, fellBack: true, reason: res.reason, label: res.label};
        }
        if (res.value) {
          storeGradeResult(key, res.value);
          return {outcome: undefined, shown: key, fellBack: false, reason: null};
        }
        if (res.latestCode) unpublished.set(res.shown, res.latestCode);
        return {outcome: res.outcome, shown: res.shown, fellBack: false, reason: res.reason};
      }
      const outcome = await this.sync(key);
      const gated = outcome === gradeNotPublished || outcome === gradeEvaluationRequired;
      if (!gated || key !== defaultGradeKey) return {outcome, shown: key, fellBack: false, reason: gated ? outcome : null};
      await this.refreshTerms();
      const latest = this.terms()[0];
      if (!latest) return {outcome, shown: key, fellBack: false, reason: outcome};
      const next = await this.sync(latest.id);
      const stillGated = next === gradeNotPublished || next === gradeEvaluationRequired;
      return stillGated ? {outcome: next, shown: latest.id, fellBack: false, reason: outcome}
        : {outcome: undefined, shown: latest.id, fellBack: true, reason: outcome, label: latest.label};
    },
    async grades(key = defaultGradeKey) {
      if (fresh.has(key)) return {...fresh.get(key), stale: false};
      try {
        const value = validate(JSON.parse(storage.loadGrades(key) || "null"), key);
        return value && {...value, stale: true};
      } catch (_) { return null; }
    },
    hasCurrentGrades() {
      const f = fresh.get(defaultGradeKey);
      if (f) return f.rows.length > 0;
      try {
        const value = validate(JSON.parse(storage.loadGrades(defaultGradeKey) || "null"), defaultGradeKey);
        return Boolean(value && value.rows.length > 0);
      } catch (_) { return false; }
    },
    populatedTerms() {
      const options = new Map();
      for (const [key, value] of fresh.entries()) {
        if (key !== defaultGradeKey && gradeId(key) && value?.rows?.length &&
            typeof value.semesterLabel === "string" && gradeTermLabel.test(value.semesterLabel)) {
          options.set(key, {id: key, label: value.semesterLabel});
        }
      }
      try {
        for (const {id, label} of JSON.parse(storage.listGradeSemesters() || "[]")) {
          if (id === defaultGradeKey || !gradeId(id) || typeof label !== "string" || !gradeTermLabel.test(label) || options.has(id)) continue;
          if (fresh.has(id)) continue;
          const value = validate(JSON.parse(storage.loadGrades(id) || "null"), id);
          if (value && value.rows.length > 0) options.set(id, {id, label});
        }
      } catch (_) { /* no usable local index */ }
      return [...options.values()].sort(newestFirst);
    },
    isUnpublished(key) { return unpublished.has(key); },
    unpublishedReason(key) { return unpublished.get(key) || null; },
    async syncHistory() {
      if (typeof session.historyGrades !== "function") return false;
      const res = await session.historyGrades();
      if (!res || res.code === gradeNotPublished || res.code === gradeEvaluationRequired) return false;
      if (!Array.isArray(res.termsData)) return false;
      remote = res.termsData.map(({id, label}) => ({id, label})).sort(newestFirst);
      for (const entry of res.termsData) {
        fresh.delete(entry.id);
        unpublished.delete(entry.id);
        storeGradeResult(entry.id, {updatedAt: res.updatedAt, rows: entry.rows, semesterLabel: entry.label});
      }
      return true;
    },
    markCached() { fresh.clear(); },
    reset() { fresh.clear(); unpublished.clear(); remote = null; }
  };
}

// An explicit sync is the only writer. The view reads the already validated snapshot.
const EXAM_TERMS_STORAGE_KEY = "kege.direct.examTerms.v1";
function createExamApi(session, storage, local = null) {
  const fresh = new Map();
  let remote = null;
  function normalize(value, key) {
    if (!(value?.batches?.length <= 4)) return null;
    const result = normalizeExamSnapshot(value);
    if (key === defaultGradeKey) return result;
    return result && gradeTermLabel.test(value.semesterLabel) ? {...result, semesterLabel: value.semesterLabel} : null;
  }
  function validTerms(list) {
    if (!Array.isArray(list)) return [];
    const options = new Map();
    for (const item of list) {
      const id = item?.id, label = item?.label;
      if (gradeId(id) && typeof label === "string" && gradeTermLabel.test(label) && !options.has(id)) {
        options.set(id, {id, label});
      }
    }
    return [...options.values()].sort(newestFirst);
  }
  function cachedTerms() {
    try { return validTerms(JSON.parse(storage.listExamSemesters() || "[]")); }
    catch (_) { return []; }
  }
  function readPersistedTerms() {
    try {
      const raw = local?.getItem?.(EXAM_TERMS_STORAGE_KEY);
      return raw ? validTerms(JSON.parse(raw)) : [];
    } catch (_) { return []; }
  }
  function writePersistedTerms(list) {
    try {
      if (list.length) local?.setItem?.(EXAM_TERMS_STORAGE_KEY, JSON.stringify(list));
      else local?.removeItem?.(EXAM_TERMS_STORAGE_KEY);
    } catch (_) {}
  }
  function clearPersistedTerms() {
    try { local?.removeItem?.(EXAM_TERMS_STORAGE_KEY); } catch (_) {}
  }
  return {
    async refreshTerms() {
      remote = validTerms(await session.examTerms());
      writePersistedTerms(remote);
    },
    terms() {
      const primary = remote !== null ? remote : readPersistedTerms();
      return validTerms([...primary, ...cachedTerms()]);
    },
    async sync(key = defaultGradeKey) {
      fresh.delete(key);
      const result = await session.exams(key);
      const value = normalize(result, key);
      if (!value || !gradeId(result.semesterId) || (key !== defaultGradeKey && result.semesterId !== key)) examUnknown();
      if (!storage.saveExams(JSON.stringify(value), value.updated_at, result.semesterId, key === defaultGradeKey)) error("EXAM_STORAGE", "已读取考试，但未能写入本机缓存");
      fresh.set(key, value);
    },
    async exams(key = defaultGradeKey) {
      if (fresh.has(key)) return {status: 200, body: fresh.get(key)};
      let value;
      try { value = normalize(JSON.parse(storage.loadExams(key) || "null"), key); } catch (_) { /* invalid cache */ }
      return value ? {status: 200, body: {...value, stale: true}} :
        {status: 404, body: {code: "EXAM_NOT_CACHED", error: "本机暂无所选学期的考试缓存，请点击下方按钮或刷新同步。"}};
    },
    clear() {
      fresh.clear();
      remote = null;
      clearPersistedTerms();
      return storage.clearSnapshot();
    },
    markCached() { fresh.clear(); }
  };
}
const redirect = (status) => [301, 302, 303, 307, 308].includes(status);
const error = (code, message) => { throw new SessionError(code, message); };
const form = (data) => new URLSearchParams(data).toString();
function header(result, key) {
  const headers = result.headers || {};
  return Object.entries(headers).find(([name]) => name.toLowerCase() === key)?.[1] || "";
}
// Approximate HTML shape for display only; never retain cell text or raw headers.
function gradeCharset(result) {
  const source = header(result, "content-type");
  const params = /;\s*([^\s=;]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]*))\s*)?(?=;|$)/g;
  const labels = [...source.matchAll(params)].filter(m => m[1].toLowerCase() === "charset");
  if (labels.length === 0) return /;\s*charset\s*=/i.test(source) ? "other" : "none";
  if (labels.length !== 1) return "other";
  const label = (labels[0][2] ?? labels[0][3] ?? labels[0][4] ?? "").toLowerCase();
  return ["utf-8", "gbk", "gb2312", "gb18030"].includes(label) ? label : "other";
}

// Fixed vocabularies only: the diagnostic names which labels matched, never page text.
const profileWords = ["评教", "评估", "问卷", "登录", "重新登录", "超时", "过期", "权限", "暂无", "无记录",
  "未开放", "未公布", "未发布", "请先", "维护", "错误", "异常", "关闭", "不在", "时间"];
const profileScriptHints = [["location", /\blocation\s*[.=]/], ["top", /\b(?:top|parent)\s*\.\s*(?:location|bg)\b/],
  ["alert", /\balert\s*\(/], ["submit", /\.\s*submit\s*\(/], ["bg", /\bbg\s*\.\s*(?:Go|form|ready)\b/], ["login", /login/i]];
function pageProfile(source) {
  const noComments = source.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const scripts = [...noComments.matchAll(/<script\b[^>]*>([\s\S]*?)(?:<\/script\s*>|$)/gi)].map((m) => m[1]).join("\n");
  const visible = noComments.replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ").replace(/<[^<>]*>/g, " ").replace(/\s+/g, " ").trim();
  const inputs = {};
  for (const [tag] of noComments.matchAll(/<input\b[^>]*>/gi)) {
    const type = (/\btype\s*=\s*["']?([a-z]+)/i.exec(tag)?.[1] || "text").toLowerCase();
    const label = ["hidden", "text", "submit", "button", "checkbox", "radio"].includes(type) ? type : "other";
    inputs[label] = (inputs[label] || 0) + 1;
  }
  return {
    visibleChars: [...visible].length,
    words: profileWords.filter((word) => visible.includes(word)),
    scriptHints: profileScriptHints.filter(([, pattern]) => pattern.test(scripts)).map(([label]) => label),
    inputs,
    metaRefresh: /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(noComments),
  };
}
function gradeShape(html) {
  const tags = /<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi;
  const thLengths = [];
  let depth = 0, firstTable = false, firstRow = 0, firstRowTd = 0;
  let hasForm = false, hasInput = false, textStart = 0, cell = null;
  const endCell = () => {
    if (cell !== null) thLengths.push([...cell.replace(/\s+/g, " ").trim()].length);
    cell = null;
  };
  for (const tag of html.matchAll(tags)) {
    if (cell !== null) cell += html.slice(textStart, tag.index);
    textStart = tag.index + tag[0].length;
    const name = tag[2].toLowerCase(), closing = !!tag[1];
    if (["th", "td", "tr", "table"].includes(name)) endCell();
    if (name === "th" && !closing) cell = "";
    if (name === "br" && !closing && cell !== null) cell += " ";
    if (name === "table") {
      if (!closing && !firstTable) { firstTable = true; depth = 1; }
      else if (depth > 0) depth += closing ? -1 : 1;
    } else if (depth === 1 && name === "tr") {
      if (!closing && firstRow === 0) firstRow = 1;
      else if (firstRow === 1) firstRow = 2;
    } else if (depth === 1 && firstRow === 1 && name === "td" && !closing) firstRowTd++;
    if (!closing && name === "form") hasForm = true;
    if (!closing && name === "input") hasInput = true;
  }
  if (cell !== null) cell += html.slice(textStart);
  endCell();
  return {thLengths, firstRowTd, hasForm, hasInput};
}

function text(result) {
  if (typeof result.body === "string") return result.body;
  if (!(result.body instanceof Uint8Array)) return "";
  if (/charset\s*=\s*["']?(?:gbk|gb2312|gb18030)/i.test(header(result, "content-type"))) {
    return new TextDecoder("gb18030").decode(result.body);
  }
  try { return new TextDecoder("utf-8", {fatal: true}).decode(result.body); }
  catch (_) { return new TextDecoder("gb18030").decode(result.body); }
}
function route(target) {
  const index = target.pathname.search(/;|%3b/i);
  if (index < 0) return target.pathname;
  if (/[/\\]|%2f|%5c|%25/i.test(target.pathname.slice(index))) return "";
  return target.pathname.slice(0, index);
}
// Display only: keep in step with real_probe.py::_diagnostic_target. Never use
// these fields to validate a request or store the original URL in the trace.
const failureReasons = new Set([
  "policy_rejected", "round_state", "timeout_connect", "timeout_read", "dns_failure", "connect_refused",
  "connection_reset", "tls_failure", "response_too_large", "io_other", "unexpected",
]);
const policyCodes = new Set([
  "auth_login_service", "captcha_query", "sso_ticket_format", "sso_query", "exam_query", "grade_query",
  "host_or_port", "userinfo_or_fragment", "bad_path_parameter", "post_form", "unexpected_query", "method_or_route", "bad_uri",
]);
const ticketClasses = ["has_other_ascii", "has_non_ascii", "has_whitespace_or_control", "none"];

function failureLabels(response) {
  if (!failureReasons.has(response.reason)) return "";
  let labels = " " + response.reason;
  if (response.reason !== "policy_rejected" || !policyCodes.has(response.policyCode)) return labels;
  labels += " " + response.policyCode;
  if (response.policyCode !== "sso_ticket_format" || !Number.isInteger(response.ticketLength) ||
      response.ticketLength < 0 || response.ticketLength > 8192 || !Array.isArray(response.ticketClasses)) return labels;
  const tags = ticketClasses.filter(tag => response.ticketClasses.includes(tag));
  if (tags.length && tags.length === response.ticketClasses.length && !(tags.length > 1 && tags.includes("none"))) {
    labels += ` ticket_length=${response.ticketLength} ${tags.join(" ")}`;
  }
  return labels;
}

function diagnosticTarget(method, url, allowedHosts, secrets) {
  method = ["GET", "POST", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(method) ? method : "<other-method>";
  let target;
  try { target = new URL(url); }
  catch (_) { return {method, scheme: "<unknown>", host: "<other-host>", path: "<redacted>"}; }
  const scheme = ["http:", "https:"].includes(target.protocol) ? target.protocol.slice(0, -1) : "<other-scheme>";
  const host = allowedHosts.includes(target.hostname) ? target.hostname : "<other-host>";
  const path = target.pathname.split(/;|%3b/i, 1)[0].split("/").map((raw) => {
    let segment;
    try { segment = decodeURIComponent(raw); }
    catch (_) { return "<redacted>"; }
    return raw.length > 40 || /[^A-Za-z0-9._!~-]/.test(segment) ||
      secrets.some((secret) => secret && segment.toLowerCase().includes(secret.toLowerCase())) ||
      /ticket|jsessionid|token/i.test(segment) || /^(?:(?:ST|PT|TGT)-|eyJ[A-Za-z0-9_-]*\.)/i.test(segment) ||
      /^[A-Za-z0-9_~-]{24,}$|^[0-9]+$/.test(segment) ? "<redacted>" : segment;
  }).join("/") || "/";
  return {method, scheme, host, path};
}
function pickSemester(html, month) {
  const entries = [...html.matchAll(/\{id:(\d+),schoolYear:"(\d{4}-\d{4})",name:"([^"]+)"\}/g)];
  const year = entries.map((entry) => entry[2]).sort().pop();
  const latest = entries.filter((entry) => entry[2] === year);
  const selected = latest.find((entry) => entry[3] === (month >= 2 && month <= 7 ? "2" : "1")) || latest[0];
  return selected && {id: selected[1], label: `${selected[2]} · 第 ${selected[3]} 学期`};
}
function extractSelectedSemesterId(html) {
  if (typeof html !== "string" || !html) return null;
  const source = stripComments(html);
  const cal = /\.semesterCalendar\s*\(\s*\{[^}]*\bvalue\s*:\s*["']([0-9]{1,10})["']/.exec(source);
  if (cal) return cal[1];
  const input = /<input\b(?=[^>]*\bname\s*=\s*["']semester\.id["'])(?=[^>]*\bvalue\s*=\s*["']([0-9]{1,10})["'])[^>]*>/i.exec(source);
  return input ? input[1] : null;
}
function expectedTermForDate(year, month) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  if (month >= 2 && month <= 7) return {schoolYear: `${year - 1}-${year}`, term: "2"};
  if (month === 1) return {schoolYear: `${year - 1}-${year}`, term: "1"};
  return {schoolYear: `${year}-${year + 1}`, term: "1"};
}
function matchCachedSemester(selectedId, cachedList, year, month) {
  if (!selectedId || !Array.isArray(cachedList)) return null;
  const expected = expectedTermForDate(year, month);
  if (!expected) return null;
  const entry = cachedList.find((item) => String(item?.id || "") === String(selectedId));
  const label = typeof entry?.label === "string" ? entry.label.trim() : "";
  const m = /^(\d{4}-\d{4})\s*(?:[·・]\s*)?第\s*([12])\s*学期$/.exec(label);
  if (!m || m[1] !== expected.schoolYear || m[2] !== expected.term) return null;
  return {id: String(selectedId), label: `${m[1]} · 第 ${m[2]} 学期`};
}
function imageUrl(result) {
  const bytes = result.body;
  const prefix = (values) => values.every((v, i) => bytes[i] === v);
  if (!(bytes instanceof Uint8Array)) error("CAPTCHA_IMAGE", "验证码图片无法识别");
  const mime = prefix([137, 80, 78, 71, 13, 10, 26, 10]) ? "png" :
    prefix([255, 216, 255]) ? "jpeg" : prefix([71, 73, 70, 56]) ? "gif" : "";
  if (!mime) error("CAPTCHA_IMAGE", "验证码图片无法识别");
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return `data:image/${mime};base64,${btoa(binary)}`;
}

function classifyAuth(raw, hadCaptcha) {
  // Restriction and credential failures take precedence over CAPTCHA form markers.
  const message = raw.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<[^>]*>/gi, " ");
  if (/锁定|稍后再试|(?:尝试|失败)次数过多/.test(message)) return "account_locked";
  if (/用户名或密码|密码(?:错误|有误|不正确)|(?:账号|帐号|账户)或密码|用户不存在/.test(message)) return "bad_credentials";
  if (/(?:验证码|动态码).{0,12}(?:错误|有误|不正确)/.test(message)) return "captcha_wrong";
  if (/(?:请输入|需要).{0,12}(?:验证码|动态码)|(?:验证码|动态码).{0,12}(?:不能为空|必填|缺失)/.test(message)) return "captcha_required";
  if (hadCaptcha && /(?:登录表单|表单|登录页面).{0,12}(?:过期|失效)/.test(message)) return "captcha_required";
  const nextForm = parseLoginPage(raw);
  return nextForm.execution && (nextForm.hasCaptchaSource || (!hadCaptcha && nextForm.hasCaptcha)) ? "captcha_required" : "unknown";
}

class DirectSession {
  constructor({request, authBase, eamsBase, beginRound, endRound, finishRound = endRound, beginExamRound, beginGradeRound, beginProfileRound, beginResumeRound, hasAuthSession, hasEamsSession, clearEamsCookies, clearAuthCookies, setPersistSession, cachedSemesters, crypto, month, year, now = Date.now}) {
    this.request = request;
    this.beginRound = beginRound;
    this.endRound = endRound;
    this.finishRound = finishRound;
    this.beginExamRound = beginExamRound;
    this.beginGradeRound = beginGradeRound;
    this.beginProfileRound = beginProfileRound;
    this.beginResumeRound = beginResumeRound;
    this.hasAuthSession = hasAuthSession;
    this.hasEamsSession = hasEamsSession;
    this.clearEamsCookies = clearEamsCookies;
    this.clearAuthCookies = clearAuthCookies;
    this.setPersistSession = setPersistSession;
    this.cachedSemesters = cachedSemesters;
    this.persistRequested = false;
    this.homeProfile = null;
    this.auth = new URL(authBase);
    this.eams = new URL(eamsBase);
    this.loginUrl = authBase + "/login?" + form({service: eamsBase + "/ssoLogin.action"});
    this.crypto = crypto;
    this.now = now;
    this.month = month || (() => Number(new Intl.DateTimeFormat("en", {timeZone: "Asia/Shanghai", month: "numeric"}).format(new Date())));
    this.year = year || (() => Number(new Intl.DateTimeFormat("en", {timeZone: "Asia/Shanghai", year: "numeric"}).format(new Date())));
    this.active = false;
    this.trace = [];
    this.cachedProject = null;
    this.cachedTerms = {exam: null, grade: null};
    this.lastTimetableTerm = null;
  }

  setPersist(enabled) {
    this.persistRequested = Boolean(enabled);
    if (!this.persistRequested) {
      this.setPersistSession?.(false);
    }
  }

  stop(retain = false) {
    this.challenge = null;
    this.prepared = null;
    this.legacy = false;
    this.credentials = null;
    if (!retain) {
      this.cachedProject = null;
      this.cachedTerms = {exam: null, grade: null};
      this.lastTimetableTerm = null;
    }
    if (this.active) (retain ? this.finishRound : this.endRound)();
    else if (!retain) this.endRound();
    this.active = false;
  }

  diagnostic(includeTrace = true) {
    const last = includeTrace ? this.trace[this.trace.length - 1] : null;
    if (!last) return "诊断：#0 — — — — — HTTP — other（无请求）";
    const format = (row) => `#${row.sequence} ${/^(考试|成绩|切换学期|学期列表|项目值|往期切换|登录页预取|验证码预取|静默认证|历年成绩)/.test(row.stage) ? row.stage + " " : ""}${row.method} ${row.host} ${row.path} HTTP ${row.status}`;
    const previous = this.trace.slice(0, -1);
    return [`诊断：#${last.sequence} ${last.stage} ${last.method} ${last.scheme} ${last.host} ${last.path} HTTP ${last.status} ${last.kind}${last.failureLabels || ""}`,
      ...(last.gradeResult && last.kind !== "other" ? [
        `结果页：字节数 ${last.gradeResult.bytes}；table 标记 ${last.gradeResult.hasTable ? "yes" : "no"}；th ${last.gradeResult.th}；tr ${last.gradeResult.tr}`,
        `内部解析：${last.gradeResult.parserClass} ${last.gradeResult.parserCode}`,
        ...(last.gradeResult.parserCode === "header_missing" ? [
          `th 字符数 [${last.gradeResult.thLengths.join(", ")}]；首表第一行 td ${last.gradeResult.firstRowTd}；form ${last.gradeResult.hasForm ? "yes" : "no"}；input ${last.gradeResult.hasInput ? "yes" : "no"}；script ${last.gradeResult.scripts}；charset ${last.gradeResult.charset}`,
        ] : []),
        ...(last.gradeResult.parserCode === "header_missing" && last.gradeResult.profile ? [
          `页面特征：可见字数 ${last.gradeResult.profile.visibleChars}；关键词 [${last.gradeResult.profile.words.join("、")}]；脚本 [${last.gradeResult.profile.scriptHints.join("、")}]；input ${JSON.stringify(last.gradeResult.profile.inputs)}；meta刷新 ${last.gradeResult.profile.metaRefresh ? "yes" : "no"}`,
        ] : []),
      ] : []),
      ...(this.authResult ? [`认证结果类别：${this.authResult}`] : []),
      ...(previous.length ? ["此前请求：", ...previous.map(format)] : []),
      ...(this.trace.some((row) => Number.isFinite(row.ms)) ?
        [`耗时：${this.trace.filter((row) => Number.isFinite(row.ms)).map((row) => `#${row.sequence} ${row.ms}ms`).join("；")}`] : [])].join("\n");
  }

  async _request(stage, method, target, body = "", captcha, inertChecks = false) {
    if (!this.active || this.count >= 16) error("REQUEST_LIMIT", "本轮已达到请求上限，未更新课表");
    this.count++;
    const safeTarget = stage === "登录页预取" ? this.auth.href + "/login" :
      stage === "验证码预取" ? this.auth.href + "/getCaptcha.htl" : target;
    const row = {sequence: this.count, stage, ...diagnosticTarget(method, safeTarget, [this.auth.hostname, this.eams.hostname],
      [this.credentials?.username, this.credentials?.password, captcha]), status: "—", kind: "other"};
    this.trace.push(row);
    if (this.trace.length > 9) this.trace.shift();
    // Native independently validates every destination and spaces all requests by >=3s.
    let response;
    const startedAt = Date.now();
    try { response = await this.request({method, url: String(target), body}); }
    catch (reason) { row.kind = "transport"; throw reason; }
    finally { row.ms = Date.now() - startedAt; }
    if (Number.isInteger(response.status) && response.status >= 100 && response.status < 599) row.status = response.status;
    if (stage === "成绩结果" || stage === "历年成绩") {
      row.gradeResult = {
        bytes: response.body instanceof Uint8Array ? response.body.byteLength :
          typeof response.body === "string" ? new TextEncoder().encode(response.body).byteLength : 0,
        hasTable: false, th: 0, tr: 0, parserClass: "none", parserCode: "none",
      };
    }
    if (response.status === 599) {
      row.kind = "transport";
      row.failureLabels = failureLabels(response);
      error("TRANSPORT", "未能完成学校请求：连接、证书或请求校验未通过");
    }
    const raw = text(response);
    const checked = inertChecks ? stripInert(raw) : raw;
    if (row.gradeResult) {
      // Count opening-tag markers in the same inert-stripped text seen by the parser.
      row.gradeResult.hasTable = /<table(?=[\s/>])/i.test(checked);
      row.gradeResult.scripts = (stripComments(raw).match(/<script(?=[\s/>])/gi) || []).length;
      row.gradeResult.charset = gradeCharset(response);
      row.gradeResult.th = (checked.match(/<th(?=[\s/>])/gi) || []).length;
      row.gradeResult.tr = (checked.match(/<tr(?=[\s/>])/gi) || []).length;
      // Profile the untouched response: the parser later sees script-stripped text.
      row.gradeResult.profile = pageProfile(raw);
    }
    if (/ORA-00257/.test(checked)) {
      row.kind = "school_db_error";
      error("SCHOOL_DB_ERROR", "陕理工教务服务器数据库异常（ORA-00257），请待学校修复后再试");
    }
    if ([408, 420, 429].includes(response.status) || /过快点击/.test(checked)) {
      row.kind = "rate_limited";
      error("RATE_LIMITED", "学校系统限制了请求频率，请稍后手动重试");
    }
    const authPost = stage === "认证POST" && method === "POST";
    const deniedStatus = [401, 403].includes(response.status);
    const deniedBody = /没有权限/.test(checked);
    if (deniedStatus) row.kind = "status_401_403";
    if (deniedBody || (deniedStatus && !authPost)) {
      if (deniedBody) row.kind = "body_no_permission";
      error("AUTH_REQUIRED", "学校系统未授权，已停止同步");
    }
    return {status: response.status, raw, response};
  }

  async prepare() {
    const fetchedAt = this.now();
    const page = await this._request("登录页预取", "GET", this.loginUrl);
    const params = parseLoginPage(page.raw);
    if (page.status !== 200 || !params.execution || !/<input\b[^>]*(?:name|id)=["']username["']/i.test(page.raw)) error("AUTH_PAGE", "未识别学校登录页，已停止同步");
    return { ...params, fetchedAt };
  }

  async captcha(params) {
    const image = await this._request("验证码预取", "GET", this.auth.href + "/getCaptcha.htl?_t=" + this.now());
    if (image.status !== 200) error("CAPTCHA_IMAGE", "未能读取验证码图片");
    const dataUrl = imageUrl(image.response);
    this.challenge = params;
    return {imageDataUrl: dataUrl, attempt: this.attempts + 1};
  }

  async prefetch({refresh = false, requireCaptcha = false} = {}) {
    if (this.loading || (this.active && (!refresh || !this.prepared))) error("BUSY", "正在同步");
    if (!this.active) {
      this.trace = [];
      this.authResult = null;
      if (!this.beginRound()) error("BUSY", "正在同步");
      this.active = true;
      this.count = 0;
      this.attempts = 0;
    }
    this.loading = true;
    this.challenge = this.prepared = null;
    try {
      const params = await this.prepare();
      const result = params.hasCaptcha || requireCaptcha ? await this.captcha(params) : {};
      this.prepared = params;
      return result;
    } catch (reason) { this.stop(); throw reason; }
    finally { this.loading = false; }
  }

  async start(username, password, code) {
    if (this.loading || (this.active && !this.prepared)) error("BUSY", "正在同步");
    if (!this.active) {
      const ready = await this.prefetch();
      this.legacy = code === undefined;
      // Keep the original two-step caller contract, but the UI always supplies code.
      if (ready.imageDataUrl) {
        if (code === undefined) this.credentials = {username, password};
        return ready;
      }
    }
    if (this.now() - this.prepared.fetchedAt >= 120_000) {
      return {...await this.prefetch({refresh: true, requireCaptcha: Boolean(this.challenge)}), refreshed: true};
    }
    if (this.challenge && !code?.trim()) error("CAPTCHA_INPUT", "请输入图片中的验证码");
    const params = this.prepared;
    const answer = this.challenge ? code.trim() : undefined;
    this.challenge = this.prepared = null;
    this.credentials = {username, password};
    if (answer) this.attempts++;
    try { return await this.submit(params, answer); }
    catch (reason) { this.stop(); throw reason; }
    finally { if (!this.legacy) this.credentials = null; }
  }

  async submitCaptcha(code) {
    if (!this.active || !this.challenge || !this.credentials || !code.trim()) error("CAPTCHA_INPUT", "请输入图片中的验证码");
    return this.start(this.credentials.username, this.credentials.password, code);
  }

  target(result, base, expected, ticket) {
    const location = header(result.response, "location");
    let target;
    // Reject inputs that URL() might normalize to a permitted path/origin.
    if (!location || /[\s\\#]|(?:^|\/)(?:\.|%2e){1,2}(?:\/|\?|$)/i.test(location) ||
        /^(?:https?:)?\/\/[^/?]*@/i.test(location)) error("SSO_TARGET", "学校登录跳转不在许可范围");
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(location)) {
      const absolute = /^(?:(http):)?\/\/([^/?]+)(?=\/|\?|$)/.exec(location);
      const host = this.eams.hostname.toLowerCase();
      if (!absolute || ![host, host + ":80"].includes(absolute[2].toLowerCase())) {
        error("SSO_TARGET", "学校登录跳转不在许可范围");
      }
    }
    try { target = new URL(location, base); }
    catch (_) { error("SSO_TARGET", "学校登录跳转不在许可范围"); }
    if (target.origin !== this.eams.origin || target.username || target.password ||
        route(target) !== this.eams.pathname + expected ||
        (ticket ? !/^\?ticket=[A-Za-z0-9._~%-]+$/.test(target.search) : target.href.includes("?"))) {
      error("SSO_TARGET", "学校登录跳转不在许可范围");
    }
    return target.href;
  }

  async submit(params, captcha) {
    const {username, password} = this.credentials;
    const encrypted = await cryptoApi.encryptPassword(password, params.pwdEncryptSalt, {crypto: this.crypto});
    this.authResult = null;
    const result = await this._request("认证POST", "POST", this.loginUrl, form({username, password: encrypted,
      _eventId: "submit", cllt: params.cllt, dllt: params.dllt, lt: params.lt,
      execution: params.execution, _encoded: "false", ...(captcha ? {captcha} : {})}), captcha);
    if ([200, 401, 403].includes(result.status)) {
      this.authResult = classifyAuth(result.raw, Boolean(captcha));
      switch (this.authResult) {
        case "bad_credentials":
          error("BAD_CREDENTIALS", "学号或密码不正确，已停止同步");
          break;
        case "account_locked":
          error("ACCOUNT_LOCKED", "学校账号暂时被限制登录，请稍后再试");
          break;
        case "captcha_required":
        case "captcha_wrong":
          if (this.attempts >= 3) error("CAPTCHA_LIMIT", "验证码尝试已达三次，请稍后重试");
          {
            const params = await this.prepare();
            const next = await this.captcha(params);
            this.prepared = params;
            return {...next, refreshed: true};
          }
      }
    }
    if (![301, 302, 303].includes(result.status)) error("AUTH_REJECTED", "学校未确认登录成功，已停止同步");
    await this._completeSso(result, username);
    this.credentials = null;
    const snapshot = await this.timetable();
    this.setPersistSession?.(Boolean(this.persistRequested));
    this.stop(true);
    return {snapshot, profile: this.homeProfile};
  }

  async _completeSso(result, username = null) {
    let url = this.target(result, this.loginUrl, "/ssoLogin.action", true);
    let hop = await this._request("SSO回调", "GET", url);
    if (!redirect(hop.status)) error("SSO_CHAIN", "学校登录跳转链不完整");
    url = this.target(hop, url, "/ssoLogin.action", false);
    hop = await this._request("SSO回调", "GET", url);
    if (!redirect(hop.status)) error("SSO_CHAIN", "学校登录跳转链不完整");
    url = this.target(hop, url, "/homeExt.action", false);
    hop = await this._request("教务首页", "GET", url);
    if (hop.status !== 200 || !/<(?:html|frameset)\b/i.test(hop.raw) ||
        !/教务|eams|homeExt|courseTableForStd/i.test(hop.raw) || this.blockedPage(hop.raw)) {
      error("SSO_HOME", "未识别教务首页，已停止同步");
    }
    const parsedHome = parseHomeProfile(hop.raw);
    const fallbackId = username || this.homeProfile?.studentId || null;
    this.homeProfile = {
      name: parsedHome?.name || this.homeProfile?.name || null,
      studentId: parsedHome?.studentId || fallbackId,
      role: "学生",
      updatedAt: new Date().toISOString()
    };
    return this.homeProfile;
  }

  _isLoginRedirectOrPage(response) {
    const raw = stripInert(response.raw);
    const blocked = !redirect(response.status) && this.blockedPage(raw);
    return redirect(response.status) || blocked || [401, 403].includes(response.status) ||
      /<form\b[^>]*\baction\s*=\s*["']?[^\s>"']*login|<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(raw);
  }

  async _silentSso() {
    let result;
    try {
      result = await this._request("静默认证", "GET", this.loginUrl);
    } catch (reason) {
      if (reason?.code === "AUTH_REQUIRED") {
        this.clearAuthCookies?.();
        return false;
      }
      throw reason;
    }
    if ([301, 302, 303].includes(result.status)) {
      await this._completeSso(result);
      return true;
    }
    if (result.status === 200) {
      this.clearAuthCookies?.();
      return false;
    }
    error("AUTH_REJECTED", "学校未确认登录状态，请重新登录");
  }

  async resumeTimetable() {
    if (this.loading || this.active) error("BUSY", "正在同步");
    if (!this.beginResumeRound?.()) return {restored: false, reason: "no_session"};
    this.trace = [];
    this.authResult = null;
    this.active = true;
    this.count = 0;
    let retain = true;
    try {
      const tryEams = this.hasEamsSession ? Boolean(this.hasEamsSession()) : true;
      if (tryEams) {
        try {
          const response = await this._request("课表页", "GET", this.eams.href + "/courseTableForStd.action");
          if (this._isLoginRedirectOrPage(response)) {
            this.clearEamsCookies?.();
          } else if (response.status !== 200) {
            error("COURSE_PAGE", "教务页面未确认可读，已停止同步");
          } else {
            const snapshot = await this._timetableFromPage(response.raw);
            return {restored: true, restoredBy: "eams", snapshot, profile: this.homeProfile};
          }
        } catch (reason) {
          if (reason?.code === "AUTH_REQUIRED") {
            this.clearEamsCookies?.();
          } else {
            throw reason;
          }
        }
      }
      if (this.hasAuthSession?.()) {
        const ssoOk = await this._silentSso();
        if (ssoOk) {
          const snapshot = await this.timetable();
          return {restored: true, restoredBy: "sso", snapshot, profile: this.homeProfile};
        }
      }
      retain = false;
      return {restored: false, reason: "expired"};
    } finally {
      this.stop(retain);
    }
  }

  async restoreEamsViaSso() {
    if (this.active) error("BUSY", "请先完成或取消本轮同步");
    if (!this.hasAuthSession?.() || !this.beginResumeRound?.()) return false;
    this.trace = [];
    this.authResult = null;
    this.active = true;
    this.count = 0;
    let retain = true;
    try {
      const ok = await this._silentSso();
      if (!ok) retain = false;
      return ok;
    } catch (reason) {
      if (reason?.code === "AUTH_REQUIRED" || reason?.code === "AUTH_REJECTED") {
        retain = false;
      }
      throw reason;
    } finally {
      this.stop(retain);
    }
  }

  async _withSsoRetry(runRound, expiredError) {
    try {
      return await runRound({preserveAuthOnExpired: Boolean(this.hasAuthSession?.())});
    } catch (reason) {
      if (reason?.code !== "AUTH_REQUIRED" || !this.hasAuthSession?.()) throw reason;
      const restored = await this.restoreEamsViaSso();
      if (!restored) throw expiredError();
      return await runRound({preserveAuthOnExpired: false});
    }
  }

  blockedPage(raw) {
    return /验证码|动态码|captchaImg|name=["']username["']|pwdEncryptSalt/i.test(raw);
  }

  async read(stage, method, path, body) {
    const response = await this._request(stage, method, this.eams.href + path, body);
    if (response.status !== 200 || this.blockedPage(response.raw)) {
      error("COURSE_PAGE", "教务页面未确认可读，已停止同步");
    }
    return response.raw;
  }

  async readRetainedPage(stage, path, expired = examExpired, unknown = examUnknown, gradeRead = null, body = null) {
    let result;
    try { result = await this._request(stage, body === null ? "GET" : "POST", this.eams.href + path, body ?? "", undefined, gradeRead !== null); }
    catch (reason) {
      if (reason.code === "AUTH_REQUIRED") expired();
      throw reason;
    }
    const raw = stripInert(result.raw);
    // Never follow redirects during a retained-session read, including redirects to login.
    const blocked = !redirect(result.status) && this.blockedPage(raw);
    if (redirect(result.status) || blocked ||
        /<form\b[^>]*\baction\s*=\s*["']?[^\s>"']*login|<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(raw)) {
      if (gradeRead === "result" && blocked) this.trace.at(-1).kind = "grade_result_blocked";
      expired();
    }
    if (result.status !== 200) {
      if (gradeRead === "result") gradeUnknown("grade_result_non200");
      unknown();
    }
    return gradeRead === "literal" ? result.raw : gradeRead === "entry" ? stripComments(result.raw) : raw;
  }

  async pastTerms(page, html, entry, exam) {
    let detail;
    try { detail = parseGradeSemester(html, this.eams.href + entry, true, exam); }
    catch (reason) {
      const kind = gradeFailures.get(reason);
      gradeListUnknown(kind === "grade_semester_duplicate" ? "semester_list_dup" :
        kind === "grade_semester_mismatch" ? "semester_list_invalid" : "semester_list_missing");
    }
    const raw = await page("学期列表", "/dataQuery.action", "literal",
      form({tagId: detail.tagId, dataType: "semesterCalendar", value: detail.semester, empty: "false"}), gradeListUnknown);
    const {terms, semesterId} = parseGradeTerms(raw);
    const current = terms.find(item => item.id === detail.semester);
    if (!current) gradeListUnknown("semester_list_missing");
    if (semesterId !== current.id) gradeListUnknown();
    return terms.filter(item => item.label < current.label);
  }

  async project(page) {
    if (this.cachedProject) return this.cachedProject;
    const value = parseProjectValue(await page("项目值", "/dataQuery.action", "literal", "entityId=", projectUnknown));
    this.cachedProject = value;
    return value;
  }

  checkSwitch(html, entry, term, exam) {
    let value;
    try { value = parseGradeSemester(html, this.eams.href + entry, true, exam).semester; }
    catch (_) { switchMismatch(); }
    if (value !== term.id) switchMismatch();
    return value;
  }

  examTerms() { return this.exams(null); }

  async exams(key = defaultGradeKey) {
    return this._withSsoRetry((opts) => this._examsRound(key, opts), examExpired);
  }

  async _examsRound(key = defaultGradeKey, {preserveAuthOnExpired = false} = {}) {
    if (this.active) error("BUSY", "请先完成或取消本轮同步");
    this.trace = [];
    this.authResult = null;
    if (!this.beginExamRound?.()) examExpired();
    this.active = true;
    this.count = 0;
    let retain = true;
    const page = (stage, path, mode = null, body = null, unknown = examUnknown) =>
      this.readRetainedPage(stage, path, examExpired, unknown, mode, body);
    try {
      if (key === null && this.cachedTerms.exam) return [...this.cachedTerms.exam];
      const html = await page("考试入口", examEntry, "entry");
      let term, options, semesterId;
      if (key === defaultGradeKey) {
        options = parseExamBatches(html);
        try { semesterId = parseGradeSemester(html, this.eams.href + examEntry, true, true).semester; }
        catch (_) { examUnknown(); }
      }
      else {
        const older = this.cachedTerms.exam || (this.cachedTerms.exam = await this.pastTerms(page, html, examEntry, true));
        if (key === null) return [...older];
        term = older.find(item => item.id === key);
        if (!term) gradeListUnknown("semester_list_missing");
        const batchOptions = parseExamBatches(html, true);
        const explicit = batchOptions.filter(item => item.selected);
        if (explicit.length > 1) examUnknown();
        const currentBatch = explicit[0] || batchOptions[0];
        const project = await this.project(page);
        const switched = await page("往期切换（考试）", examEntry, "entry",
          form({"semester.id": term.id, "examBatch.id": currentBatch.id, "project.id": project}));
        semesterId = this.checkSwitch(switched, examEntry, term, true);
        options = parseExamBatches(switched);
      }
      const batches = [], now = new Date();
      for (const {id, label} of options) {
        const raw = await page("考试批次页", examBatch + "?examBatch.id=" + id + (term ? "&_=" + Date.now() : ""));
        let rows;
        try { rows = parseExamTable(raw, now); } catch (_) { examUnknown(); }
        batches.push({label, rows});
      }
      return {updated_at: now.toISOString(), updated_ts: Math.floor(now.getTime() / 1000), batches, semesterId,
        ...(term ? {semesterLabel: term.label} : {})};
    } catch (reason) {
      const row = this.trace.at(-1);
      if (row && gradeFailures.has(reason)) row.kind = gradeFailures.get(reason);
      if (reason?.code === "AUTH_REQUIRED" && preserveAuthOnExpired) {
        this.clearEamsCookies?.();
        retain = true;
      } else {
        retain = ["EXAM_PAGE", "EXAM_BATCH_LIMIT", "RATE_LIMITED", "TRANSPORT", "SCHOOL_DB_ERROR", "GRADE_SEMESTERS", "PROJECT_VALUE", "SWITCH_MISMATCH"].includes(reason.code);
      }
      throw reason;
    } finally { this.stop(retain); }
  }

  gradeTerms() { return this.gradeRound(null); }

  grades(key = defaultGradeKey) { return this.gradeRound(key); }

  gradesWithFallback() { return this.gradeRound(defaultGradeKey, {fallback: true}); }

  _parseGradeResultHtml(raw) {
    let rows;
    try { rows = parseGradeTable(raw); }
    catch (reason) {
      const meta = this.trace.at(-1).gradeResult;
      if (reason instanceof GradeParseError && reason.shortCode === gradeNotPublished) {
        this.trace.at(-1).kind = "grade_not_published";
        meta.parserCode = "grade_not_published";
        return {code: gradeNotPublished};
      }
      const shortCode = reason instanceof GradeParseError && gradeParseKinds.has(reason.shortCode)
        ? reason.shortCode : "unknown";
      meta.parserClass = shortCode === "unknown" ? "unknown" : "GradeParseError";
      meta.parserCode = shortCode;
      // Conservative: a tiny page with no table that names both 评教 and 请先 is the school's
      // "evaluate teaching first" gate. Anything bigger or vaguer stays an unknown structure.
      if (shortCode === "header_missing" && !meta.hasTable && meta.profile.visibleChars <= 120 &&
          meta.profile.words.includes("评教") && meta.profile.words.includes("请先")) {
        this.trace.at(-1).kind = "grade_evaluation_required";
        meta.parserCode = "grade_evaluation_required";
        return {code: gradeEvaluationRequired};
      }
      if (shortCode === "header_missing") Object.assign(meta, gradeShape(raw));
      if (shortCode === "header_missing" && !meta.hasTable &&
          /^(?:无记录|暂无数据|没有记录)?$/.test(raw.replace(/<[^<>]*>/g, "").trim())) {
        gradeUnknown("grade_result_empty_without_evidence");
      }
      gradeUnknown(gradeParseKinds.get(shortCode));
    }
    return {rows};
  }

  async parseGradeResultPage(page, semester, term) {
    const raw = await page("成绩结果", gradeResult + "?semesterId=" + semester + "&projectType=&_=" + Date.now());
    const parsed = this._parseGradeResultHtml(raw);
    if (parsed.code) return parsed;
    const rows = parsed.rows;
    if (term && rows.some(row => row.semester !== gradeRowTerm(term.label))) semesterMismatch();
    return {updatedAt: new Date().toISOString(), rows, ...(term ? {semesterLabel: term.label} : {})};
  }

  async historyGrades() {
    return this._withSsoRetry((opts) => this._historyGradesRoundOnce(opts), gradeExpired);
  }

  async _historyGradesRoundOnce({preserveAuthOnExpired = false} = {}) {
    if (this.active) error("BUSY", "请先完成或取消本轮同步");
    this.trace = [];
    this.authResult = null;
    if (!this.beginGradeRound?.()) gradeExpired();
    this.active = true;
    this.count = 0;
    let retain = true;
    const page = (stage, path, mode = "result", body = null, unknown = gradeUnknown) =>
      this.readRetainedPage(stage, path, gradeExpired, unknown, mode, body);
    try {
      const html = await page("成绩入口", gradeEntry, "entry");
      const older = this.cachedTerms.grade || (this.cachedTerms.grade = await this.pastTerms(page, html, gradeEntry, false));
      const raw = await page("历年成绩", gradeHistory + "?projectType=MAJOR&_=" + Date.now());
      const parsed = this._parseGradeResultHtml(raw);
      if (parsed.code) return {code: parsed.code, older: [...older]};
      const byTerm = new Map();
      for (const row of parsed.rows) {
        if (!byTerm.has(row.semester)) byTerm.set(row.semester, []);
        byTerm.get(row.semester).push(row);
      }
      const termsData = [];
      for (const term of older) {
        const termRows = byTerm.get(gradeRowTerm(term.label));
        if (termRows?.length) {
          termsData.push({id: term.id, label: term.label, rows: termRows});
        }
      }
      return {older: [...older], termsData, updatedAt: new Date().toISOString()};
    } catch (reason) {
      const row = this.trace.at(-1);
      if (row && row.kind !== "grade_result_blocked" && row.kind !== "rate_limited" && row.kind !== "school_db_error") {
        row.kind = gradeFailures.get(reason) || ((row.stage === "成绩结果" || row.stage === "历年成绩") && reason.code === "AUTH_REQUIRED"
          ? "grade_result_expired" : "grade_result_other");
      }
      if (reason?.code === "AUTH_REQUIRED" && preserveAuthOnExpired) {
        this.clearEamsCookies?.();
        retain = true;
      } else {
        retain = ["GRADE_PAGE", "GRADE_SEMESTERS", "PROJECT_VALUE", "SWITCH_MISMATCH", "RATE_LIMITED", "TRANSPORT", "SCHOOL_DB_ERROR"].includes(reason.code);
      }
      throw reason;
    } finally { this.stop(retain); }
  }

  async gradeRound(key, {fallback = false} = {}) {
    return this._withSsoRetry((opts) => this._gradeRoundOnce(key, {fallback, ...opts}), gradeExpired);
  }

  async _gradeRoundOnce(key, {fallback = false, preserveAuthOnExpired = false} = {}) {
    if (this.active) error("BUSY", "请先完成或取消本轮同步");
    this.trace = [];
    this.authResult = null;
    if (!this.beginGradeRound?.()) gradeExpired();
    this.active = true;
    this.count = 0;
    let retain = true;
    const page = (stage, path, mode = "result", body = null, unknown = gradeUnknown) =>
      this.readRetainedPage(stage, path, gradeExpired, unknown, mode, body);
    try {
      if (key === null && this.cachedTerms.grade) return [...this.cachedTerms.grade];
      const html = await page("成绩入口", gradeEntry, "entry");
      let semester, term;
      const entryUrl = this.eams.href + gradeEntry;
      if (key === defaultGradeKey) semester = parseGradeSemester(html, entryUrl);
      else {
        const older = this.cachedTerms.grade || (this.cachedTerms.grade = await this.pastTerms(page, html, gradeEntry, false));
        if (key === null) return [...older];
        term = older.find(item => item.id === key);
        if (!term) gradeListUnknown("semester_list_missing");
        const project = await this.project(page);
        const switched = await page("切换学期", gradeEntry, "entry", form({"project.id": project, "semester.id": term.id}));
        semester = this.checkSwitch(switched, gradeEntry, term, false);
      }
      const firstResult = await this.parseGradeResultPage(page, semester, term);
      if (!fallback || key !== defaultGradeKey) return firstResult;
      const gated = firstResult?.code === gradeNotPublished || firstResult?.code === gradeEvaluationRequired;
      if (!gated) return {outcome: undefined, shown: key, fellBack: false, reason: null, value: firstResult};
      const older = this.cachedTerms.grade || (this.cachedTerms.grade = await this.pastTerms(page, html, gradeEntry, false));
      const latest = older[0];
      if (!latest) return {outcome: firstResult.code, shown: key, fellBack: false, reason: firstResult.code, older: [...older]};
      const project = await this.project(page);
      const switched = await page("切换学期", gradeEntry, "entry", form({"project.id": project, "semester.id": latest.id}));
      const latestSemester = this.checkSwitch(switched, gradeEntry, latest, false);
      const nextResult = await this.parseGradeResultPage(page, latestSemester, latest);
      const stillGated = nextResult?.code === gradeNotPublished || nextResult?.code === gradeEvaluationRequired;
      if (stillGated) {
        return {outcome: nextResult.code, shown: latest.id, fellBack: false, reason: firstResult.code,
          latestCode: nextResult.code, older: [...older]};
      }
      return {outcome: undefined, shown: latest.id, fellBack: true, reason: firstResult.code,
        label: latest.label, value: nextResult, older: [...older]};
    } catch (reason) {
      const row = this.trace.at(-1);
      if (row && row.kind !== "grade_result_blocked" && row.kind !== "rate_limited" && row.kind !== "school_db_error") {
        row.kind = gradeFailures.get(reason) || (row.stage === "成绩结果" && reason.code === "AUTH_REQUIRED"
          ? "grade_result_expired" : "grade_result_other");
      }
      if (reason?.code === "AUTH_REQUIRED" && preserveAuthOnExpired) {
        this.clearEamsCookies?.();
        retain = true;
      } else {
        retain = ["GRADE_PAGE", "GRADE_SEMESTERS", "PROJECT_VALUE", "SWITCH_MISMATCH", "RATE_LIMITED", "TRANSPORT", "SCHOOL_DB_ERROR"].includes(reason.code);
      }
      throw reason;
    } finally { this.stop(retain); }
  }

  async timetable() {
    const page = await this.read("课表页", "GET", "/courseTableForStd.action");
    return this._timetableFromPage(page);
  }

  async _timetableFromPage(page) {
    const ids = /addInput\s*\(\s*form\s*,\s*["']ids["']\s*,\s*["'](\d+)["']\s*\)/.exec(page)?.[1];
    if (!ids) error("COURSE_PAGE", "未识别教务课表页，未更新课表");
    const month = this.month();
    let term = pickSemester(page, month);
    if (!term) {
      const selectedId = extractSelectedSemesterId(page);
      if (selectedId) {
        let cached = [];
        try { cached = typeof this.cachedSemesters === "function" ? (this.cachedSemesters() || []) : []; }
        catch (_) { cached = []; }
        const candidates = [
          ...(this.lastTimetableTerm ? [this.lastTimetableTerm] : []),
          ...(Array.isArray(cached) ? cached : []),
        ];
        term = matchCachedSemester(selectedId, candidates, this.year(), month);
      }
    }
    if (!term) {
      const tagId = /\bsemesterBar\d+Semester\b/.exec(page)?.[0];
      if (!tagId) error("SEMESTER", "未识别学期查询标识，未更新课表");
      term = pickSemester(await this.read("学期查询", "POST", "/dataQuery.action", form({tagId, dataType: "semesterCalendar", empty: "true"})), month);
    }
    if (!term) error("SEMESTER", "未识别当前学期，未更新课表");
    this.lastTimetableTerm = term;
    const raw = await this.read("课表数据", "POST", "/courseTableForStd!courseTable.action",
      form({ignoreHead: "1", "setting.kind": "std", startWeek: "", "semester.id": term.id, ids}));
    const units = Number(/\bvar\s+unitCount\s*=\s*(\d+)\s*;/.exec(raw)?.[1]);
    if (!Number.isSafeInteger(units) || units < 1 || units > 48 || !/\bnew\s+TaskActivity\s*\(/.test(raw)) {
      error("COURSE_DATA", "未识别课表数据，保留本机缓存");
    }
    const data = parseTimetable(raw);
    if (!data.courses.length || data.courses.some((course) => course.day < 0 || course.day > 6)) error("COURSE_DATA", "无法确认空课表，保留本机缓存");
    return {...data, demo: false, semesterId: term.id, semesterLabel: term.label, updatedAt: new Date().toISOString(), stale: false};
  }

  async studentDetail(_retried = false) {
    if (this.active) error("BUSY", "请先完成或取消本轮同步");
    this.trace = [];
    this.authResult = null;
    if (!this.beginProfileRound?.()) {
      if (!_retried && this.hasAuthSession?.()) {
        try {
          if (await this.restoreEamsViaSso()) return await this.studentDetail(true);
        } catch (_) {}
      }
      return this.homeProfile || null;
    }
    this.active = true;
    this.count = 0;
    let retain = true;
    let needsSsoRetry = false;
    try {
      const html = await this.readRetainedPage("学籍信息", "/stdDetail.action", examExpired,
        () => error("PROFILE_PAGE", "未识别学籍页面"), "entry");
      const detail = parseStudentDetail(html);
      const merged = {...(this.homeProfile || {}), ...detail, role: "学生", updatedAt: new Date().toISOString()};
      this.homeProfile = merged;
      return merged;
    } catch (reason) {
      if (!_retried && reason?.code === "AUTH_REQUIRED" && this.hasAuthSession?.()) {
        this.clearEamsCookies?.();
        retain = true;
        needsSsoRetry = true;
      } else {
        retain = reason?.code !== "AUTH_REQUIRED";
      }
      if (!needsSsoRetry) return this.homeProfile || null;
    } finally {
      this.stop(retain);
    }
    try {
      if (await this.restoreEamsViaSso()) return await this.studentDetail(true);
    } catch (_) {}
    return this.homeProfile || null;
  }
}
if (typeof module !== "undefined") module.exports = {DirectSession, createExamApi, parseExamBatches, createGradeApi, parseGradeSemester, parseGradeTerms, parseProjectValue, extractSelectedSemesterId, matchCachedSemester};
else globalThis.KegeDirect = {DirectSession, createExamApi, parseExamBatches, createGradeApi, parseGradeSemester, parseGradeTerms, parseProjectValue};
}());
