(function () {
"use strict";

// 同一份 JSON 接口供浏览器测试与 Android 原生层使用。未实现的学校查询
// 明确返回 not_implemented，不能伪装成空结果。
const {SessionError} = typeof require === "function" ? require("./session.js") : globalThis.KegeSession;
const timetableData = typeof require === "function" ? require("../data/timetable.js") : globalThis.KegeTimetableData;

const GET = "GET";
const POST = "POST";

function decodeVpsBody(body) {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
    return new TextDecoder("utf-8", {fatal: true}).decode(body);
  }
  throw new TypeError("Invalid VPS response body");
}

function response(status, body) { return {status, body}; }
function failure(status, code, error, extra) {
  return response(status, Object.assign({code, error}, extra || {}));
}

function mapError(error) {
  if (!(error instanceof SessionError)) return failure(500, "LOCAL_IO", "本机请求处理失败");
  const status = {
    BAD_REQUEST: 400, RATE_LIMITED: 429, AUTH_REQUIRED: 401, AUTH_REJECTED: 401,
    ACCESS_DENIED: 403, CAPTCHA_EXPIRED: 409, CAPTCHA_REJECTED: 409, CAPTCHA_LIMIT: 409, EXAM_CONTEXT_CHANGED: 409,
    INVALID_UPSTREAM_DATA: 502, UPSTREAM_FAILED: 502, OFFLINE: 503, UPSTREAM_TIMEOUT: 504
  }[error.code] || 500;
  return failure(status, error.code, error.message);
}

const EXAM_FIELDS = ["name", "kind", "date", "start", "end", "room", "status"];
function normalizeExamSnapshot(data) {
  if (!data || !Number.isSafeInteger(data.updated_ts) || data.updated_ts <= 0 ||
      typeof data.updated_at !== "string" || Math.floor(Date.parse(data.updated_at) / 1000) !== data.updated_ts ||
      !Array.isArray(data.batches) || !data.batches.length) return null;
  const batches = [];
  const text = value => typeof value === "string" && !!value.trim();
  const hour = value => typeof value === "string" && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
  for (const batch of data.batches) {
    if (!batch || !text(batch.label) || !Array.isArray(batch.rows)) return null;
    const rows = [];
    for (const row of batch.rows) {
      if (!row || !text(row.name) || !text(row.kind) || !(row.room === null || text(row.room))) return null;
      if (row.status === "pending") {
        if ([row.date, row.start, row.end, row.room].some(value => value !== null)) return null;
      } else if (!["scheduled", "finished"].includes(row.status) ||
          typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
          !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0, 10) !== row.date ||
          !hour(row.start) || !hour(row.end) || row.start >= row.end) return null;
      rows.push(Object.fromEntries(EXAM_FIELDS.map(key => [key, row[key]])));
    }
    batches.push({label: batch.label, rows});
  }
  return {updated_at: data.updated_at, updated_ts: data.updated_ts, batches, stale: false};
}

class NativeApi {
  constructor(options) {
    const settings = options || {};
    if (!settings.session && !settings.vpsRequest) throw new TypeError("session is required");
    this.session = settings.session;
    this.vpsRequest = settings.vpsRequest || null;
    this.store = settings.store || {};
    this.clearTransport = settings.clearTransport || null;
    // 仅测试显式注入；常规运行时不提供考试同步实现。
    this.examQuery = settings.examQuery || null;
    this.examRevision = 0;
    this.now = settings.now || function () { return new Date(); };
    this.semesterId = this.vpsRequest ? "vps" : settings.semesterId;
    this.semesterStart = settings.semesterStart || null;
    this.currentWeek = Number.isInteger(settings.currentWeek) ? settings.currentWeek : null;
    this.pendingCredentials = null;
    this.authenticated = false;
    this.autoRestore = settings.autoRestore !== false;
    this.restoreAttempted = false;
    this.restorePromise = null;
  }

