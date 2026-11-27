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

  return {
    semesterKey: semesterKey,
    semesterIdOf: semesterIdOf,
    listSemesters: listSemesters,
    rememberSnapshot: rememberSnapshot,
    loadSnapshot: loadSnapshot,
    weekOf: weekOf,
    datesForWeek: datesForWeek,
    snapshotStatus: snapshotStatus,
    isValidStart: isValidStart
  };
}));
