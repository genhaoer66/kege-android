(function () {
  "use strict";
  var API = "/api/exams", OPTIONS = API + "/options";
  var BATCH = {final: "期末考试", retake: "重修考试"};
  var STATUS = {scheduled: "已排定", pending: "待安排", finished: "已结束"};
  var has = function (object, key) { return Object.prototype.hasOwnProperty.call(object, key); };

  function createPreviewQuery(load, parse, now) {
    var catalog;
    function getCatalog() {
      if (!catalog) {
        catalog = Promise.resolve().then(load).then(function (data) {
          var ids = new Set();
          if (!data || data.demo !== true || !Array.isArray(data.semesters) || !data.semesters.length ||
              !data.semesters.every(function (term) {
                if (!term || typeof term.id !== "string" || !/^demo-[a-z-]+$/.test(term.id) || ids.has(term.id) ||
                    typeof term.label !== "string" || !term.label || !term.tables ||
                    !Object.keys(BATCH).every(function (key) { return typeof term.tables[key] === "string"; })) return false;
                ids.add(term.id);
                return true;
              }) || !ids.has(data.currentId)) throw new Error("Invalid exam preview catalog");
          return data;
        }).catch(function (error) { catalog = null; throw error; });
      }
      return catalog;
    }
    function failure(status, code) { return {status: status, body: {code: code}}; }
    return function (path) {
      var route = path.split("?", 1)[0];
      if (path !== OPTIONS && route !== API) return Promise.resolve(failure(404, "NOT_FOUND"));
      var params = new URLSearchParams(path.slice(path.indexOf("?") + 1));
      var semesterId = params.get("semesterId"), batch = params.get("examBatch");
      if (route === API && (Array.from(params).length !== 2 || !semesterId || !has(BATCH, batch))) {
        return Promise.resolve(failure(400, "BAD_EXAM_FILTER"));
      }
      return getCatalog().then(function (data) {
        if (path === OPTIONS) {
          return {status: 200, body: {demo: true, currentId: data.currentId, semesters: data.semesters.map(function (term) {
            return {id: term.id, label: term.label};
          })}};
        }
        var term = data.semesters.find(function (item) { return item.id === semesterId; });
        if (!term) return failure(404, "EXAM_SCOPE_UNKNOWN");
        var rows = parse(term.tables[batch], now());
        if (rows.some(function (row) { return row.kind !== BATCH[batch]; })) throw new Error("Wrong exam batch");
        return {status: 200, body: {demo: true, semesterId: semesterId, examBatch: batch,
          columns: ["课程名称", "考试日期", "考试安排", "考试地点", "时间状态"], rows: rows}};
      }).catch(function () { return failure(502, "EXAM_DATA_UNAVAILABLE"); });
    };
  }

  // A superseded result must not overwrite the latest filter or appear after leaving the page.
  function createLatestQuery(request, publish) {
    var revision = 0;
    return {
      cancel: function () { revision++; },
      run: function (path, accept) {
        var id = ++revision;
        publish("loading");
        return Promise.resolve().then(function () { return request(path); }).then(function (result) {
          if (id !== revision) return;
          if (result.status !== 200 || !accept(result.body)) throw new Error("Invalid exam result");
          publish("ready", result.body);
        }).catch(function () { if (id === revision) publish("error"); });
      }
    };
  }

  function createView($, node, request, onToggle) {
    var page = $("exam-page"), entry = $("exam-entry"), term = $("exam-term"), batch = $("exam-batch"),
      output = $("exam-output"), message = $("exam-result-message"), list = $("exam-list"),
      retry = $("exam-retry"), filters = $("exam-filters"), status = $("exam-status");
    var query, enabled = false, catalogReady = false;
    function showState(kind, text) {
      list.textContent = "";
      message.textContent = text;
      message.hidden = false;
      retry.hidden = kind !== "error";
      output.setAttribute("aria-busy", kind === "loading" ? "true" : "false");
      status.textContent = text;
    }
    function renderRows(rows) {
      if (!rows.length) { showState("empty", "此学期、此批次没有考试安排。"); return; }
      showState("ready", "共 " + rows.length + " 项考试");
      rows.forEach(function (row) {
        var item = node("li", "exam-item"), date = node("div", "exam-date"),
          detail = node("div", "exam-detail"), heading = node("div", "exam-item-heading"),
          chip = node("span", "exam-state", STATUS[row.status]);
        if (row.date) {
          var day = node("time", null, row.date.slice(5).replace("-", "月") + "日");
          day.dateTime = row.date;
          date.appendChild(day);
          date.appendChild(node("span", null, row.date.slice(0, 4) + "年"));
        } else {
          date.appendChild(node("strong", null, "日期待定"));
        }
        heading.appendChild(node("h3", null, row.name));
        chip.setAttribute("data-status", row.status);
        heading.appendChild(chip);
        detail.appendChild(heading);
        detail.appendChild(node("p", "exam-time", row.start ? row.start + "–" + row.end : "时间未安排"));
        detail.appendChild(node("p", "exam-place", row.room || "地点未安排"));
        item.appendChild(date);
        item.appendChild(detail);
        list.appendChild(item);
      });
    }
    query = createLatestQuery(request, function (phase, value) {
      if (phase === "loading") { showState("loading", "正在加载考试安排…"); return; }
      if (phase === "error") {
        showState("error", catalogReady ? "暂时无法读取此组合的考试安排。" : "无法加载考试筛选选项。");
        return;
      }
      if (!catalogReady) {
        term.textContent = "";
        value.semesters.forEach(function (semester) {
          var option = node("option", null, semester.label);
          option.value = semester.id;
          term.appendChild(option);
        });
        term.value = value.currentId;
        batch.value = "final";
        filters.disabled = false;
        catalogReady = true;
        refresh();
        return;
      }
      renderRows(value.rows);
    });
    function refresh() {
      if (!catalogReady) {
        return query.run(OPTIONS, function (body) {
          return body && body.demo === true && Array.isArray(body.semesters) &&
            body.semesters.some(function (entry) { return entry.id === body.currentId; });
        });
      }
      var semesterId = term.value, examBatch = batch.value;
      return query.run(API + "?semesterId=" + encodeURIComponent(semesterId) + "&examBatch=" + encodeURIComponent(examBatch),
        function (body) {
          return body && body.demo === true && body.semesterId === semesterId && body.examBatch === examBatch &&
            Array.isArray(body.rows) && body.rows.every(function (row) { return row && has(STATUS, row.status); });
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
      query.cancel();
      setOpen(false);
      if (focus) entry.focus();
      return true;
    }
    entry.addEventListener("click", function () {
      if (entry.hidden || !page.hidden) return;
      setOpen(true);
      window.scrollTo(0, 0);
      $("exam-title").focus({preventScroll: true});
      refresh();
    });
    $("exam-back").addEventListener("click", function () { close(true); });
    term.addEventListener("change", refresh);
    batch.addEventListener("change", refresh);
    retry.addEventListener("click", function () {
      $("exam-title").focus({preventScroll: true});
      refresh();
    });
    return {
      close: close,
      sync: function (available) {
        enabled = available;
        if (!enabled) close(false);
        entry.hidden = !available || !page.hidden;
      }
    };
  }
  var service = {createPreviewQuery: createPreviewQuery, createLatestQuery: createLatestQuery, createView: createView};
  if (typeof module !== "undefined") module.exports = service;
  else window.KegeExams = service;
}());
