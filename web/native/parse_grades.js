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
  constructor(message) {
    super(message);
    this.name = "GradeParseError";
  }
}

function parseGradeTable(source) {
  return readKnownRows(source, COLUMNS, GradeParseError).map((row) => {
    if (row.length !== COLUMNS.length) throw new GradeParseError("Malformed grade result row");
    const [semester, , , name, kind, credits, overall, final, gpa] = row;
    const years = SEMESTER.exec(semester);
    const validGrade = (value) => value === "" || DECIMAL.test(value) || GRADE_LABEL.test(value);
    if (!years || Number(years[1]) < 1 || Number(years[2]) !== Number(years[1]) + 1 || !name
        || !DECIMAL.test(credits) || !DECIMAL.test(gpa) || !validGrade(overall) || !validGrade(final)) {
      throw new GradeParseError("Malformed grade result row");
    }
    return {semester, name, kind: kind || null, credits, overall: overall || null, final: final || null, gpa};
  });
}

if (typeof module !== "undefined") module.exports = {parseGradeTable, GradeParseError};
else globalThis.parseGradeTable = parseGradeTable;
}());