  async handle(path, body, method) {
    const requestMethod = (method || (body == null ? GET : POST)).toUpperCase();
    const requestBody = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const parsedPath = new URL(path, "http://kege.local");
    const route = parsedPath.pathname;
    const requestedSemester = parsedPath.searchParams.get("semesterId");
    const cachedOnly = parsedPath.searchParams.get("cached") === "1";
    try {
      if (route === "/api/health" && requestMethod === GET) {
        return response(200, {ok: true, mode: "local"});
      }
      if (route === "/api/login" && requestMethod === POST) return await this.login(requestBody);
      if (route === "/api/logout" && requestMethod === POST) return await this.logout();
      if (route === "/api/semesters" && requestMethod === GET) return response(200, await this.semesters());
      if (route === "/api/timetable" && requestMethod === GET) return await this.timetable(requestedSemester, cachedOnly);
      if (route === "/api/settings" && requestMethod === GET) return response(200, await this.getSettings());
      if (route === "/api/settings" && requestMethod === POST) return response(200, await this.setSettings(requestBody));
      if (route === "/api/exams" || route === "/api/exams/options") {
        if (this.vpsRequest && route === "/api/exams" && requestMethod === GET) {
          if (parsedPath.search) return failure(400, "BAD_REQUEST", "VPS 仅提供当前学期考试快照");
          return await this.vpsExams();
        }
        if (this.examQuery && requestMethod === GET) return await this.exams(route, parsedPath.searchParams);
        return failure(501, "not_implemented", "此接口当前未实现");
      }
      const known = /^\/api\/(semesters|grades|profile|plan|elect|evaluate|free_listen|exemption|todo)$/.test(route);
      if (known) return failure(501, "not_implemented", "此接口当前未实现");
      return failure(404, "NOT_FOUND", "接口不存在");
    } catch (error) {
      return mapError(error);
    }
  }

  async vpsExams() {
    const revision = ++this.examRevision;
    const cancelled = () => failure(409, "EXAM_CONTEXT_CHANGED", "考试查询已取消");
    let upstream;
    try { upstream = await this.vpsRequest({method: GET, url: "/api/exams"}); }
    catch (_) { upstream = null; }
    if (revision !== this.examRevision) return cancelled();
    if (upstream && upstream.status === 401) {
      return failure(401, "AUTH_REQUIRED", "VPS 登录已失效，请在设置中重新输入访问口令。");
    }
    if (!upstream || upstream.status === 503 || upstream.status === 599) {
      try {
        const saved = normalizeExamSnapshot(await this.store.loadExams());
        if (revision !== this.examRevision) return cancelled();
        if (saved) return response(200, {...saved, stale: true});
      } catch (_) { /* A missing or invalid cache is not an empty result. */ }
      return revision === this.examRevision ? failure(503, "NO_DATA", "考试快照暂不可用，本机暂无缓存。") : cancelled();
    }
    let snapshot = null;
    if (upstream.status === 200) {
      try { snapshot = normalizeExamSnapshot(JSON.parse(decodeVpsBody(upstream.body))); } catch (_) { /* invalid snapshot */ }
    }
    if (!snapshot) return failure(502, "INVALID_UPSTREAM_DATA", "无法识别 VPS 考试快照，未覆盖本机缓存。");
    try { await this.store.saveExams(snapshot); } catch (_) { /* Fresh validated data is still usable. */ }
    return revision === this.examRevision ? response(200, snapshot) : cancelled();
  }

  async exams(route, params) {
    if (!this.authenticated) return failure(401, "AUTH_REQUIRED", "请先登录后查询考试安排");
    try {
      const keys = Array.from(params.keys());
      if (route === "/api/exams/options" && !keys.length) return response(200, await this.examQuery.options());
      if (route === "/api/exams" && keys.length === 2 && keys.includes("semesterId") && keys.includes("examBatch") &&
          params.get("semesterId") && params.get("examBatch")) {
        return response(200, await this.examQuery.query(params.get("semesterId"), params.get("examBatch")));
      }
      return failure(400, "BAD_REQUEST", "考试查询参数不正确");
    } catch (error) {
      if (error instanceof SessionError && error.code === "AUTH_REQUIRED") {
        this.authenticated = false;
        this.examQuery.clear();
      } else if (error instanceof SessionError && error.code === "RATE_LIMITED") {
        this.examQuery.clear();
      }
      throw error;
    }
  }

