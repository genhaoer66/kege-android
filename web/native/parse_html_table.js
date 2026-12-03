(function () {
"use strict";

const MAX_HTML = 2 * 1024 * 1024;
const NAMED = new Map(Object.entries({amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", middot: "·", ndash: "–", mdash: "—", hellip: "…"}));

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

function readMatchedTable(source, matchesTable, ErrorType, {rejectEmptyRows = false, strictGradeHeaders = false, singleTable = false} = {}) {
  if (typeof source !== "string" || source.length > MAX_HTML) throw new ErrorType("Unsupported HTML input", "html_input");
  // Read only HTML table tokens. Never insert the response in the DOM, run its
  // scripts, resolve its resources, or treat an unrelated table as an empty result.
  const head = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)(?=[\t\n\f\r />])/y;
  const tables = [];
  const matches = [];
  let tableCount = 0;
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
    if (table.row && (table.row.length || rejectEmptyRows)) table.rows.push(table.row);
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
    throw new ErrorType("Malformed HTML tag", "html_tag");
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
      tableCount++;
      tables.push({rows: [], row: null, cell: null, headerTypes: [], orphanCell: false});
      continue;
    }
    const table = current();
    if (!table) continue;
    if (closing && tag === "table") {
      endRow(table);
      tables.pop();
      if ((!strictGradeHeaders || !table.orphanCell && (table.rows.length > 1 ||
          table.headerTypes.length === table.rows[0]?.length && table.headerTypes.every(t => t === "th"))) &&
          matchesTable(table.rows)) matches.push(table.rows);
    } else if (tag === "tr") {
      endRow(table);
      if (!closing) table.row = [];
    } else if ((tag === "td" || tag === "th") && table.row !== null) {
      endCell(table);
      if (!closing) {
        table.cell = [];
        if (!table.rows.length) table.headerTypes.push(tag);
      }
    } else if (!closing && (tag === "td" || tag === "th")) {
      table.orphanCell = true;
    } else if (!closing && tag === "br") {
      addText(" ");
    }
  }
  if (matches.length !== 1 || (singleTable && tableCount !== 1)) throw new ErrorType("Expected exactly one known result table",
    matches.length ? "multiple_tables" : "header_missing");
  return matches[0];
}

function readKnownRows(source, expectedColumns, ErrorType, options) {
  return readMatchedTable(source, ([columns]) => columns && columns.length === expectedColumns.length
    && expectedColumns.every((column, i) => column === columns[i]), ErrorType, options).slice(1);
}

if (typeof module !== "undefined") module.exports = {readKnownRows, readMatchedTable};
else {
  globalThis.kegeReadKnownRows = readKnownRows;
  globalThis.kegeReadMatchedTable = readMatchedTable;
}
}());
