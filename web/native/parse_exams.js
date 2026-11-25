(function () {
"use strict";

const EXAM_COLUMNS = ["课程序号", "课程名称", "考试类别", "考试日期", "考试安排",
  "考试地点", "考场座位号", "考试情况", "其它说明"];
const MAX_HTML = 2 * 1024 * 1024;
const PENDING = "时间未安排";
const NAMED = new Map(Object.entries({amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", middot: "·", ndash: "–", mdash: "—", hellip: "…"}));

class ExamParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "ExamParseError";
  }
}

function decodeEntities(value) {
  // Decode inline text, not attributes or markup. The narrow reader only handles
  // the table's standard escapes; unsupported named references stay as text.
  return value.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/g, function (whole, token) {
    if (token[0] !== "#") return NAMED.get(token) || whole;
    const code = /^#[xX]/.test(token) ? Number.parseInt(token.slice(2), 16) : Number(token.slice(1));
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
    return String.fromCodePoint(code);
  });
}

function formatCell(value) {
  return value.replace(/[\x09-\x0d\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g, " ")
    .replace(/^ | $/g, "");
}

function findExamRows(source) {
  // Read only HTML table tokens. Never insert the response in the DOM, run its
  // scripts, resolve its resources, or treat an unrelated table as no exams.
  const head = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)(?=[\t\n\f\r />])/y;
  const tables = [];
  const matches = [];
  const current = () => tables[tables.length - 1];
  function addText(text) {
    const table = current();
    if (table && table.cell !== null) table.cell.push(decodeEntities(text));
  }
  function endCell(table) {
    if (table.cell === null) return;
    table.row.push(formatCell(table.cell.join("")));
    table.cell = null;
  }
  function endRow(table) {
    endCell(table);
    if (table.row && table.row.length) table.rows.push(table.row);
    table.row = null;
  }
  function tagEnd(from) {
    let quote = null;
    for (let i = from; i < source.length; i++) {
      const c = source[i];
      if (quote !== null) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ">") {
        return i + 1;
      } else if (c === "<") {
        break;
      }
    }
    throw new ExamParseError("Malformed exam HTML tag");
  }

  let cursor = 0;
  while (cursor < source.length) {
    const at = source.indexOf("<", cursor);
    if (at === -1) { addText(source.slice(cursor)); break; }
    addText(source.slice(cursor, at));
    if (source.startsWith("<!--", at)) {
      const end = source.indexOf("-->", at + 4);
      if (end === -1) break;
      cursor = end + 3;
      continue;
    }
    if (source.startsWith("<!", at) || source.startsWith("<?", at)) {
      cursor = tagEnd(at + 2);
      continue;
    }
    head.lastIndex = at;
    const match = head.exec(source);
    if (!match) { addText("<"); cursor = at + 1; continue; }
    const closing = match[1] === "/";
    const tag = match[2].toLowerCase();
    cursor = tagEnd(head.lastIndex);
    if (!closing && (tag === "script" || tag === "style")) {
      const close = new RegExp("</" + tag + "[\\t\\n\\f\\r ]*>", "gi");
      close.lastIndex = cursor;
      if (!close.exec(source)) break;
      cursor = close.lastIndex;
      continue;
    }
    if (!closing && tag === "table") {
      tables.push({rows: [], row: null, cell: null});
      continue;
    }
    const table = current();
    if (!table) continue;
    if (closing && tag === "table") {
      endRow(table);
      tables.pop();
      const [columns, ...rows] = table.rows;
      if (columns && columns.length === EXAM_COLUMNS.length && EXAM_COLUMNS.every((column, i) => column === columns[i])) {
        matches.push(rows);
      }
    } else if (tag === "tr") {
      endRow(table);
      if (!closing) table.row = [];
    } else if ((tag === "td" || tag === "th") && table.row !== null) {
      endCell(table);
      if (!closing) table.cell = [];
    } else if (!closing && tag === "br") {
      addText(" ");
    }
  }
  if (matches.length !== 1) throw new ExamParseError("Expected exactly one known exam result table");
  return matches[0];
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
  if (typeof source !== "string" || source.length > MAX_HTML) throw new ExamParseError("Unsupported exam HTML");
  if (asOf !== null && (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime()))) {
    throw new TypeError("asOf must be a valid Date");
  }
  return findExamRows(source).map(function (row) {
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