  async login(body) {
    if (this.vpsRequest) {
      if (typeof body.password !== "string" || body.password.length > 1024) {
        return failure(400, "BAD_REQUEST", "请输入有效的 VPS 访问口令");
      }
      const result = await this.vpsRequest({method: POST, url: "/api/login", body: JSON.stringify({password: body.password})});
      if (result.status === 200) return response(200, {authenticated: true});
      if (result.status === 401) return failure(401, "AUTH_REJECTED", "VPS 访问口令不正确");
      if (result.status === 429) return failure(429, "RATE_LIMITED", "尝试次数过多，请稍后重试");
      return failure(503, "OFFLINE", "无法连接 VPS 或保存令牌，请稍后重试");
    }
    if (this.examQuery) {
      this.authenticated = false;
      this.examQuery.clear();
    }
    let result;
    let credentials = null;
    if (typeof body.challengeId === "string" && typeof body.captcha === "string") {
      credentials = this.pendingCredentials;
      if (!credentials) return failure(409, "CAPTCHA_EXPIRED", "验证码挑战已失效");
      try {
        result = await this.session.submitCaptcha(body.challengeId, body.captcha);
      } catch (error) {
        if (!error || !["CAPTCHA_REJECTED", "RATE_LIMITED"].includes(error.code)) this.pendingCredentials = null;
        throw error;
      }
    } else {
      if (typeof body.username !== "string" || !body.username.trim() ||
          typeof body.password !== "string" || !body.password) {
        return failure(400, "BAD_REQUEST", "请填写账号和密码");
      }
      credentials = {username: body.username.trim(), password: body.password};
      this.pendingCredentials = credentials;
      try {
        result = await this.session.login(credentials.username, credentials.password);
      } catch (error) {
        this.pendingCredentials = null;
        throw error;
      }
    }
    if (result.authenticated) {
      if (credentials && typeof this.store.saveCredentials === "function") {
        await this.store.saveCredentials(credentials.username, credentials.password);
      }
      this.pendingCredentials = null;
      this.authenticated = true;
    } else if (!result.needCaptcha) {
      this.pendingCredentials = null;
    }
    return response(200, result);
  }

  async restoreSession() {
    if (this.authenticated) return {authenticated: true};
    if (!this.autoRestore || typeof this.session.restoreSession !== "function") {
      return {authenticated: false};
    }
    if (this.restorePromise) return this.restorePromise;
    if (this.restoreAttempted) return {authenticated: false};
    this.restoreAttempted = true;
    const attempt = (async () => {
      let loadedCredentials = null;
      const credentials = async () => {
        if (typeof this.store.loadCredentials !== "function") return null;
        let saved;
        try { saved = await this.store.loadCredentials(); }
        catch (_) { throw new SessionError("LOCAL_IO", "本机凭据读取失败"); }
        if (!saved || typeof saved.username !== "string" || typeof saved.password !== "string" ||
            !saved.username || !saved.password) return null;
        loadedCredentials = {username: saved.username, password: saved.password};
        return loadedCredentials;
      };
      try {
        const result = await this.session.restoreSession(credentials);
        if (result && result.authenticated) {
          this.authenticated = true;
          return result;
        }
        if (result && result.needCaptcha) this.pendingCredentials = loadedCredentials;
        return result || {authenticated: false};
      } catch (error) {
        if (error && error.code === "AUTH_REJECTED") return {authenticated: false, authRejected: true};
        if (error && ["OFFLINE", "UPSTREAM_FAILED", "UPSTREAM_TIMEOUT"].includes(error.code)) {
          this.restoreAttempted = false;
        }
        throw error;
      }
    })();
    this.restorePromise = attempt;
    try { return await attempt; }
    finally { this.restorePromise = null; }
  }

