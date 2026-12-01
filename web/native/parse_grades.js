(function () {
"use strict";

const readKnownRows = typeof module !== "undefined"
  ? require("./parse_html_table.js").readKnownRows : globalThis.kegeReadKnownRows;
const COLUMNS = ["学年学期", "课程代码", "课程序号", "课程名称", "课程类别",
  "学分", "总评成绩", "最终", "绩点"];
const SEMESTER = /^([0-9]{4})-([0-9]{4}) [12]$/;
const DECIMAL = /^[0-9]{1,3}(?:\.[0-9]{1,6})?$/;
const GRADE_LABEL = /^(?:[A-F][+-]?|[\u3400-\u9fff]{1,12})$/;

class GradeParseError extends Error {
  constructor(message, shortCode) {
    super(message);
    this.name = "GradeParseError";
    this.shortCode = shortCode;
  }
}

function validGradeRow(row) {
  if (!row || typeof row !== "object" || Object.keys(row).length !== 7) return false;
  const {semester, name, kind, credits, overall, final, gpa} = row;
  const years = typeof semester === "string" && SEMESTER.exec(semester);
  const decimal = (value) => typeof value === "string" && DECIMAL.test(value);
  const validGrade = (value) => value === null || decimal(value) ||
    (typeof value === "string" && GRADE_LABEL.test(value));
  return Boolean(years && Number(years[1]) >= 1 && Number(years[2]) === Number(years[1]) + 1 &&
    typeof name === "string" && name.trim() && (kind === null || typeof kind === "string") &&
    decimal(credits) && decimal(gpa) && validGrade(overall) && validGrade(final));
}

function parseGradeTable(source) {
  const options = {rejectEmptyRows: true, strictGradeHeaders: true};
  let restricted;
  try { restricted = readKnownRows(source, COLUMNS.slice(0, 6), GradeParseError, {...options, singleTable: true}); }
  catch (reason) { if (!(reason instanceof GradeParseError)) throw reason; }
  if (restricted?.length === 0) throw new GradeParseError("Grades not published", "GRADE_NOT_PUBLISHED");
  return readKnownRows(source, COLUMNS, GradeParseError, options).map((row) => {
    if (row.length !== COLUMNS.length) throw new GradeParseError("Malformed grade result row", row.length ? "row_width" : "empty_row");
    if (COLUMNS.every((column, i) => column === row[i])) {
      throw new GradeParseError("Malformed grade result row", "repeated_header");
    }
    const [semester, , , name, kind, credits, overall, final, gpa] = row;
    const record = {semester, name, kind: kind || null, credits, overall: overall || null, final: final || null, gpa};
    if (!validGradeRow(record)) throw new GradeParseError("Malformed grade result row", "row_value");
    return record;
  });
}

if (typeof module !== "undefined") module.exports = {parseGradeTable, GradeParseError, validGradeRow};
else {
  globalThis.parseGradeTable = parseGradeTable;
  globalThis.KegeGradeParser = {parseGradeTable, GradeParseError, validGradeRow};
}
}());
