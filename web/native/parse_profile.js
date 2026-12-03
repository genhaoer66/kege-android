(function () {
"use strict";

const readMatchedTable = typeof module !== "undefined"
  ? require("./parse_html_table.js").readMatchedTable
  : globalThis.kegeReadMatchedTable;

const LABELS = [
  ["名称", "姓名"], ["电子邮件", "创建时间"], ["状态", "修改时间"],
  ["有效期限", "密码过期"], ["备注", "创建人"]
];
const DISPLAY_FIELDS = [["姓名", 0, 3], ["状态", 2, 1], ["有效期限", 3, 1]];
const DETAIL_REQUIRED = ["学号", "姓名", "院系", "专业", "所属班级"];
const DETAIL_FIELDS = [
  ["学号", "studentId"],
  ["姓名", "name"],
  ["性别", "gender"],
  ["年级", "grade"],
  ["学制", "duration"],
  ["学历层次", "education"],
  ["院系", "college"],
  ["专业", "major"],
  ["所属校区", "campus"],
  ["所属班级", "className"],
  ["学籍状态", "status"],
  ["入校时间", "enrollDate"],
  ["毕业时间", "graduateDate"]
];
const HOME_NAME_RE = /<a\b[^>]*\bclass\s*=\s*["'][^"']*\bpersonal-name\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i;
const NAME_ID_RE = /^(.+?)\(([0-9A-Za-z_-]{4,24})\)$/;

class ProfileParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProfileParseError";
  }
}

function checkDisplayValue(value) {
  if (value.length > 128 || /[\x00-\x1f\x7f-\x9f]/.test(value)) {
    throw new ProfileParseError("Invalid account display value");
  }
  return value || null;
}

function matches(rows) {
  return rows.length === LABELS.length && rows.every((row, i) => row.length === 4 &&
    row[0].replace(/[:：]+$/, "") === LABELS[i][0] && row[2].replace(/[:：]+$/, "") === LABELS[i][1]);
}

function extractDetailPairs(rows) {
  const pairs = Object.create(null);
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    for (const idx of [0, 2]) {
      if (idx + 1 < row.length) {
        const rawLabel = row[idx].trim();
        if (/[:：]$/.test(rawLabel)) {
          const label = rawLabel.replace(/[:：]+$/, "");
          if (label && !(label in pairs)) pairs[label] = row[idx + 1];
        }
      }
    }
  }
  return pairs;
}

function matchesDetail(rows) {
  if (rows.length < 5 || rows[0].length !== 1 || rows[0][0] !== "学籍信息") return false;
  const pairs = extractDetailPairs(rows);
  return DETAIL_REQUIRED.every((key) => key in pairs);
}

function parseProfileTable(source) {
  const rows = readMatchedTable(source, matches, ProfileParseError);
  const fields = DISPLAY_FIELDS.map(([label, row, column]) => ({
    label,
    value: checkDisplayValue(rows[row][column])
  }));
  return {sections: [{title: "基本信息", fields}]};
}

function parseStudentDetail(source) {
  const rows = readMatchedTable(source, matchesDetail, ProfileParseError);
  const pairs = extractDetailPairs(rows);
  const result = {};
  for (const [label, key] of DETAIL_FIELDS) {
    const value = checkDisplayValue(pairs[label] || "");
    if ((key === "studentId" || key === "name") && value === null) {
      throw new ProfileParseError("Missing required student detail field");
    }
    result[key] = value;
  }
  return result;
}

function parseHomeProfile(source) {
  if (typeof source !== "string") return null;
  const match = HOME_NAME_RE.exec(source);
  if (!match) return null;
  const text = match[1].replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
  const parsed = NAME_ID_RE.exec(text);
  if (!parsed) return null;
  try {
    const name = checkDisplayValue(parsed[1].trim());
    const studentId = checkDisplayValue(parsed[2].trim());
    if (!name || !studentId) return null;
    return {name, studentId};
  } catch (_) {
    return null;
  }
}

const api = {parseProfileTable, ProfileParseError, parseStudentDetail, parseHomeProfile};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeProfile = api;
}());