  authRequired(challenge) {
    const details = challenge && challenge.needCaptcha ? {
      needCaptcha: true, challengeId: challenge.challengeId, imageDataUrl: challenge.imageDataUrl
    } : null;
    return failure(401, "AUTH_REQUIRED", details ? "请输入图形验证码以继续登录" : "请先登录", details);
  }

  async semesterStartFor(semesterId) {
    const settings = await this.getSettings();
    return settings.semesterStarts[semesterId] || (semesterId === this.semesterId ? this.semesterStart : null);
  }

  async _fetchAndSaveTimetable(semesterId) {
    const data = await this.session.timetable(semesterId);
    const updated = this.now();
    const snapshot = {
      demo: false, semesterId: semesterId, semester_start: await this.semesterStartFor(semesterId),
      current_week: timetableData.weekOf(updated.toISOString().slice(0, 10), await this.semesterStartFor(semesterId)),
      server_today: updated.toISOString().slice(0, 10),
      updatedAt: updated.toISOString(), updated_at: updated.toISOString(),
      updated_ts: Math.floor(updated.getTime() / 1000), stale: false,
      unit_count: data.unit_count, courses: data.courses
    };
    if (typeof this.store.saveSnapshot === "function") {
      await this.store.saveSnapshot(snapshot, snapshot.updatedAt, semesterId);
    }
    return response(200, snapshot);
  }

  async _fetchVpsSnapshot() {
    let issue = failure(502, "INVALID_UPSTREAM_DATA", "VPS 课表响应无效，本机暂无缓存");
    try {
      const upstream = await this.vpsRequest({method: GET, url: "/api/timetable"});
      if (upstream.status === 200) {
        const data = JSON.parse(decodeVpsBody(upstream.body));
        const isoDay = function (value) {
          if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const date = new Date(value);
          return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
        };
        const positive = function (n) { return Number.isSafeInteger(n) && n > 0; };
        if (!data || !positive(data.updated_ts) || !positive(data.unit_count) ||
            !isoDay(data.server_today) || !(data.semester_start === null || isoDay(data.semester_start)) ||
            !(data.current_week === null || Number.isSafeInteger(data.current_week)) || !Array.isArray(data.courses)) {
          throw new Error("Invalid VPS snapshot");
        }
        const courses = data.courses.map(function (course) {
          if (!course || typeof course.name !== "string" || !course.name.trim() ||
              typeof course.teachers !== "string" || typeof course.room !== "string" ||
              !Number.isInteger(course.day) || course.day < 0 || course.day > 6 ||
              !Array.isArray(course.units) || !course.units.length ||
              !course.units.every(function (unit) { return Number.isInteger(unit) && unit >= 0 && unit < data.unit_count; }) ||
              !Array.isArray(course.weeks) || !course.weeks.every(positive)) throw new Error("Invalid VPS course");
          const {name, teachers, room, day, units, weeks} = course;
          return {name, teachers, room, day, units, weeks};
        });
        const stamp = new Date(data.updated_ts * 1000).toISOString();
        const snapshot = {demo: false, semesterId: "vps", semesterLabel: "VPS 课表",
          semester_start: data.semester_start, server_today: data.server_today,
          current_week: data.current_week, unit_count: data.unit_count, courses,
          updatedAt: stamp, updated_at: stamp, updated_ts: data.updated_ts, stale: false};
        await this.store.saveSnapshot(snapshot, stamp, "vps");
        return response(200, snapshot);
      }
      if (upstream.status === 401) issue = failure(401, "AUTH_REQUIRED", "请输入 VPS 访问口令");
      else if (upstream.status === 503 || upstream.status === 599) issue = failure(503, "OFFLINE", "VPS 暂不可用，本机暂无缓存");
    } catch (_) { /* Never overwrite a known snapshot with a failed response. */ }
    return await this.cachedSnapshot("vps") || issue;
  }

