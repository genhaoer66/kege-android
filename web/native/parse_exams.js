(function () {
"use strict";

const EXAM_COLUMNS = ["课程序号", "课程名称", "考试类别", "考试日期", "考试安排",
  "考试地点", "考场座位号", "考试情况", "其它说明"];
const readKnownRows = typeof module !== "undefined"
  ? require("./parse_html_table.js").readKnownRows : globalThis.kegeReadKnownRows;
const PENDING = "时间未安排";
class ExamParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "ExamParseError";
  }
}

function validDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}

function parseExamTable(source, asOf = null) {
  if (asOf !== null && (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime()))) {
    throw new TypeError("asOf must be a valid Date");
  }
  return readKnownRows(source, EXAM_COLUMNS, ExamParseError).map(function (row) {
    if (row.length !== EXAM_COLUMNS.length || !row[1] || !row[2]) throw new ExamParseError("Malformed exam result row");
    const [rawDate, rawTime] = row.slice(3, 5);
    let date = null, start = null, end = null, room = null, status = "pending";
    if (rawDate !== PENDING || rawTime !== PENDING) {
      const hours = /^(\d{2}:\d{2}) *~ *(\d{2}:\d{2})$/.exec(rawTime);
      if (!validDay(rawDate) || !hours || !hours.slice(1).every((s) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)) || hours[1] >= hours[2]) {
        throw new ExamParseError("Invalid exam date or time");
      }
      date = rawDate;
      [start, end] = hours.slice(1);
      room = row[5] || null;
      const endsAt = Date.parse(date + "T" + end + ":00+08:00");
      status = asOf !== null && asOf.getTime() >= endsAt ? "finished" : "scheduled";
    }
    return {name: row[1], kind: row[2], date, start, end, room, status, source_status: row[7] || null};
  });
}

if (typeof module !== "undefined") module.exports = {parseExamTable, ExamParseError};
else globalThis.parseExamTable = parseExamTable;
}());
