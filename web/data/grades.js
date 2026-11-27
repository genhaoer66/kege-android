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
  function createView($, node, load, onToggle) {
    var entry = $("grade-entry"), page = $("grade-page"), term = $("grade-term"),
      list = $("grade-list"), retry = $("grade-retry"), status = $("grade-status"), title = $("grade-title");
    var enabled = false, ticket = 0, rows = null, returnScroll = 0;
    TERMS.forEach(function (key) {
      var option = node("option", null, termLabel(key));
      option.value = key;
      term.appendChild(option);
    });
    function showRows() {
      var result = rowsForTerm(rows, term.value);
      list.textContent = "";
      result.forEach(function (row) {
        var item = node("li", "grade-row"), metrics = node("dl", "grade-metrics");
        item.appendChild(node("h3", null, row.name));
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
      status.textContent = result.length ? "共 " + result.length + " 条成绩记录" : "此样例学期暂无成绩记录。";
    }
    function refresh() {
      var stamp = ++ticket;
      status.textContent = "正在加载成绩样例…";
      list.textContent = "";
      list.setAttribute("aria-busy", "true");
      retry.hidden = true;
      term.disabled = true;
      load().then(function (data) {
        if (stamp !== ticket || page.hidden) return;
        rows = data;
        term.disabled = false;
        showRows();
        list.setAttribute("aria-busy", "false");
      }).catch(function () {
        if (stamp !== ticket || page.hidden) return;
        status.textContent = "成绩样例加载失败，请重试。";
        list.setAttribute("aria-busy", "false");
        retry.hidden = false;
      });
    }
    function setOpen(open) {
      page.hidden = !open;
      entry.hidden = !enabled || open;
      $("course-layout").hidden = open;
      $("footer").hidden = open;
      onToggle();
    }
    function close(focus) {
      if (page.hidden) return false;
      ++ticket;
      setOpen(false);
      if (focus) {
        window.scrollTo(0, returnScroll);
        entry.focus({preventScroll: true});
      }
      return true;
    }
    entry.addEventListener("click", function () {
      if (entry.hidden || !page.hidden || !$("exam-page").hidden) return;
      returnScroll = window.scrollY;
      setOpen(true);
      window.scrollTo(0, 0);
      title.focus({preventScroll: true});
      refresh();
    });
    $("grade-back").addEventListener("click", function () { close(true); });
    term.addEventListener("change", function () { if (rows && TERMS.includes(term.value)) showRows(); });
    retry.addEventListener("click", function () { title.focus({preventScroll: true}); refresh(); });
    return {close: close, sync: function (available) {
      enabled = available;
      if (!enabled) close(false);
      entry.hidden = !enabled || !page.hidden;
    }};
  }
  var service = {createPreviewLoader: createPreviewLoader, rowsForTerm: rowsForTerm, createView: createView};
  if (typeof module !== "undefined") module.exports = service;
  else window.KegeGrades = service;
}());
