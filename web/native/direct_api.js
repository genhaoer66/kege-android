(function (root) {
  "use strict";
  const SETTINGS = "snut.settings";
  const idPattern = /^[0-9]{1,10}$/;
  const reply = (status, body) => ({status, body});
  const noSnapshot = () => reply(401, {code: "AUTH_REQUIRED", error: "本机没有可用课表，请登录并同步。"});
  const bad = (error) => reply(400, {code: "BAD_REQUEST", error});
  const DAY_MS = 86400000;
  const isoDay = (date) => date.toISOString().slice(0, 10);
  function utcDay(iso) {
    if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const day = new Date(iso + "T00:00:00Z");
    return Number.isFinite(day.getTime()) && isoDay(day) === iso ? day : null;
  }
  function shiftIsoDate(iso, days) {
    const day = utcDay(iso);
    return day && Number.isInteger(days) ? isoDay(new Date(day.getTime() + days * DAY_MS)) : null;
  }
  function todayInBeijing(now) {
    return isoDay(new Date(now.getTime() + 8 * 3600000));
  }
  function weekFromStart(today, start) {
    const day = utcDay(today), monday = utcDay(start);
    if (!day || !monday || monday.getUTCDay() !== 1 || day < monday) return null;
    return Math.floor((day - monday) / (7 * DAY_MS)) + 1;
  }
  function estimateSemesterStart(label) {
    if (typeof label !== "string") return null;
    const match = /^(\d{4})\s*-\s*(\d{4})\s*(?:[·・]\s*)?(?:学年\s*)?第\s*([12一二])\s*学期$/.exec(label.trim());
    if (!match || Number(match[2]) !== Number(match[1]) + 1) return null;
    const first = /[1一]/.test(match[3]);
    const anchor = first ? "09-01" : "03-01";
    const date = (first ? match[1] : match[2]) + "-" + anchor;
    const sinceMonday = (utcDay(date).getUTCDay() + 6) % 7;
    return {start: shiftIsoDate(date, sinceMonday <= 3 ? -sinceMonday : 7 - sinceMonday), anchor};
  }
  function resolveSemesterStart(userStart, schoolStart, label) {
    if (utcDay(userStart)?.getUTCDay() === 1) return {start: userStart, source: "user", anchor: null};
    if (utcDay(schoolStart)?.getUTCDay() === 1) return {start: schoolStart, source: "school", anchor: null};
    const estimate = estimateSemesterStart(label);
    return estimate ? {...estimate, source: "estimate"} : {start: null, source: null, anchor: null};
  }
  const calendar = {todayInBeijing, shiftIsoDate, weekFromStart};
  function create(storage, local, _timetable, logout, now = () => new Date()) {
    const read = () => {
      const settings = Object.assign({campus: "south", semesterStarts: {}, selectedSemesterId: null},
        JSON.parse(local.getItem(SETTINGS) || "{}"));
      if (settings.campus !== "north") settings.campus = "south";
      return settings;
    };
    function terms() {
      return JSON.parse(storage.listSemesters()).filter(({id}) => idPattern.test(id)).reverse();
    }
    function snapshot(id) {
      let value;
      try { value = JSON.parse(storage.loadSnapshot(id) || "null"); }
      catch (_) { return null; }
      return value && value.semesterId === id && Array.isArray(value.courses) && value.courses.length &&
        Number.isFinite(Date.parse(value.updatedAt)) ? value : null;
    }
    function handle(path, body, method = "GET") {
      try {
        const [route, query = ""] = path.split("?");
        method = method.toUpperCase();
        if (route === "/api/logout" && method === "POST") return logout();
        if (route === "/api/settings" && method === "GET") return reply(200, read());
        if (route === "/api/settings" && method === "POST") {
          if (!body || !Object.keys(body).length) return bad("没有可保存的设置");
          const next = read();
          for (const [key, value] of Object.entries(body)) {
            if (key === "campus" && !["south", "north"].includes(value)) return bad("校区设置无效");
            if (key === "semesterStarts" && (!value || typeof value !== "object" || Array.isArray(value) ||
                Object.entries(value).some(([id, day]) => !idPattern.test(id) || (day !== null && utcDay(day)?.getUTCDay() !== 1)))) {
              return bad("学期起始日设置无效");
            }
            if (key === "selectedSemesterId" && value !== null && !terms().some(({id}) => id === value)) {
              return bad("只能切换到本机已有课表的学期");
            }
            if (!["campus", "semesterStarts", "selectedSemesterId"].includes(key)) return bad("未知设置项");
            next[key] = value;
          }
          local.setItem(SETTINGS, JSON.stringify(next));
          return reply(200, next);
        }
        if (method === "GET" && ["/api/timetable", "/api/semesters"].includes(route)) {
          const settings = read();
          const semesters = terms();
          const requested = new URLSearchParams(query).get("semesterId");
          if (requested !== null && !idPattern.test(requested)) return noSnapshot();
          // 优先保留用户选中的学期；无偏好时取写入时间最近的有效快照。
          const candidates = (requested === null || route === "/api/semesters" ? semesters.map(({id}) => id) : [requested])
            .map(snapshot).filter(Boolean).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
          const currentId = (candidates.find(({semesterId}) => semesterId === settings.selectedSemesterId) || candidates[0])?.semesterId || null;
          if (route === "/api/semesters") return reply(200, {semesters, currentId});
          const value = candidates.find(({semesterId}) => semesterId === currentId);
          if (value) {
            // 当前直连快照未解析校方起始日；只在这里预留校方日期入口。
            const {start, source, anchor} = resolveSemesterStart(settings.semesterStarts?.[value.semesterId], null, value.semesterLabel);
            const today = todayInBeijing(now());
            return reply(200, {...value, demo: false, semester_start: start,
              semester_start_source: source, semester_start_anchor: anchor,
              current_week: weekFromStart(today, start), server_today: today,
              updated_at: value.updatedAt, updated_ts: Math.floor(Date.parse(value.updatedAt) / 1000),
              unit_count: value.unit_count || 10});
          }
          return noSnapshot();
        }
        return reply(501, {code: "not_implemented", error: "直连版未提供此接口"});
      } catch (_) {
        return reply(500, {code: "LOCAL_IO", error: "无法读取或更新本机数据"});
      }
    }
    return {handle};
  }
  if (typeof module === "object" && module.exports) module.exports = {create, estimateSemesterStart, resolveSemesterStart, ...calendar};
  else {
    root.KegeDirectEnabled = true;
    root.KegeDirectCalendar = calendar;
    root.KegeApi = create(root.NativeStorage, root.localStorage, root.KegeTimetableData,
      () => root.KegeDirectLogout());
  }
})(globalThis);