  async timetable(requestedSemester, cachedOnly) {
    const semesterId = requestedSemester || this.semesterId;
    if (cachedOnly || (requestedSemester && requestedSemester !== this.semesterId)) {
      const cached = await this.cachedSnapshot(semesterId);
      return cached || failure(404, "NO_SNAPSHOT", "本机没有该学期的已同步课表");
    }
    if (this.vpsRequest) return this._fetchVpsSnapshot();
    if (!this.authenticated && (semesterId == null || semesterId === "")) {
      return failure(501, "not_implemented", "当前学期记录尚未就绪");
    }
    let restored;
    try {
      restored = this.authenticated ? {authenticated: true} : await this.restoreSession();
    } catch (error) {
      const cached = await this.cachedSnapshot(semesterId);
      if (cached) return cached;
      throw error;
    }
    if (restored && restored.needCaptcha) return this.authRequired(restored);
    if (!restored || !restored.authenticated) {
      const cached = await this.cachedSnapshot(semesterId);
      return cached || this.authRequired(null);
    }
    if (semesterId == null || semesterId === "") {
      return failure(501, "not_implemented", "当前学期记录尚未就绪");
    }
    try {
      return await this._fetchAndSaveTimetable(semesterId);
    } catch (error) {
      if (error && error.code === "AUTH_REQUIRED" && this.autoRestore &&
          typeof this.session.restoreSession === "function") {
        this.authenticated = false;
        this.restoreAttempted = false;
        try {
          const retry = await this.restoreSession();
          if (retry && retry.needCaptcha) return this.authRequired(retry);
          if (retry && retry.authenticated) return await this._fetchAndSaveTimetable(semesterId);
          const cached = await this.cachedSnapshot(semesterId);
          return cached || this.authRequired(null);
        } catch (restoreError) {
          const cached = await this.cachedSnapshot(semesterId);
          if (cached) return cached;
          throw restoreError;
        }
      }
      const cached = await this.cachedSnapshot(semesterId);
      if (cached) return cached;
      throw error;
    }
  }

  async semesters() {
    let semesters = [];
    if (typeof this.store.listSemesters === "function") semesters = await this.store.listSemesters();
    if (!Array.isArray(semesters)) semesters = [];
    semesters = semesters.filter(function (item) {
      return item && typeof item.id === "string" && item.id && typeof item.label === "string";
    });
    const settings = await this.getSettings();
    const candidate = settings.selectedSemesterId || this.semesterId;
    const currentId = semesters.some(function (item) { return item.id === candidate; }) ? candidate : null;
    return {semesters, currentId};
  }

  async cachedSnapshot(semesterId) {
    if (!semesterId || typeof this.store.loadSnapshot !== "function") return null;
    try {
      const snapshot = await this.store.loadSnapshot(semesterId);
      if (!snapshot || snapshot.semesterId !== semesterId) return null;
      return response(200, Object.assign({}, snapshot, {stale: true}));
    } catch (_) {
      return null;
    }
  }

  async logout() {
    this.examRevision++;
    if (this.vpsRequest) {
      await this.store.clear();
      return response(200, {ok: true});
    }
    if (this.examQuery) {
      this.authenticated = false;
      this.examQuery.clear();
    }
    try {
      if (typeof this.clearTransport !== "function" || typeof this.store.clear !== "function") {
        return failure(500, "LOCAL_IO", "本机凭据或会话清理未配置");
      }
      await this.clearTransport();
      await this.store.clear();
    } catch (error) {
      this.authenticated = false;
      this.pendingCredentials = null;
      this.restoreAttempted = true;
      if (typeof this.session.clearCredentials === "function") this.session.clearCredentials();
      throw new SessionError("LOCAL_IO", "本机会话清理失败");
    }
    this.authenticated = false;
    this.pendingCredentials = null;
    this.restoreAttempted = true;
    if (typeof this.session.clearCredentials === "function") this.session.clearCredentials();
    return response(200, {ok: true});
  }

