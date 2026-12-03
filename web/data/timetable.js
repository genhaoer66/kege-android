(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module !== "undefined") module.exports = api;
  else root.KegeTimetableData = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // 只缓存已同步快照；学期 ID 来自快照字段，不从未知学校接口推断或拼造。
  var PREFIX = "snut.timetable.semester.";
  var LIST_KEY = "snut.timetable.semesters";
  var CUSTOM_KEY = "kege.customCourses.v1";
  var MAX_CUSTOM_WEEKS = 30;

  function storageOrNull(storage) {
    return storage && typeof storage.getItem === "function" && typeof storage.setItem === "function" ? storage : null;
  }
  function semesterKey(id) { return PREFIX + encodeURIComponent(String(id)); }
  function readJson(storage, key, fallback) {
    var store = storageOrNull(storage);
    if (!store) return fallback;
    try {
      var raw = store.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) { return fallback; }
  }
  function writeJson(storage, key, value) {
    var store = storageOrNull(storage);
    if (!store) return false;
    try { store.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
  }
  function semesterIdOf(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return null;
    var id = snapshot.semester_id != null ? snapshot.semester_id : snapshot.semesterId;
    return typeof id === "string" && id.trim() ? id.trim() : null;
  }
  function semesterLabelOf(snapshot, id) {
    var label = snapshot && (snapshot.semester_label != null ? snapshot.semester_label : snapshot.semesterLabel);
    return typeof label === "string" && label.trim() ? label.trim() : id;
  }
  function listSemesters(storage) {
    var list = readJson(storage, LIST_KEY, []);
    if (!Array.isArray(list)) return [];
    return list.filter(function (item, index, all) {
      return item && typeof item.id === "string" && item.id && typeof item.label === "string" &&
        all.findIndex(function (other) { return other && other.id === item.id; }) === index &&
        loadSnapshot(storage, item.id) !== null;
    });
  }
  function rememberSnapshot(storage, snapshot) {
    var id = semesterIdOf(snapshot);
    if (!id || !storageOrNull(storage) || snapshot.demo !== false) return null;
    writeJson(storage, semesterKey(id), snapshot);
    var list = listSemesters(storage).filter(function (item) { return item.id !== id; });
    list.push({id: id, label: semesterLabelOf(snapshot, id)});
    writeJson(storage, LIST_KEY, list);
    return id;
  }
  function loadSnapshot(storage, id) {
    if (typeof id !== "string" || !id) return null;
    var snapshot = readJson(storage, semesterKey(id), null);
    return snapshot && semesterIdOf(snapshot) === id ? snapshot : null;
  }
  function dateValue(value) {
    if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate());
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    var parts = value.split("-").map(Number);
    var date = new Date(parts[0], parts[1] - 1, parts[2]);
    return date.getFullYear() === parts[0] && date.getMonth() === parts[1] - 1 && date.getDate() === parts[2] ? date : null;
  }
  function dayNumber(value) {
    var date = dateValue(value);
    return date == null ? null : Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  }
  function weekOf(date, semesterStart) {
    var target = dayNumber(date), start = dayNumber(semesterStart);
    var startDate = dateValue(semesterStart);
    if (target == null || start == null || !startDate || startDate.getDay() !== 1) return null;
    if (target < start) return null;
    return Math.floor((target - start) / 7) + 1;
  }
  function datesForWeek(week, semesterStart, anchorDate, anchorWeek) {
    if (!Number.isInteger(week) || week < 1) return null;
    var monday;
    if (semesterStart) {
      var start = dateValue(semesterStart);
      if (!start || start.getDay() !== 1) return null;
      monday = start;
      monday.setDate(monday.getDate() + (week - 1) * 7);
    } else {
      var anchor = dateValue(anchorDate);
      if (!anchor || !Number.isInteger(anchorWeek) || anchorWeek < 1) return null;
      monday = anchor;
      monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + (week - anchorWeek) * 7);
    }
    var values = [];
    for (var index = 0; index < 7; index++) {
      var date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index);
      values.push((date.getMonth() + 1) + "/" + date.getDate());
    }
    return values;
  }
  function snapshotStatus(snapshot, today) {
    var updated = new Date(Number.isFinite(snapshot.updated_ts) && snapshot.updated_ts > 0
      ? snapshot.updated_ts * 1000 : (snapshot.updated_at || snapshot.updatedAt || NaN));
    var known = Number.isFinite(updated.getTime());
    var old = known && dayNumber(today) !== null && dayNumber(today) !== dayNumber(updated);
    var stamp = known ? updated.getFullYear() + "-" + twoDigits(updated.getMonth() + 1) + "-" +
      twoDigits(updated.getDate()) + " " + twoDigits(updated.getHours()) + ":" + twoDigits(updated.getMinutes()) : "未知";
    if (snapshot.stale) return {warning: true, label: "正在显示本机缓存 · 上次更新：" + stamp};
    if (!known) return {warning: true, label: "课表更新时间未知"};
    return {warning: old, label: "课表更新于 " + stamp + (old ? "（非今日）" : "")};
  }
  function twoDigits(value) {
    return ("0" + value).slice(-2);
  }
  function isValidStart(value) {
    var date = dateValue(value);
    return !!date && date.getDay() === 1;
  }
  function parseWeeksExpression(raw) {
    if (typeof raw !== "string") return null;
    var text = raw.trim();
    if (!text) return null;
    var normalized = text.replace(/[，、]/g, ",").replace(/[–—~]/g, "-").replace(/第/g, "").replace(/周/g, "");
    var parts = normalized.split(","), result = Object.create(null);
    for (var i = 0; i < parts.length; i++) {
      var token = parts[i].trim();
      if (!token) return null;
      var parity = 0;
      if (token.slice(-1) === "单") { parity = 1; token = token.slice(0, -1).trim(); }
      else if (token.slice(-1) === "双") { parity = 2; token = token.slice(0, -1).trim(); }
      var range = token.match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
      var single = !range && token.match(/^(\d{1,2})$/);
      if (!range && !single) return null;
      var from = Number(range ? range[1] : single[1]);
      var to = Number(range ? range[2] : single[1]);
      if (from < 1 || to > MAX_CUSTOM_WEEKS || from > to) return null;
      for (var w = from; w <= to; w++) {
        if (parity === 1 && w % 2 === 0) continue;
        if (parity === 2 && w % 2 !== 0) continue;
        result[w] = true;
      }
    }
    var weeks = Object.keys(result).map(Number).sort(function (a, b) { return a - b; });
    return weeks.length ? weeks : null;
  }
  function formatWeeksCompact(weeks) {
    if (!Array.isArray(weeks) || !weeks.length) return "";
    var sorted = weeks.slice().sort(function (a, b) { return a - b; });
    var out = [], start = sorted[0], prev = sorted[0];
    for (var i = 1; i <= sorted.length; i++) {
      if (sorted[i] === prev + 1) { prev = sorted[i]; continue; }
      out.push(start === prev ? String(start) : start + "-" + prev);
      start = prev = sorted[i];
    }
    return out.join(",");
  }
  function uniqueSortedInts(values, min, max) {
    if (!Array.isArray(values)) return [];
    var seen = Object.create(null);
    values.forEach(function (v) {
      if (Number.isInteger(v) && v >= min && v <= max) seen[v] = true;
    });
    return Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
  }
  function normalizeCustomCourse(input, unitCount) {
    if (!input || typeof input !== "object") return null;
    var limit = Number.isInteger(unitCount) && unitCount > 0 ? Math.min(unitCount, 10) : 10;
    var name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
    if (!name) return null;
    var day = input.day;
    if (!Number.isInteger(day) || day < 0 || day > 6) return null;
    var units = uniqueSortedInts(input.units, 0, limit - 1);
    var weeks = uniqueSortedInts(input.weeks, 1, MAX_CUSTOM_WEEKS);
    if (!units.length || !weeks.length) return null;
    var id = typeof input.id === "string" && input.id.trim() ? input.id.trim().slice(0, 64) :
      "c_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
    var room = typeof input.room === "string" ? input.room.trim().slice(0, 80) : "";
    var teachers = typeof input.teachers === "string" ? input.teachers.trim().slice(0, 80) : "";
    return {id: id, name: name, day: day, units: units, weeks: weeks, room: room, teachers: teachers, custom: true};
  }
  function customBucketKey(semesterId) {
    return typeof semesterId === "string" && semesterId.trim() ? semesterId.trim() : "__preview__";
  }
  function loadCustomCourses(storage, semesterId, unitCount) {
    var all = readJson(storage, CUSTOM_KEY, {});
    if (!all || typeof all !== "object" || Array.isArray(all)) return [];
    var list = all[customBucketKey(semesterId)];
    if (!Array.isArray(list)) return [];
    return list.map(function (item) { return normalizeCustomCourse(item, unitCount); }).filter(Boolean);
  }
  function upsertCustomCourse(storage, semesterId, input, unitCount) {
    if (!storageOrNull(storage)) return null;
    var course = normalizeCustomCourse(input, unitCount);
    if (!course) return null;
    var key = customBucketKey(semesterId);
    var all = readJson(storage, CUSTOM_KEY, {});
    if (!all || typeof all !== "object" || Array.isArray(all)) all = {};
    var current = loadCustomCourses(storage, key, unitCount).filter(function (item) { return item.id !== course.id; });
    current.push(course);
    all[key] = current;
    return writeJson(storage, CUSTOM_KEY, all) ? course : null;
  }
  function deleteCustomCourse(storage, semesterId, id) {
    if (!storageOrNull(storage) || typeof id !== "string" || !id) return false;
    var key = customBucketKey(semesterId);
    var all = readJson(storage, CUSTOM_KEY, {});
    if (!all || typeof all !== "object" || Array.isArray(all) || !Array.isArray(all[key])) return false;
    var next = all[key].filter(function (item) { return item && item.id !== id; });
    if (next.length === all[key].length) return false;
    all[key] = next;
    return writeJson(storage, CUSTOM_KEY, all);
  }
  function clearCustomCourses(storage) {
    var store = storageOrNull(storage);
    if (!store || typeof store.removeItem !== "function") return false;
    try { store.removeItem(CUSTOM_KEY); return true; } catch (_) { return false; }
  }
  function findCourseConflicts(courses, candidate, excludeId) {
    if (!Array.isArray(courses) || !candidate) return [];
    var names = [], seen = Object.create(null);
    courses.forEach(function (other) {
      if (!other || (excludeId && other.id === excludeId) || other.day !== candidate.day) return;
      var unitOverlap = (other.units || []).some(function (u) { return candidate.units.indexOf(u) !== -1; });
      if (!unitOverlap) return;
      var weekOverlap = (other.weeks || []).some(function (w) { return candidate.weeks.indexOf(w) !== -1; });
      if (weekOverlap && other.name && !seen[other.name]) {
        seen[other.name] = true;
        names.push(other.name);
      }
    });
    return names;
  }

  return {
    semesterKey: semesterKey,
    semesterIdOf: semesterIdOf,
    listSemesters: listSemesters,
    rememberSnapshot: rememberSnapshot,
    loadSnapshot: loadSnapshot,
    weekOf: weekOf,
    datesForWeek: datesForWeek,
    snapshotStatus: snapshotStatus,
    isValidStart: isValidStart,
    parseWeeksExpression: parseWeeksExpression,
    formatWeeksCompact: formatWeeksCompact,
    loadCustomCourses: loadCustomCourses,
    upsertCustomCourse: upsertCustomCourse,
    deleteCustomCourse: deleteCustomCourse,
    clearCustomCourses: clearCustomCourses,
    findCourseConflicts: findCourseConflicts
  };
}));
