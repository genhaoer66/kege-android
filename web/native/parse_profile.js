"use strict";

// 仅做虚构样例和跨语言对照；不挂网页、不请求或更新账户。
const {readMatchedTable} = require("./parse_html_table.js");
const LABELS = [
  ["名称", "姓名"], ["电子邮件", "创建时间"], ["状态", "修改时间"],
  ["有效期限", "密码过期"], ["备注", "创建人"]
];
const DISPLAY_FIELDS = [["姓名", 0, 3], ["状态", 2, 1], ["有效期限", 3, 1]];

class ProfileParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProfileParseError";
  }
}

function matches(rows) {
  return rows.length === LABELS.length && rows.every((row, i) => row.length === 4 &&
    row[0].replace(/[:：]+$/, "") === LABELS[i][0] && row[2].replace(/[:：]+$/, "") === LABELS[i][1]);
}

function parseProfileTable(source) {
  const rows = readMatchedTable(source, matches, ProfileParseError);
  const fields = DISPLAY_FIELDS.map(([label, row, column]) => {
    const value = rows[row][column];
    if (value.length > 128 || /[\x00-\x1f\x7f-\x9f]/.test(value)) {
      throw new ProfileParseError("Invalid account display value");
    }
    return {label, value: value || null};
  });
  return {sections: [{title: "基本信息", fields}]};
}

module.exports = {parseProfileTable, ProfileParseError};