  async getSettings() {
    let value = null;
    if (typeof this.store.getSettings === "function") value = await this.store.getSettings();
    const settings = Object.assign({backgroundRefresh: false, refreshIntervalHours: 6, campus: "south", semesterStarts: {}, selectedSemesterId: null},
      value && typeof value === "object" && !Array.isArray(value) ? value : {});
    if (settings.campus !== "south" && settings.campus !== "north") settings.campus = "south";
    if (!settings.semesterStarts || typeof settings.semesterStarts !== "object" || Array.isArray(settings.semesterStarts)) settings.semesterStarts = {};
    if (typeof settings.selectedSemesterId !== "string") settings.selectedSemesterId = null;
    return settings;
  }

  async setSettings(body) {
    const current = await this.getSettings();
    const next = Object.assign({}, current);
    if (Object.prototype.hasOwnProperty.call(body, "backgroundRefresh")) {
      if (typeof body.backgroundRefresh !== "boolean") throw new SessionError("BAD_REQUEST", "后台查询设置无效");
      next.backgroundRefresh = body.backgroundRefresh;
    }
    if (Object.prototype.hasOwnProperty.call(body, "refreshIntervalHours")) {
      if (!Number.isInteger(body.refreshIntervalHours) || body.refreshIntervalHours < 6) {
        throw new SessionError("BAD_REQUEST", "刷新间隔不得短于 6 小时");
      }
      next.refreshIntervalHours = body.refreshIntervalHours;
    }
    if (Object.prototype.hasOwnProperty.call(body, "campus")) {
      if (body.campus !== "south" && body.campus !== "north") {
        throw new SessionError("BAD_REQUEST", "校区设置无效");
      }
      next.campus = body.campus;
    }
    if (Object.prototype.hasOwnProperty.call(body, "selectedSemesterId")) {
      const selected = body.selectedSemesterId;
      let list = [];
      if (typeof this.store.listSemesters === "function") list = await this.store.listSemesters();
      if (selected !== null && (typeof selected !== "string" || !Array.isArray(list) || !list.some(function (item) { return item.id === selected; }))) {
        throw new SessionError("BAD_REQUEST", "只能切换到本机已有课表的学期");
      }
      next.selectedSemesterId = selected;
    }
    if (Object.prototype.hasOwnProperty.call(body, "semesterStarts")) {
      const entries = body.semesterStarts;
      let knownSemesters = [];
      if (typeof this.store.listSemesters === "function") knownSemesters = await this.store.listSemesters();
      if (!entries || typeof entries !== "object" || Array.isArray(entries) ||
          Object.keys(entries).some(function (id) { return !id || !Array.isArray(knownSemesters) ||
            !knownSemesters.some(function (term) { return term.id === id; }) ||
            (entries[id] !== null && (typeof entries[id] !== "string" || !timetableData.isValidStart(entries[id]))); })) {
        throw new SessionError("BAD_REQUEST", "学期起始日只能设置在本机已有的学期记录上，且必须是周一");
      }
      next.semesterStarts = Object.assign({}, entries);
    }
    if (!Object.keys(body).some(function (key) {
      return key === "backgroundRefresh" || key === "refreshIntervalHours" || key === "campus" || key === "semesterStarts" || key === "selectedSemesterId";
    })) {
      throw new SessionError("BAD_REQUEST", "至少需要一个设置项");
    }
    if (typeof this.store.setSettings !== "function") throw new SessionError("LOCAL_IO", "本机设置存储不可用");
    await this.store.setSettings(next);
    return next;
  }
}
const api = {NativeApi, mapError, normalizeExamSnapshot};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeApiFactory = api;
}());

