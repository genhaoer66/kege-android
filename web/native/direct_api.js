(function (root) {
  "use strict";
  const SETTINGS = "snut.settings";
  const idPattern = /^[0-9]{1,10}$/;
  const reply = (status, body) => ({status, body});
  const noSnapshot = () => reply(401, {code: "AUTH_REQUIRED", error: "本机没有可用课表，请登录并同步。"});
  const bad = (error) => reply(400, {code: "BAD_REQUEST", error});
  function create(storage, local, timetable, logout, now = () => new Date()) {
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
                Object.entries(value).some(([id, day]) => !idPattern.test(id) || (day !== null && !timetable.isValidStart(day))))) {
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
            const id = value.semesterId;
            const start = settings.semesterStarts?.[id] || null;
            // 教务课表按北京时间计算；缓存更新时间与当前日期是两个不同的量。
            const today = new Date(now().getTime() + 8 * 3600000).toISOString().slice(0, 10);
            return reply(200, {...value, demo: false, semester_start: start,
              current_week: timetable.weekOf(today, start), server_today: today,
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
  if (typeof module === "object" && module.exports) module.exports = {create};
  else {
    root.KegeDirectEnabled = true;
    root.KegeApi = create(root.NativeStorage, root.localStorage, root.KegeTimetableData,
      () => root.KegeDirectLogout());
  }
})(globalThis);
