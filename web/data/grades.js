(function () {
  "use strict";
  var TERMS = ["2032-2033 2", "2032-2033 1", "2031-2032 2"];
  var METRICS = [["credits", "学分"], ["overall", "总评"], ["final", "最终成绩"], ["gpa", "绩点"]];
  function termLabel(key) {
    return key.slice(0, 9) + " 学年 · 第" + (key.endsWith("1") ? "一" : "二") + "学期";
  }
  function createPreviewLoader(readText, parse) {
    var pending;
    return function () {
      if (!pending) {
        pending = Promise.resolve().then(readText).then(parse).then(function (rows) {
          if (!rows.length || rows.some(function (row) { return !TERMS.includes(row.semester); })) {
            throw new Error("Unexpected grade preview data");
          }
          return rows;
        }).catch(function (error) { pending = null; throw error; });
      }
      return pending;
    };
  }
  function rowsForTerm(rows, term) {
    if (!TERMS.includes(term)) throw new RangeError("Unknown preview term");
    return rows.filter(function (row) { return row.semester === term; });
  }
  function createView($, node, load, {direct = false} = {}) {
    var page = $("grade-page"), term = $("grade-term"),
      list = $("grade-list"), retry = $("grade-retry"), status = $("grade-status"), title = $("grade-title");
    var ticket = 0, rows = null;
    if (!direct) TERMS.forEach(function (key) {
      var option = node("option", null, termLabel(key));
      option.value = key;
      term.appendChild(option);
    });
    function showRows() {
      var result = direct ? rows : rowsForTerm(rows, term.value);
      list.textContent = "";
      result.forEach(function (row) {
        var item = node("li", "grade-row"), metrics = node("dl", "grade-metrics");
        item.appendChild(node("h3", null, row.name));
        if (direct) item.appendChild(node("p", "grade-kind", termLabel(row.semester)));
        if (row.kind) item.appendChild(node("p", "grade-kind", row.kind));
        METRICS.forEach(function (metric) {
          var group = node("div");
          group.appendChild(node("dt", null, metric[1]));
          group.appendChild(node("dd", null, row[metric[0]] === null ? "未提供" : row[metric[0]]));
          metrics.appendChild(group);
        });
        item.appendChild(metrics);
        list.appendChild(item);
      });
      status.textContent = result.length ? "共 " + result.length + " 条成绩记录" : (direct ? "该学期暂无成绩记录。" : "此样例学期暂无成绩记录。");
    }
    function refresh() {
      var stamp = ++ticket;
      status.textContent = direct ? "正在读取本机成绩…" : "正在加载成绩样例…";
      if (direct) $("grade-freshness").textContent = "";
      list.textContent = "";
      list.setAttribute("aria-busy", "true");
      retry.hidden = true;
      if (term) term.disabled = true;
      return load().then(function (data) {
        if (stamp !== ticket || page.hidden) return;
        if (direct) {
          if (!data) {
            status.textContent = "本机暂无所选学期的成绩缓存。";
            list.setAttribute("aria-busy", "false");
            return;
          }
          $("grade-freshness").textContent = (data.stale ? "正在显示本机缓存" : "已从学校同步") +
            " · 更新时间：" + new Date(data.updatedAt).toLocaleString();
        }
        rows = direct ? data.rows : data;
        if (term) term.disabled = false;
        showRows();
        list.setAttribute("aria-busy", "false");
      }).catch(function () {
        if (stamp !== ticket || page.hidden) return;
        status.textContent = direct ? "本机成绩读取失败，请重试。" : "成绩样例加载失败，请重试。";
        list.setAttribute("aria-busy", "false");
        retry.hidden = false;
      });
    }
    if (term) term.addEventListener("change", function () { if (rows && TERMS.includes(term.value)) showRows(); });
    retry.addEventListener("click", function () { title.focus({preventScroll: true}); refresh(); });
    return {enter: refresh, leave: function () { ++ticket; }};
  }
  var service = {createPreviewLoader: createPreviewLoader, rowsForTerm: rowsForTerm, createView: createView};
  if (typeof module !== "undefined") module.exports = service;
  else window.KegeGrades = service;
}());
