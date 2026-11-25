(function (root, factory) {
  "use strict";
  var periods = typeof module !== "undefined" && module.exports ? require("./periods.js") : root.KegePeriods;
  var api = factory(periods);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KegeCalendarExport = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function (periodsApi) {
  "use strict";

  // 为什么：导出只能基于本地课程快照和已确认的校区作息，避免假设周次或拆分大节时刻。
  var TIMEZONE = "Asia/Shanghai";
  var MAX_WEEKS = 99;
  var MAX_EVENTS = 10000;

  function fail(message) {
    var error = new Error(message);
    error.code = "BAD_CALENDAR_DATA";
    return error;
  }
  function parseDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    var parts = value.split("-").map(Number);
    var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (date.getUTCFullYear() !== parts[0] || date.getUTCMonth() !== parts[1] - 1 ||
        date.getUTCDate() !== parts[2]) return null;
    return date;
  }
  function toIsoDate(date) {
    return date.getUTCFullYear() + "-" + pad(date.getUTCMonth() + 1) + "-" + pad(date.getUTCDate());
  }
  function pad(value) { return ("0" + value).slice(-2); }
  function addDays(date, amount) {
    var value = new Date(date.getTime());
    value.setUTCDate(value.getUTCDate() + amount);
    return toIsoDate(value);
  }
  function localDateTime(date, time) {
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw fail("作息时刻无效");
    return date.replace(/-/g, "") + "T" + time.replace(":", "") + "00";
  }
  function escapeText(value) {
    return String(value == null ? "" : value).replace(/\r/g, "").replace(/\\/g, "\\\\")
      .replace(/\n/g, "\\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/,/g, "\\,").replace(/;/g, "\\;");
  }
  function utf8Length(value) {
    var length = 0;
    for (var index = 0; index < value.length; index += 1) {
      var code = value.charCodeAt(index);
      if (code < 0x80) length += 1;
      else if (code < 0x800) length += 2;
      else if (code >= 0xD800 && code <= 0xDBFF && index + 1 < value.length &&
          value.charCodeAt(index + 1) >= 0xDC00 && value.charCodeAt(index + 1) <= 0xDFFF) {
        length += 4;
        index += 1;
      } else length += 3;
    }
    return length;
  }
  function foldLine(line) {
    var result = [], current = "", bytes = 0;
    for (var char of line) {
      var size = utf8Length(char);
      if (current && bytes + size > 75) {
        result.push(current);
        current = " " + char;
        bytes = 1 + size;
      } else {
        current += char;
        bytes += size;
      }
    }
    result.push(current);
    return result.join("\r\n");
  }
  function stamp(date) {
    var value = date instanceof Date ? date : new Date(date);
    if (!Number.isFinite(value.getTime())) throw fail("导出时间无效");
    return value.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }
  function hashPair(value) {
    var first = 2166136261, second = 2246822519;
    for (var index = 0; index < value.length; index += 1) {
      var code = value.charCodeAt(index);
      first = Math.imul(first ^ code, 16777619) >>> 0;
      second = Math.imul(second ^ code, 3266489917) >>> 0;
    }
    return first.toString(36) + second.toString(36);
  }
  function component(name, fields) {
    return ["BEGIN:" + name].concat(fields, ["END:" + name]);
  }
  async function generateIcs(snapshot, options) {
    var config = options || {};
    if (!snapshot || !Array.isArray(snapshot.courses) || !periodsApi ||
        typeof periodsApi.createLookup !== "function") throw fail("课表或作息数据无效");
    var semesterStart = config.semesterStart || snapshot.semester_start;
    var startDate = parseDate(semesterStart);
    if (!startDate || startDate.getUTCDay() !== 1) throw fail("请先设置有效的学期起始周一");
    var campus = config.campus;
    if (campus !== "south" && campus !== "north") throw fail("请先设置有效校区");
    var periodsData = config.periodsData || await periodsApi.loadPeriods();
    var lookup = periodsApi.createLookup(periodsData);
    var semesterId = String(config.semesterId || snapshot.semesterId || snapshot.semester_id || "local");
    var timestamp = stamp(config.now || new Date());
    var lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Kege//Timetable//ZH", "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH", "X-WR-CALNAME:" + escapeText("课格课表"), "X-WR-TIMEZONE:" + TIMEZONE,
      "BEGIN:VTIMEZONE", "TZID:" + TIMEZONE, "X-LIC-LOCATION:" + TIMEZONE,
      "BEGIN:STANDARD", "TZOFFSETFROM:+0800", "TZOFFSETTO:+0800", "TZNAME:CST",
      "DTSTART:19700101T000000", "END:STANDARD", "END:VTIMEZONE"
    ];
    var emitted = new Set();
    snapshot.courses.forEach(function (course) {
      if (!course || !Array.isArray(course.units) || !Array.isArray(course.weeks) ||
          !Number.isInteger(course.day) || course.day < 0 || course.day > 6) return;
      var weeks = Array.from(new Set(course.weeks.filter(function (week) {
        return Number.isInteger(week) && week >= 1 && week <= MAX_WEEKS;
      }))).sort(function (left, right) { return left - right; });
      var groups = new Map();
      course.units.forEach(function (unit) {
        if (!Number.isInteger(unit) || unit < 0 || unit >= 10) return;
        var period = lookup.getPeriod(campus, unit);
        if (!period || !period.start || !period.end || !Number.isInteger(period.bigPeriod)) {
          throw fail("课表节次缺少已确认的作息时刻");
        }
        var startMinutes = Number(period.start.slice(0, 2)) * 60 + Number(period.start.slice(3));
        var endMinutes = Number(period.end.slice(0, 2)) * 60 + Number(period.end.slice(3));
        if (endMinutes <= startMinutes) throw fail("作息时刻顺序无效");
        var key = String(period.bigPeriod);
        if (groups.has(key)) {
          var existing = groups.get(key);
          if (existing.start !== period.start || existing.end !== period.end) throw fail("同一大节时刻不一致");
        } else groups.set(key, period);
      });
      weeks.forEach(function (week) {
        var date = addDays(startDate, (week - 1) * 7 + course.day);
        groups.forEach(function (period) {
          var identity = [semesterId, week, course.day, period.bigPeriod, course.name || "",
            course.teachers || "", course.room || ""].join("|");
          if (emitted.has(identity)) return;
          emitted.add(identity);
          if (emitted.size > MAX_EVENTS) throw fail("导出课程数量超出上限");
          var fields = [
            "UID:" + hashPair(identity) + "@kege.app",
            "DTSTAMP:" + timestamp,
            "DTSTART;TZID=" + TIMEZONE + ":" + localDateTime(date, period.start),
            "DTEND;TZID=" + TIMEZONE + ":" + localDateTime(date, period.end),
            "SUMMARY:" + escapeText(course.name || "未命名课程"),
            "DESCRIPTION:" + escapeText((course.teachers ? "授课教师：" + course.teachers + "\n" : "") +
              "第" + week + "周 · " + period.label),
            "LOCATION:" + escapeText(course.room || ""),
            "CLASS:PRIVATE", "STATUS:CONFIRMED", "TRANSP:OPAQUE", "SEQUENCE:0"
          ];
          lines = lines.concat(component("VEVENT", fields));
        });
      });
    });
    lines.push("END:VCALENDAR");
    var output = lines.map(foldLine).join("\r\n") + "\r\n";
    if (utf8Length(output) > 1024 * 1024) throw fail("日历文件过大");
    return output;
  }

  return {generateIcs: generateIcs, escapeText: escapeText, foldLine: foldLine, timezone: TIMEZONE};
}));


