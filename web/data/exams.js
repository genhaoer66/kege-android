(function () {
  "use strict";
  var API = "/api/exams", OPTIONS = API + "/options";
  var BATCH = {final: "期末考试", retake: "重修考试"};
  var STATUS = {scheduled: "已排定", pending: "待安排", finished: "已结束"};
  var has = function (object, key) { return Object.prototype.hasOwnProperty.call(object, key); };
  function toneOf(name) {
    var hash = 0, text = String(name || "");
    for (var i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    return hash % 10;
  }
  function examDaysLeft(isoDate) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
    if (!m) return null;
    var examUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var todayIso = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    var t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso);
    var todayUtc = Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3]));
    return Math.round((examUtc - todayUtc) / 86400000);
  }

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
          if (result.status !== 200) { publish("error", result.body); return; }
          if (!accept(result.body)) throw new Error("Invalid exam result");
          publish("ready", result.body);
        }).catch(function () { if (id === revision) publish("error"); });
      }
    };
  }

  // 本机补充与教务记录分开保存，不传给查询接口。
  var PERSONAL_KEY = "kege.demo.exam-supplements.v1";
  function supplementKey(result, row) {
    if (result.demo !== true || !row.name || !row.kind) return null;
    return JSON.stringify([result.semesterId, result.examBatch, row.name, row.kind]);
  }
  function uniqueSupplementKeys(result) {
    var keys = result.rows.map(function (row) { return supplementKey(result, row); });
    var counts = new Map();
    keys.forEach(function (key) { counts.set(key, (counts.get(key) || 0) + 1); });
    return keys.map(function (key) { return counts.get(key) === 1 ? key : null; });
  }
  function validateSupplement(fields) {
    function value(field) { return typeof fields[field] === "string" ? fields[field].trim() : ""; }
    var date = value("date"), start = value("start"), end = value("end"), room = value("room");
    var time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (date || start || end) {
      if (!date || !start) return {error: "填写时间时，请同时选择考试日期和开始时间。"};
      var stamp = /^\d{4}-\d{2}-\d{2}$/.test(date) && !date.startsWith("0000-") ? Date.parse(date + "T00:00:00Z") : NaN;
      if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== date || !time.test(start)) {
        return {error: "请输入有效的考试日期和开始时间。"};
      }
      if (end && (!time.test(end) || end <= start)) return {error: "结束时间须晚于同一天的开始时间。"};
    }
    if (room.length > 100) return {error: "考试地点最多填写 100 个字符。"};
    if (!date && !room) return {error: "请至少填写考试时间或地点。"};
    return {value: {date: date, start: start, end: end, room: room}};
  }
  function createSupplementStore(getStorage) {
    function read(storage) {
      var raw = storage.getItem(PERSONAL_KEY);
      if (raw === null) return {};
      var data = JSON.parse(raw);
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid exam supplements");
      return data;
    }
    return {
      get: function (key) {
        try {
          var data = read(getStorage());
          var item = has(data, key) && data[key];
          return item && validateSupplement(item).value || null;
        } catch (_) { return null; }
      },
      save: function (key, fields) {
        if (typeof key !== "string" || !key.startsWith("[")) return {error: "无法识别这条考试。"};
        var result = fields === null ? {} : validateSupplement(fields);
        if (result.error) return result;
        try {
          var storage = getStorage(), data = read(storage);
          if (fields === null) delete data[key];
          else data[key] = result.value;
          if (Object.keys(data).length) storage.setItem(PERSONAL_KEY, JSON.stringify(data));
          else storage.removeItem(PERSONAL_KEY);
          return result;
        } catch (_) { return {error: "无法保存到本机，已保存的内容未更改。"}; }
      }
    };
  }

  function createView($, node, request, getStorage, vps, {readOnly = false, onRetry = null} = {}) {
    var term = $("exam-term"), batch = $("exam-batch"),
      output = $("exam-output"), message = $("exam-result-message"), list = $("exam-list"),
      retry = $("exam-retry"), filters = $("exam-filters"), status = $("exam-status");
    var query, catalogReady = false, latestResult = null, editor = null, snapshot = null;
    var supplements = createSupplementStore(getStorage), triggers = new Map();
    function closeEditor(focus) {
      if (!editor) return false;
      var trigger = editor.trigger;
      editor.form.remove();
      editor = null;
      trigger.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("aria-controls");
      if (focus) trigger.focus();
      return true;
    }
    function editSupplement(item, key, row, personal, trigger) {
      closeEditor(false);
      var form = $("exam-supplement-template").content.firstElementChild.cloneNode(true);
      var heading = node("h4", null, "补充「" + row.name + "」的安排");
      heading.id = "exam-supplement-title";
      heading.tabIndex = -1;
      form.prepend(heading);
      var error = form.querySelector("[role=alert]");
      var clear = form.querySelector("[data-exam-clear]");
      ["date", "start", "end", "room"].forEach(function (field) { form.elements.namedItem(field).value = personal ? personal[field] : ""; });
      clear.hidden = !personal;
      function save(fields) {
        var response = supplements.save(key, fields);
        if (response.error) { error.hidden = false; error.textContent = response.error; return; }
        closeEditor(false);
        renderRows(latestResult);
        (triggers.get(key) || $("exam-title")).focus();
        status.textContent = fields === null ? "已移除本机补充安排。" : "已保存本机补充安排。";
      }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        if (form.querySelector("input:invalid")) { error.hidden = false; error.textContent = "请检查考试日期和时间。"; return; }
        var data = new FormData(form);
        save({date: data.get("date"), start: data.get("start"), end: data.get("end"), room: data.get("room")});
      });
      form.querySelector("[data-exam-cancel]").addEventListener("click", function () { closeEditor(true); });
      clear.addEventListener("click", function () { save(null); });
      item.appendChild(form);
      editor = {form: form, trigger: trigger};
      trigger.setAttribute("aria-expanded", "true");
      trigger.setAttribute("aria-controls", "exam-supplement-editor");
      heading.focus();
    }
    function showState(kind, text) {
      closeEditor(false);
      triggers.clear();
      list.textContent = "";
      message.textContent = text;
      message.hidden = false;
      retry.hidden = kind !== "error";
      output.setAttribute("aria-busy", kind === "loading" ? "true" : "false");
      status.textContent = text;
    }
    function renderRows(result) {
      var rows = result.rows, keys = readOnly ? [] : uniqueSupplementKeys(result);
      var cacheNote = result.stale ? "正在显示本机缓存。" : "";
      if (readOnly && result.updatedAt) cacheNote += "更新时间：" + new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai"
      }).format(new Date(result.updatedAt)) + "（北京时间）。";
      if (!rows.length) { showState("empty", cacheNote + "此学期、此批次没有考试安排。"); return; }
      showState("ready", cacheNote + "共 " + rows.length + " 项考试");
      rows.forEach(function (row, index) {
        var item = node("li", "exam-item"), date = node("div", "exam-date"),
          detail = node("div", "exam-detail"), heading = node("div", "exam-item-heading"),
          chip = node("span", "exam-state", STATUS[row.status]);
        item.setAttribute("data-tone", String(toneOf(row.name)));
        item.setAttribute("data-status", row.status);
        if (row.date) {
          var day = node("time", null, row.date.slice(5).replace("-", "月") + "日");
          day.dateTime = row.date;
          date.appendChild(day);
          date.appendChild(node("span", null, row.date.slice(0, 4) + "年"));
          if (row.status === "scheduled") {
            var left = examDaysLeft(row.date);
            if (left !== null && left >= 0) {
              date.appendChild(node("span", "exam-countdown", left === 0 ? "今天考试" : left === 1 ? "明天考试" : "还有 " + left + " 天"));
            }
          }
        } else {
          date.appendChild(node("strong", null, "日期待定"));
        }
        var dot = document.createElement("i");
        dot.className = "exam-dot";
        dot.setAttribute("aria-hidden", "true");
        heading.appendChild(dot);
        heading.appendChild(node("h3", null, row.name));
        chip.setAttribute("data-status", row.status);
        heading.appendChild(chip);
        detail.appendChild(heading);
        detail.appendChild(node("p", "exam-time", row.start ? row.start + "–" + row.end : "时间未安排"));
        detail.appendChild(node("p", "exam-place", row.room || "地点未安排"));
        var key = keys[index], personal = key && supplements.get(key);
        if (personal) {
          var note = node("div", "exam-personal");
          note.appendChild(node("strong", null, "我的补充 · 仅本机"));
          if (personal.date) note.appendChild(node("p", null, personal.date + " " + personal.start + (personal.end ? "–" + personal.end : "")));
          if (personal.room) note.appendChild(node("p", null, "地点：" + personal.room));
          detail.appendChild(note);
        }
        if (key && (row.status === "pending" || !row.room || personal)) {
          var trigger = node("button", "exam-edit", personal ? "编辑补充" : "补充时间或地点");
          trigger.type = "button";
          trigger.setAttribute("aria-label", trigger.textContent + "：" + row.name);
          trigger.setAttribute("aria-expanded", "false");
          trigger.addEventListener("click", function () {
            if (editor && editor.trigger === trigger) closeEditor(true);
            else editSupplement(item, key, row, personal, trigger);
          });
          triggers.set(key, trigger);
          detail.appendChild(trigger);
        }
        item.appendChild(date);
        item.appendChild(detail);
        list.appendChild(item);
      });
    }
    function renderBatch() {
      if (snapshot && snapshot.batches[batch.value]) {
        latestResult = {demo: false, rows: snapshot.batches[batch.value].rows, stale: snapshot.stale, updatedAt: snapshot.updated_at};
        renderRows(latestResult);
      }
    }
    query = createLatestQuery(request, function (phase, value) {
      if (phase === "loading") { retry.textContent = "重试"; showState("loading", "正在加载考试安排…"); return; }
      if (phase === "error") {
        retry.textContent = typeof onRetry === "function" && value && value.code === "EXAM_NOT_CACHED" ? "同步该学期考试" : "重试";
        if (vps && value && value.error) { showState("error", value.error); return; }
        showState("error", catalogReady ? "暂时无法读取此组合的考试安排。" : "无法加载考试筛选选项。");
        return;
      }
      retry.textContent = "重试";
      if (vps) {
        snapshot = value;
        batch.textContent = "";
        value.batches.forEach(function (entry, index) {
          var option = node("option", null, entry.label);
          option.value = String(index);
          batch.appendChild(option);
        });
        if (value.batches.length) batch.value = "0";
        filters.disabled = false;
        if (typeof window !== "undefined" && typeof window.KegeSyncPickers === "function") window.KegeSyncPickers();
        renderBatch();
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
      latestResult = value;
      renderRows(value);
    });
    function refresh() {
      if (vps) {
        snapshot = null;
        filters.disabled = true;
        return query.run(API, function (body) { return body && Array.isArray(body.batches) && body.batches.length > 0; });
      }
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
    term.addEventListener("change", refresh);
    batch.addEventListener("change", vps ? renderBatch : refresh);
    retry.addEventListener("click", function () {
      $("exam-title").focus({preventScroll: true});
      if (typeof onRetry === "function") onRetry(retry);
      else refresh();
    });
    return {
      enter: refresh,
      leave: function () {
        query.cancel();
        closeEditor(false);
        if (vps) {
          snapshot = latestResult = null;
          batch.textContent = "";
          filters.disabled = true;
          showState("idle", "");
        }
      },
      closeEditor: closeEditor
    };
  }
  var service = {createPreviewQuery: createPreviewQuery, createLatestQuery: createLatestQuery, createView: createView,
    createSupplementStore: createSupplementStore, validateSupplement: validateSupplement, uniqueSupplementKeys: uniqueSupplementKeys};
  if (typeof module !== "undefined") module.exports = service;
  else window.KegeExams = service;
}());
