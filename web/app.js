(function () {
  "use strict";
  var VIEW_KEY = "snut.view";
  var examView = null, gradeView = null;
  var direct = !!window.KegeDirectEnabled;
  var directCalendar = window.KegeDirectCalendar;
  var vpsExams = !direct && !!window.KegeApi && new URLSearchParams(window.location.search).get("vps") === "1";
  var WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
  var state = {data: null, schoolCourses: [], currentWeek: null, week: 1, view: "today", todayIso: "", selectedDay: null, weekPickerOpen: false, trigger: null, closing: null, section: "course", courseScroll: 0, courseTimes: new Map(), unitTimes: new Map(), settingsRequest: 0, settings: null, semesters: [], originalSemesterStart: null, sheetCourse: null, customEditingId: null, customTrigger: null, refreshTodayHero: null};
  var POEMS = [
    ["白日依山尽，黄河入海流。", "王之涣《登鹳雀楼》"],
    ["欲穷千里目，更上一层楼。", "王之涣《登鹳雀楼》"],
    ["会当凌绝顶，一览众山小。", "杜甫《望岳》"],
    ["读书破万卷，下笔如有神。", "杜甫《奉赠韦左丞丈二十二韵》"],
    ["星垂平野阔，月涌大江流。", "杜甫《旅夜书怀》"],
    ["随风潜入夜，润物细无声。", "杜甫《春夜喜雨》"],
    ["海内存知己，天涯若比邻。", "王勃《送杜少府之任蜀州》"],
    ["落霞与孤鹜齐飞，秋水共长天一色。", "王勃《滕王阁序》"],
    ["穷且益坚，不坠青云之志。", "王勃《滕王阁序》"],
    ["路漫漫其修远兮，吾将上下而求索。", "屈原《离骚》"],
    ["亦余心之所善兮，虽九死其犹未悔。", "屈原《离骚》"],
    ["山重水复疑无路，柳暗花明又一村。", "陆游《游山西村》"],
    ["纸上得来终觉浅，绝知此事要躬行。", "陆游《冬夜读书示子聿》"],
    ["长风破浪会有时，直挂云帆济沧海。", "李白《行路难》"],
    ["天生我材必有用，千金散尽还复来。", "李白《将进酒》"],
    ["两岸猿声啼不住，轻舟已过万重山。", "李白《早发白帝城》"],
    ["桃花潭水深千尺，不及汪伦送我情。", "李白《赠汪伦》"],
    ["举头望明月，低头思故乡。", "李白《静夜思》"],
    ["春蚕到死丝方尽，蜡炬成灰泪始干。", "李商隐《无题》"],
    ["身无彩凤双飞翼，心有灵犀一点通。", "李商隐《无题》"],
    ["夕阳无限好，只是近黄昏。", "李商隐《乐游原》"],
    ["采菊东篱下，悠然见南山。", "陶渊明《饮酒》"],
    ["行到水穷处，坐看云起时。", "王维《终南别业》"],
    ["明月松间照，清泉石上流。", "王维《山居秋暝》"],
    ["大漠孤烟直，长河落日圆。", "王维《使至塞上》"],
    ["春眠不觉晓，处处闻啼鸟。", "孟浩然《春晓》"],
    ["绿树村边合，青山郭外斜。", "孟浩然《过故人庄》"],
    ["野火烧不尽，春风吹又生。", "白居易《赋得古原草送别》"],
    ["日出江花红胜火，春来江水绿如蓝。", "白居易《忆江南》"],
    ["同是天涯沦落人，相逢何必曾相识。", "白居易《琵琶行》"],
    ["沉舟侧畔千帆过，病树前头万木春。", "刘禹锡《酬乐天扬州初逢席上见赠》"],
    ["千淘万漉虽辛苦，吹尽狂沙始到金。", "刘禹锡《浪淘沙》"],
    ["晴空一鹤排云上，便引诗情到碧霄。", "刘禹锡《秋词》"],
    ["山不在高，有仙则名。", "刘禹锡《陋室铭》"],
    ["问渠那得清如许，为有源头活水来。", "朱熹《观书有感》"],
    ["等闲识得东风面，万紫千红总是春。", "朱熹《春日》"],
    ["少年易老学难成，一寸光阴不可轻。", "朱熹《偶成》"],
    ["不识庐山真面目，只缘身在此山中。", "苏轼《题西林壁》"],
    ["竹外桃花三两枝，春江水暖鸭先知。", "苏轼《惠崇春江晚景》"],
    ["欲把西湖比西子，淡妆浓抹总相宜。", "苏轼《饮湖上初晴后雨》"],
    ["但愿人长久，千里共婵娟。", "苏轼《水调歌头》"],
    ["莫听穿林打叶声，何妨吟啸且徐行。", "苏轼《定风波》"],
    ["博观而约取，厚积而薄发。", "苏轼《稼说送张琥》"],
    ["山高月小，水落石出。", "苏轼《后赤壁赋》"],
    ["春风又绿江南岸，明月何时照我还。", "王安石《泊船瓜洲》"],
    ["不畏浮云遮望眼，自缘身在最高层。", "王安石《登飞来峰》"],
    ["墙角数枝梅，凌寒独自开。", "王安石《梅花》"],
    ["落红不是无情物，化作春泥更护花。", "龚自珍《己亥杂诗》"],
    ["千磨万击还坚劲，任尔东西南北风。", "郑燮《竹石》"],
    ["接天莲叶无穷碧，映日荷花别样红。", "杨万里《晓出净慈寺送林子方》"],
    ["小荷才露尖尖角，早有蜻蜓立上头。", "杨万里《小池》"],
    ["稻花香里说丰年，听取蛙声一片。", "辛弃疾《西江月》"],
    ["明月别枝惊鹊，清风半夜鸣蝉。", "辛弃疾《西江月》"],
    ["醉里挑灯看剑，梦回吹角连营。", "辛弃疾《破阵子》"],
    ["黑发不知勤学早，白首方悔读书迟。", "颜真卿《劝学》"],
    ["少壮不努力，老大徒伤悲。", "汉乐府《长歌行》"],
    ["春风得意马蹄疾，一日看尽长安花。", "孟郊《登科后》"],
    ["谁言寸草心，报得三春晖。", "孟郊《游子吟》"],
    ["天街小雨润如酥，草色遥看近却无。", "韩愈《早春呈水部张十八员外》"],
    ["业精于勤，荒于嬉。", "韩愈《进学解》"],
    ["学而不思则罔，思而不学则殆。", "《论语》"],
    ["三人行，必有我师焉。", "《论语》"],
    ["敏而好学，不耻下问。", "《论语》"],
    ["士不可以不弘毅，任重而道远。", "《论语》"],
    ["天行健，君子以自强不息。", "《周易》"],
    ["不积跬步，无以至千里。", "荀子《劝学》"],
    ["锲而不舍，金石可镂。", "荀子《劝学》"],
    ["宝剑锋从磨砺出，梅花香自苦寒来。", "《警世贤文》"],
    ["粉骨碎身浑不怕，要留清白在人间。", "于谦《石灰吟》"],
    ["江山代有才人出，各领风骚数百年。", "赵翼《论诗》"]
  ];
  function $(id) { return document.getElementById(id); }
  function node(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function icon(name) {
    var el = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    var use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    el.setAttribute("class", "icon"); el.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#i-" + name); el.appendChild(use);
    return el;
  }
  function readStored(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (error) { return fallback; }
  }
  function writeStored(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (error) { /* 隐私模式写入失败不影响本次会话。 */ }
  }
  function parseDate(iso) {
    var parts = iso.split("-");
    return new Date(+parts[0], +parts[1] - 1, +parts[2]);
  }
  function dayNumber(date) {
    if (direct) return Math.floor(date.getTime() / 86400000);
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  }
  function weekdayIndex(date) {
    return ((direct ? date.getUTCDay() : date.getDay()) + 6) % 7;
  }
  function weekOf(date, startIso) {
    return window.KegeTimetableData ? window.KegeTimetableData.weekOf(date, startIso) : null;
  }
  function weekDates(week, startIso, anchorDate, anchorWeek) {
    if (direct) {
      if (!startIso) return null;
      return Array.from({length: 7}, function (_, day) {
        var iso = directCalendar.shiftIsoDate(startIso, (week - 1) * 7 + day);
        return Number(iso.slice(5, 7)) + "/" + Number(iso.slice(8, 10));
      });
    }
    return window.KegeTimetableData ? window.KegeTimetableData.datesForWeek(week, startIso, anchorDate, anchorWeek) : null;
  }
  function hueOf(name) {
    var hash = 0;
    for (var i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    return hash % 10;
  }
  function unitText(course) {
    if (!course.units || !course.units.length) return "—";
    var first = Math.min.apply(null, course.units) + 1;
    var last = Math.max.apply(null, course.units) + 1;
    return first === last ? String(first) : first + "–" + last;
  }
  function weekText(weeks) {
    if (!weeks || !weeks.length) return "";
    var sorted = weeks.slice().sort(function (a, b) { return a - b; });
    var output = [], start = sorted[0], previous = sorted[0];
    for (var i = 1; i <= sorted.length; i++) {
      var current = sorted[i];
      if (current === previous + 1) { previous = current; continue; }
      output.push(start === previous ? String(start) : start + "–" + previous);
      start = previous = current;
    }
    return output.join("，");
  }
  function coursesOn(day, week) {
    return state.data.courses.filter(function (course) {
      return course.day === day && course.weeks.indexOf(week) !== -1;
    }).sort(function (a, b) { return Math.min.apply(null, a.units) - Math.min.apply(null, b.units); });
  }
  function coursesInWeek(week) {
    return state.data.courses.filter(function (course) { return course.weeks.indexOf(week) !== -1; });
  }
  function meetingsOf(course, week) {
    return state.data.courses.filter(function (other) {
      return other.name === course.name && other.weeks.indexOf(week) !== -1;
    }).sort(function (a, b) { return a.day - b.day || Math.min.apply(null, a.units) - Math.min.apply(null, b.units); });
  }
  function totalWeeks() {
    var weeks = [];
    state.data.courses.forEach(function (course) { weeks = weeks.concat(course.weeks); });
    return weeks.length ? Math.max.apply(null, weeks) : 17;
  }
  function boundedWeek(week, max) {
    return Math.max(1, Math.min(max, week));
  }
  function nextCourse(day, week) {
    for (var offset = 1; offset <= 7; offset++) {
      var target = day + offset;
      var targetWeek = week + Math.floor(target / 7);
      var courses = coursesOn(target % 7, targetWeek);
      if (courses.length) return {course: courses[0], offset: offset, week: targetWeek};
    }
    return null;
  }
  function todayDate() {
    if (direct) return new Date(directCalendar.todayInBeijing(new Date()) + "T00:00:00Z");
    if (!state.todayIso) return new Date();
    if (state.data.demo) return parseDate(state.todayIso);
    // 沿用服务端日期；回到前台时补上页面打开后经过的日历天数。
    var elapsed = dayNumber(new Date()) - state.localDay;
    var date = parseDate(state.todayIso);
    date.setDate(date.getDate() + elapsed);
    return date;
  }
  function effectiveWeek() {
    if (direct) return directCalendar.weekFromStart(directCalendar.todayInBeijing(new Date()), state.data.semester_start);
    if (state.currentWeek === null) return null;
    var elapsed = dayNumber(todayDate()) - dayNumber(state.anchorDate);
    return state.currentWeek + Math.floor((weekdayIndex(state.anchorDate) + elapsed) / 7);
  }
  // 学期起始日必须遵循校方调课通知，不要用空白周反推；设置仅更新本机计算基准。
  function localSettingsApi(body, method) {
    var defaults = {backgroundRefresh: false, refreshIntervalHours: 6, campus: "south", semesterStarts: {}, selectedSemesterId: null};
    try {
      var saved = window.localStorage.getItem("snut.settings");
      var settings = Object.assign({}, defaults, saved ? JSON.parse(saved) : {});
      if (settings.campus !== "south" && settings.campus !== "north") settings.campus = "south";
      if ((method || "GET").toUpperCase() === "GET") return Promise.resolve({status: 200, body: settings});
      var next = Object.assign({}, settings);
      if (Object.prototype.hasOwnProperty.call(body, "campus")) {
        if (body.campus !== "south" && body.campus !== "north") return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "校区设置无效"}});
        next.campus = body.campus;
      }
      if (Object.prototype.hasOwnProperty.call(body, "backgroundRefresh")) {
        if (typeof body.backgroundRefresh !== "boolean") return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "\u540e\u53f0\u67e5\u8be2\u8bbe\u7f6e\u65e0\u6548"}});
        next.backgroundRefresh = body.backgroundRefresh;
      }
      if (Object.prototype.hasOwnProperty.call(body, "refreshIntervalHours")) {
        if (!Number.isInteger(body.refreshIntervalHours) || body.refreshIntervalHours < 6) return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "\u5237\u65b0\u95f4\u9694\u4e0d\u5f97\u77ed\u4e8e 6 \u5c0f\u65f6"}});
        next.refreshIntervalHours = body.refreshIntervalHours;
      }
      if (Object.prototype.hasOwnProperty.call(body, "semesterStarts")) {
        if (!body.semesterStarts || typeof body.semesterStarts !== "object" || Array.isArray(body.semesterStarts) ||
            Object.keys(body.semesterStarts).some(function (id) { return !id || (body.semesterStarts[id] !== null && !window.KegeTimetableData.isValidStart(body.semesterStarts[id])); })) {
          return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "学期起始日设置无效"}});
        }
        next.semesterStarts = body.semesterStarts;
      }
      if (Object.prototype.hasOwnProperty.call(body, "selectedSemesterId")) {
        var known = window.KegeTimetableData.listSemesters(window.localStorage).map(function (item) { return item.id; });
        if (body.selectedSemesterId !== null && known.indexOf(body.selectedSemesterId) < 0) return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "只能切换到本机已有课表的学期"}});
        next.selectedSemesterId = body.selectedSemesterId;
      }
      if (!Object.keys(body).some(function (key) { return key === "campus" || key === "backgroundRefresh" || key === "refreshIntervalHours" || key === "semesterStarts" || key === "selectedSemesterId"; })) {
        return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "至少需要一个设置项"}});
      }
      window.localStorage.setItem("snut.settings", JSON.stringify(next));
      return Promise.resolve({status: 200, body: next});
    } catch (_) {
      return Promise.resolve({status: 500, body: {code: "LOCAL_IO", error: "本机设置不可用"}});
    }
  }
  function api(path, body, method) {
    // NativeApi and the browser endpoint return the same {status, body} shape.
    // The offline preview has no injected capability and keeps using its local
    // static endpoint; the network build supplies KegeApi before this script.
    if (path === "/api/calendar/export" && (!method || method.toUpperCase() === "POST")) {
      if (!body || typeof body.ics !== "string" || !body.ics.startsWith("BEGIN:VCALENDAR\r\n") ||
          !body.ics.endsWith("END:VCALENDAR\r\n") || body.ics.length > 1024 * 1024) {
        return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "日历内容无效"}});
      }
      try {
        if (window.KegeCalendarShare && typeof window.KegeCalendarShare.share === "function") {
          return Promise.resolve(window.KegeCalendarShare.share(body.ics) ?
            {status: 200, body: {shared: true}} : {status: 500, body: {code: "LOCAL_IO", error: "系统日历分享失败"}});
        }
        var url = window.URL.createObjectURL(new Blob([body.ics], {type: "text/calendar;charset=utf-8"}));
        var link = document.createElement("a"); link.href = url; link.download = "kege-timetable.ics";
        document.body.appendChild(link); link.click(); document.body.removeChild(link);
        window.setTimeout(function () { window.URL.revokeObjectURL(url); }, 1000);
        return Promise.resolve({status: 200, body: {downloaded: true}});
      } catch (_) {
        return Promise.resolve({status: 501, body: {code: "not_implemented", error: "当前浏览器不支持日历导出"}});
      }
    }
    if (path === "/api/reminders/settings") {
      var reminder = window.KegeReminderSettings;
      var available = !!reminder && typeof reminder.open === "function";
      if (method === "GET") return Promise.resolve({status: 200, body: {available: available}});
      if (method === "POST" && available) {
        try {
          reminder.open();
          return Promise.resolve({status: 200, body: {opened: true}});
        } catch (_) {
          return Promise.resolve({status: 500, body: {code: "LOCAL_IO", error: "无法打开课前提醒设置"}});
        }
      }
      return Promise.resolve({status: 501, body: {code: "not_implemented", error: "当前版本不支持课前提醒"}});
    }
    if (window.KegeApi && typeof window.KegeApi.handle === "function") {
      return Promise.resolve(window.KegeApi.handle(path, body, method));
    }
    if (path === "/api/settings") return localSettingsApi(body || {}, method);
    if (path === "/api/semesters" && (!method || method.toUpperCase() === "GET")) {
      var localSemesters = window.KegeTimetableData.listSemesters(window.localStorage);
      var localSettings = localSettingsApi({}, "GET");
      return localSettings.then(function (result) {
        var currentId = result.body.selectedSemesterId || (state.data && state.data.semesterId) || null;
        return {status: 200, body: {semesters: localSemesters, currentId: localSemesters.some(function (item) { return item.id === currentId; }) ? currentId : null}};
      });
    }
    if (path.indexOf("/api/timetable?") === 0 && /(?:^|&)cached=1(?:&|$)/.test(path)) {
      var query = new URL(path, window.location.origin).searchParams, cachedId = query.get("semesterId");
      var cached = window.KegeTimetableData.loadSnapshot(window.localStorage, cachedId);
      return Promise.resolve(cached ? {status: 200, body: cached} : {status: 404, body: {code: "NO_SNAPSHOT", error: "本机没有该学期的已同步课表"}});
    }
    if (/^\/api\/(exams|grades|profile|plan|elect|evaluate|free_listen|exemption|todo)$/.test(path)) {
      return Promise.resolve({status: 501, body: {code: "not_implemented", error: "此接口当前未实现"}});
    }
    var options = {cache: "no-store"};
    if (method) options.method = method;
    if (body != null) {
      options.method = method || "POST";
      options.headers = {"Content-Type": "application/json"};
      options.body = JSON.stringify(body);
    }
    return fetch(path, options).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (payload) {
        return {status: response.status, body: payload};
      });
    });
  }
  function setPage(mode) {
    ["boot", "fatal", "login", "app"].forEach(function (id) {
      var page = $(id);
      if (page) page.hidden = id !== mode;
    });
    $("boot").setAttribute("aria-busy", mode === "boot" ? "true" : "false");
  }
  function showFatal(result) {
    var body = result && result.body || {};
    if (body.code === "AUTH_REQUIRED" && window.KegeNetworkLogin &&
        typeof window.KegeNetworkLogin.show === "function") {
      window.KegeNetworkLogin.show(result);
      return;
    }
    setPage("fatal");
    $("fatal-text").textContent = result ? body.error || "无法读取课表（" + result.status + "）" : "无法读取课表。";
    $("fatal-hint").textContent = body.hint || "";
    $("fatal-hint").hidden = !$("fatal-hint").textContent;
  }
  function handleSnapshot(result) {
    if (result.status === 200) { start(result.body); return; }
    showFatal(result);
  }
  function showPageError(error) {
    if (!direct) console.error(error);
    showFatal({body: {error: "页面出错了，请刷新"}});
  }
  function receiveSnapshot(result) {
    try { handleSnapshot(result); } catch (error) { showPageError(error); }
  }
  function boot(semesterId) {
    showSection("course", false);
    $("exam-entry").hidden = $("grade-entry").hidden = true;
    state.data = null; setPage("boot");
    return api(semesterId ? "/api/timetable?semesterId=" + encodeURIComponent(semesterId) + "&cached=1" : "/api/timetable").then(receiveSnapshot, function () { showFatal(null); });
  }
  function start(data) {
    state.data = data;
    state.data.unit_count = Math.min(data.unit_count || 10, 10);
    state.schoolCourses = (data.courses || []).filter(function (course) {
      return !course || !course.custom;
    }).map(function (course) {
      course.units = (course.units || []).filter(function (unit) { return Number.isInteger(unit) && unit >= 0 && unit < state.data.unit_count; });
      return course;
    }).filter(function (course) { return course.units.length > 0; });
    if (!window.KegeApi && window.KegeTimetableData) window.KegeTimetableData.rememberSnapshot(window.localStorage, state.data);
    refreshMergedCourses();
    state.originalSemesterStart = data.semester_start || null;
    state.settings = (direct ? null : state.settings) || {campus: "south", semesterStarts: {}, selectedSemesterId: null};
    state.semesters = state.semesters || [];
    state.todayIso = data.server_today || "";
    state.localDay = dayNumber(new Date());
    state.anchorDate = todayDate();
    applySemesterStart();
    state.week = boundedWeek(state.currentWeek || 1, totalWeeks());
    state.renderedWeek = state.currentWeek;
    state.selectedDay = null;
    state.weekPickerOpen = false;
    state.view = readStored(VIEW_KEY, "today") === "week" ? "week" : "today";
    var poem = POEMS[Math.floor(Math.random() * POEMS.length)];
    $("poem").textContent = "今日一句：" + poem[0] + " —— " + poem[1];
    var preview = data.demo === true && !window.KegeApi;
    $("exam-entry").hidden = !(preview || vpsExams || direct) || !examView;
    $("grade-entry").hidden = !(preview || direct) || !gradeView;
    if ($(state.section + "-entry").hidden) showSection("course", false);
    setPage("app"); render();
    Promise.all([api("/api/settings", null, "GET"), api("/api/semesters", null, "GET")]).then(function (results) {
      if (state.data !== data || results[0].status !== 200 || results[1].status !== 200) return;
      state.settings = results[0].body || state.settings;
      state.semesters = results[1].body && Array.isArray(results[1].body.semesters) ? results[1].body.semesters : [];
      var selected = state.settings.selectedSemesterId;
      if (selected && selected !== data.semesterId && state.semesters.some(function (item) { return item.id === selected; })) {
        api("/api/timetable?semesterId=" + encodeURIComponent(selected) + "&cached=1", null, "GET").then(function (result) {
          if (result.status === 200) start(result.body);
          else { state.settings.selectedSemesterId = null; updateSemesterStart(); render(); }
        });
      } else { updateSemesterStart(); render(); }
    }).catch(function () { /* 设置和学期列表离线不可用时，仍展示当前内存课表。 */ });
  }
  function refreshMergedCourses() {
    if (!state.data) return;
    var custom = window.KegeTimetableData && typeof window.KegeTimetableData.loadCustomCourses === "function"
      ? window.KegeTimetableData.loadCustomCourses(window.localStorage, currentSemesterKey(), state.data.unit_count)
      : [];
    state.data.courses = state.schoolCourses.concat(custom);
  }
  function currentSemesterKey() {
    if (!state.data) return "__preview__";
    var id = state.data.semesterId != null ? state.data.semesterId : state.data.semester_id;
    return typeof id === "string" && id ? id : "__preview__";
  }
  function applySemesterStart() {
    var key = currentSemesterKey();
    var starts = state.settings && state.settings.semesterStarts || {};
    var saved = starts[key];
    if (direct) {
      // 直连接口已区分手改、校方日期与估算；不要把生效日期反写到设置。
      state.currentWeek = effectiveWeek();
      return;
    }
    state.data.semester_start = saved || state.originalSemesterStart || null;
    state.currentWeek = state.data.semester_start ? weekOf(parseDate(state.data.server_today || new Date().toISOString().slice(0, 10)), state.data.semester_start) :
      (typeof state.data.current_week === "number" ? state.data.current_week : null);
  }
  function updateSemesterStart() {
    applySemesterStart();
    state.anchorDate = todayDate();
    state.week = boundedWeek(state.currentWeek || 1, totalWeeks());
    state.renderedWeek = state.currentWeek;
  }
  function courseButton(course, cls, week) {
    var button = node("button", cls);
    button.type = "button";
    button.setAttribute("data-tone", String(hueOf(course.name)));
    button.setAttribute("aria-label", (cls === "next-course" ? "下一次上课，" : "") + "周" + WEEKDAYS[course.day] + " 第" + unitText(course) + "节 " + course.name + "，" + (course.room || "教室待定"));
    button.addEventListener("click", function () { openSheet(course, week, button); });
    return button;
  }
  function toMinutes(hhmm) {
    var parts = String(hhmm || "").split(":");
    return parts.length === 2 ? Number(parts[0]) * 60 + Number(parts[1]) : 0;
  }
  function untilText(targetHHMM, nowHHMM) {
    var diff = toMinutes(targetHHMM) - toMinutes(nowHHMM);
    if (diff <= 0) return "即将开始";
    if (diff < 60) return diff + " 分钟后";
    var hours = Math.floor(diff / 60), mins = diff % 60;
    return hours + " 小时" + (mins ? " " + mins + " 分" : "") + "后";
  }
  function remainingText(endHHMM, nowHHMM) {
    var diff = toMinutes(endHHMM) - toMinutes(nowHHMM);
    if (diff <= 0) return "";
    if (diff < 60) return "还有 " + diff + " 分钟下课";
    var hours = Math.floor(diff / 60), mins = diff % 60;
    return "还有 " + hours + " 小时" + (mins ? " " + mins + " 分" : "") + "下课";
  }
  function beijingClock() {
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(11, 16);
  }
  function shiftDateDays(date, offset) {
    var next = new Date(date.getTime());
    if (direct) next.setUTCDate(next.getUTCDate() + offset);
    else next.setDate(next.getDate() + offset);
    return next;
  }
  function renderToday() {
    var realDate = todayDate(), realDay = weekdayIndex(realDate), week = effectiveWeek();
    var activeDay = (week !== null && state.selectedDay !== null) ? state.selectedDay : realDay;
    var isActualToday = activeDay === realDay;
    var shownDate = shiftDateDays(realDate, activeDay - realDay);
    var courses = week !== null ? coursesOn(activeDay, week) : [];
    var monthNum = (direct ? shownDate.getUTCMonth() : shownDate.getMonth()) + 1;
    var dayNum = direct ? shownDate.getUTCDate() : shownDate.getDate();
    $("today-date").textContent = monthNum + "月" + dayNum + "日 星期" + WEEKDAYS[activeDay] + (week !== null ? " · 第 " + week + " 周" : "");
    $("today-title").textContent = week === null ? "本学期课表已准备好" : isActualToday
      ? (courses.length ? "今天 " + courses.length + " 门课" : realDay >= 5 ? "周末，好好休息" : "今天没有课")
      : (courses.length ? "星期" + WEEKDAYS[activeDay] + " " + courses.length + " 门课" : "星期" + WEEKDAYS[activeDay] + " 没有排课");

    var dayStrip = $("day-strip");
    if (dayStrip) {
      dayStrip.textContent = "";
      if (week === null) {
        dayStrip.hidden = true;
      } else {
        for (var d = 0; d < 7; d++) {
          (function (dayIdx) {
            var dt = shiftDateDays(realDate, dayIdx - realDay);
            var btn = node("button", "day-pill" + (dayIdx === realDay ? " is-today" : ""));
            btn.type = "button";
            btn.setAttribute("aria-pressed", String(dayIdx === activeDay));
            btn.setAttribute("aria-label", "星期" + WEEKDAYS[dayIdx]);
            btn.appendChild(node("span", "day-wd", WEEKDAYS[dayIdx]));
            btn.appendChild(node("span", "day-num", String(direct ? dt.getUTCDate() : dt.getDate())));
            var dots = node("span", "day-dots");
            coursesOn(dayIdx, week).slice(0, 4).forEach(function (item) {
              var dot = document.createElement("i");
              dot.setAttribute("data-tone", String(hueOf(item.name)));
              dots.appendChild(dot);
            });
            btn.appendChild(dots);
            btn.addEventListener("click", function () {
              state.selectedDay = dayIdx === realDay ? null : dayIdx;
              renderToday();
            });
            dayStrip.appendChild(btn);
          })(d);
        }
        dayStrip.hidden = false;
      }
    }

    var hero = $("today-hero");
    if (hero) { hero.textContent = ""; hero.hidden = true; }
    state.refreshTodayHero = null;
    var list = $("today-list"); list.textContent = "";
    if (week === null) {
      list.appendChild(node("p", "notice", direct && state.data.semester_start
        ? "还未到本学期第一周（" + state.data.semester_start + "），可先查看整周课表。"
        : "尚未配置本学期第一周日期，暂时无法按教学周过滤。")); return;
    }
    if (!courses.length) {
      var empty = node("div", "empty-card");
      empty.appendChild(node("p", "empty-title", !coursesInWeek(week).length ? "第 " + week + " 周整周无常规课，多为集中实践周或假期" : activeDay >= 5 ? "周末没有安排课程" : "这一天没有排课"));
      var next = nextCourse(activeDay, week);
      var block = next ? courseButton(next.course, "next-course", next.week) : node("div", "next-course");
      block.appendChild(node("span", "next-label", "下一次上课"));
      block.appendChild(node("span", null, next ? (isActualToday && next.offset === 1 ? "明天" : "周" + WEEKDAYS[next.course.day]) + " · 第 " + unitText(next.course) + " 节 · " + next.course.name + " · " + (next.course.room || "教室待定") : "接下来一周无课，集中实践周，不上常规课"));
      empty.appendChild(block); list.appendChild(empty); return;
    }
    var campus = state.settings && state.settings.campus || "south";
    var entries = [];
    courses.forEach(function (course) {
      var card = courseButton(course, "course", week);
      var time = node("span", "course-time");
      var timeStart = node("strong", "course-start", unitText(course) + "节");
      var timeEnd = node("span", "course-end");
      timeEnd.hidden = true;
      var timeUnit = node("span", "course-unit");
      timeUnit.hidden = true;
      time.appendChild(timeStart);
      time.appendChild(timeEnd);
      time.appendChild(timeUnit);

      var body = node("span", "course-body");
      body.appendChild(node("span", "course-name", course.name));
      var meta = node("span", "course-meta");
      var room = node("span", "course-room"); room.appendChild(icon("pin")); room.appendChild(node("span", null, course.room || "教室待定")); meta.appendChild(room);
      meta.appendChild(node("span", "course-teacher", course.teachers || (course.custom ? "自添课程" : "教师待定")));
      if (course.custom) meta.appendChild(node("span", "course-custom-tag", "自添"));
      body.appendChild(meta);

      var side = node("span", "course-side");
      var live = node("span", "course-live-label", "正在上课"); live.hidden = true;
      var stateTag = node("span", "course-state-tag"); stateTag.hidden = true;
      side.appendChild(live);
      side.appendChild(stateTag);

      card.appendChild(time); card.appendChild(body); card.appendChild(side); list.appendChild(card);
      if (isActualToday) markCourseTime(card, course, week);
      entries.push({course: course, card: card, timeStart: timeStart, timeEnd: timeEnd, timeUnit: timeUnit, stateTag: stateTag, start: "", end: ""});
    });

    function syncHeroAndTimeline() {
      if (!list.isConnected) return;
      var oldDivider = list.querySelector(".now-divider");
      if (oldDivider) oldDivider.remove();
      var ready = entries.every(function (entry) { return Boolean(entry.start && entry.end); });
      if (!ready) return;
      var demoMode = Boolean(state.data && state.data.demo);
      var clock = beijingClock();
      var focus = null, hasPast = false, firstUpcoming = null;
      entries.forEach(function (entry, index) {
        var st = "later";
        if (!isActualToday) {
          st = "later";
        } else if (demoMode) {
          st = index === 0 ? "next" : "later";
        } else if (clock >= entry.end) {
          st = "done"; hasPast = true;
        } else if (clock >= entry.start) {
          st = "live";
        } else if (!firstUpcoming) {
          firstUpcoming = entry;
        }
        if (isActualToday && st === "live" && !focus) focus = {entry: entry, state: "live"};
        entry._state = st;
      });
      if (isActualToday && !demoMode && !focus && firstUpcoming) {
        firstUpcoming._state = "next";
        focus = {entry: firstUpcoming, state: "next"};
      } else if (isActualToday && demoMode && entries[0]) {
        focus = {entry: entries[0], state: "next"};
      }
      entries.forEach(function (entry) {
        var st = entry._state;
        entry.card.classList.toggle("is-next", st === "next");
        if (demoMode || !isActualToday) {
          entry.card.classList.toggle("is-past", false);
          entry.card.classList.toggle("is-live", false);
        }
        if (st === "live") {
          entry.stateTag.hidden = true;
        } else {
          entry.stateTag.textContent = st === "next" ? "下一节" : st === "done" ? "已结束" : "待上课";
          entry.stateTag.dataset.state = st;
          entry.stateTag.hidden = false;
        }
      });
      if (isActualToday && !demoMode && hasPast && firstUpcoming) {
        var divider = node("div", "now-divider");
        divider.setAttribute("role", "status");
        var dot = document.createElement("i");
        dot.className = "now-dot";
        dot.setAttribute("aria-hidden", "true");
        divider.appendChild(dot);
        divider.appendChild(node("span", "now-divider-label", "现在 " + clock));
        if (focus && focus.state === "next") {
          divider.appendChild(node("span", "now-divider-meta", "距下一节 " + untilText(focus.entry.start, clock)));
        }
        list.insertBefore(divider, firstUpcoming.card);
      }
      if (!hero) return;
      hero.textContent = "";
      if (!isActualToday || !focus) { hero.hidden = true; return; }
      var fc = focus.entry.course;
      var btn = node("button", "next-hero");
      btn.type = "button";
      btn.setAttribute("data-tone", String(hueOf(fc.name)));
      btn.setAttribute("data-state", focus.state);

      var top = node("span", "next-hero-top");
      top.appendChild(node("span", "next-hero-clock", focus.entry.start));
      var statusWrap = node("span", "next-hero-status");
      var badgeText = focus.state === "live"
        ? ("正在上课" + (remainingText(focus.entry.end, clock) ? " · " + remainingText(focus.entry.end, clock) : ""))
        : (demoMode ? "下一节预览" : "下一节 · " + untilText(focus.entry.start, clock));
      var badge = node("span", "next-hero-badge");
      var hDot = document.createElement("i");
      hDot.className = "hero-dot";
      hDot.setAttribute("aria-hidden", "true");
      badge.appendChild(hDot);
      badge.appendChild(document.createTextNode(badgeText));
      statusWrap.appendChild(badge);
      statusWrap.appendChild(node("span", "next-hero-slot", unitText(fc) + " 节 · " + focus.entry.start + "–" + focus.entry.end));
      top.appendChild(statusWrap);

      var bodyWrap = node("span", "next-hero-body");
      bodyWrap.appendChild(node("span", "next-hero-title", fc.name));
      var meta = node("span", "next-hero-meta");
      var roomTag = node("span", "next-hero-room");
      roomTag.appendChild(icon("pin"));
      roomTag.appendChild(node("span", null, fc.room || "教室待定"));
      meta.appendChild(roomTag);
      meta.appendChild(node("span", "next-hero-teacher", fc.teachers || (fc.custom ? "自添课程" : "教师待定")));
      bodyWrap.appendChild(meta);

      btn.appendChild(top);
      btn.appendChild(bodyWrap);
      btn.addEventListener("click", function () { openSheet(fc, week, btn); });
      hero.appendChild(btn);
      hero.hidden = false;
    }

    if (window.KegePeriods) {
      state.refreshTodayHero = syncHeroAndTimeline;
      Promise.all(entries.map(function (entry) {
        if (!entry.course.units.length) return Promise.resolve();
        var firstU = Math.min.apply(null, entry.course.units);
        var lastU = Math.max.apply(null, entry.course.units);
        return Promise.all([
          window.KegePeriods.getPeriod(campus, firstU),
          lastU === firstU ? Promise.resolve(null) : window.KegePeriods.getPeriod(campus, lastU)
        ]).then(function (pair) {
          var pStart = pair[0], pEnd = pair[1] || pair[0];
          if (pStart && pStart.start && pEnd && pEnd.end) {
            entry.start = pStart.start;
            entry.end = pEnd.end;
            entry.timeStart.textContent = entry.start;
            entry.timeEnd.textContent = entry.end;
            entry.timeEnd.hidden = false;
            entry.timeUnit.textContent = unitText(entry.course) + "节";
            entry.timeUnit.hidden = false;
          }
        });
      })).then(syncHeroAndTimeline).catch(function () {});
    }
  }
  function markCourseTime(button, course, week) {
    if (!state.courseTimes.has(button)) state.courseTimes.set(button, [button, course, week]);
    function setTimeState(past, live) {
      button.classList.toggle("is-past", past);
      button.classList.toggle("is-live", live);
      if (live) button.setAttribute("aria-current", "time");
      else button.removeAttribute("aria-current");
      var tag = button.querySelector(".course-live-label");
      if (tag) tag.hidden = !live;
    }
    var current = effectiveWeek();
    var today = weekdayIndex(todayDate());
    if (week !== current || course.day !== today || state.data.demo || !window.KegePeriods) {
      setTimeState(current !== null && (week < current || (week === current && course.day < today)), false);
      return;
    }
    var campus = state.settings && state.settings.campus || "south";
    Promise.all(course.units.map(function (unit) { return window.KegePeriods.getPeriod(campus, unit); })).then(function (periods) {
      var available = periods.filter(Boolean);
      if (!available.length) return;
      var clock = new Date(Date.now() + 8 * 3600000).toISOString().slice(11, 16);
      setTimeState(available.every(function (period) { return clock >= period.end; }),
        available.some(function (period) { return clock >= period.start && clock < period.end; }));
    }).catch(function () { /* 作息表不可用时不标注上课状态。 */ });
  }
  function updateCurrentUnit(rowhead, period, week) {
    var clock = new Date(Date.now() + 8 * 3600000).toISOString().slice(11, 16);
    var live = week === effectiveWeek() && !state.data.demo && clock >= period.start && clock < period.end;
    rowhead.classList.toggle("is-current-unit", live);
    if (live) rowhead.setAttribute("aria-current", "time");
    else rowhead.removeAttribute("aria-current");
    var mark = rowhead.querySelector(".current-unit-mark");
    if (!mark) {
      mark = node("span", "current-unit-mark", "▸"); mark.setAttribute("aria-hidden", "true");
      rowhead.appendChild(mark);
    }
    mark.hidden = !live;
  }
  function setWeekPicker(open) {
    state.weekPickerOpen = Boolean(open);
    var picker = $("week-picker"), label = $("week-label");
    if (picker) picker.hidden = !state.weekPickerOpen;
    if (label) label.setAttribute("aria-expanded", String(state.weekPickerOpen));
  }
  function renderWeek() {
    var week = state.week, current = effectiveWeek(), maxW = totalWeeks();
    var dates = weekDates(week, state.data.semester_start, todayDate(), effectiveWeek());
    $("week-prev").disabled = week <= 1;
    $("week-next").disabled = week >= maxW;
    $("week-label").textContent = "";
    $("week-label").appendChild(node("span", "week-number", "第 " + week + " 周"));
    if (dates) $("week-label").appendChild(node("span", "week-range", " " + dates[0] + "–" + dates[6]));
    if (week === current) $("week-label").appendChild(node("span", "week-badge", "本周"));
    var caret = node("span", "week-caret", "▾");
    caret.setAttribute("aria-hidden", "true");
    $("week-label").appendChild(caret);
    $("week-reset").hidden = week === current || current === null;
    $("week-label").disabled = maxW <= 1;
    var picker = $("week-picker"), grid = $("week-picker-grid");
    if (picker && grid) {
      grid.textContent = "";
      for (var w = 1; w <= maxW; w++) {
        (function (wk) {
          var btn = node("button", wk === current ? "is-current" : "", wk + "周");
          btn.type = "button";
          if (wk === week) btn.setAttribute("aria-current", "true");
          btn.addEventListener("click", function () {
            setWeekPicker(false);
            changeWeek(wk);
          });
          grid.appendChild(btn);
        })(w);
      }
      setWeekPicker(state.weekPickerOpen && maxW > 1);
    }
    var courses = coursesInWeek(week), days = {}, rooms = Object.create(null), loads = [0,0,0,0,0,0,0];
    courses.forEach(function (c) { days[c.day] = true; loads[c.day] += c.units.length; if (c.room) rooms[c.room] = (rooms[c.room] || 0) + 1; });
    var common = Object.keys(rooms).sort(function (a,b) { return rooms[b] - rooms[a]; })[0] || "—";
    $("week-summary").textContent = courses.length ? courses.length + " 次课 · " + Object.keys(days).length + " 天 · 常在 " + common : "这周没有常规课";
    var dayCount = 7;
    var table = $("grid"); table.textContent = ""; state.unitTimes.clear();
    table.classList.toggle("has-weekend", dayCount > 5);
    table.appendChild(node("caption", "sr-only", "第 " + week + " 周课表"));
    var colgroup = node("colgroup"); colgroup.appendChild(node("col", "unit-col"));
    for (var c = 0; c < dayCount; c++) colgroup.appendChild(node("col", c >= 5 ? "weekend-column" : ""));
    table.appendChild(colgroup);
    var head = node("thead"), header = node("tr"), corner = node("th", null, "节");
    corner.setAttribute("scope", "col"); header.appendChild(corner);
    var today = weekdayIndex(todayDate());
    for (var day = 0; day < dayCount; day++) {
      var th = node("th", (week === current && day === today ? "is-today " : "") + (day >= 5 ? "weekend-column" : "")); th.setAttribute("scope", "col");
      var isToday = week === current && day === today;
      if (isToday) th.setAttribute("aria-current", "date");
      th.appendChild(node("span", null, isToday ? "今天" : "周" + WEEKDAYS[day]));
      if (dates) th.appendChild(node("span", "grid-date", dates[day]));
      th.appendChild(node("span", "grid-load", loads[day] ? loads[day] + "节" : "—")); header.appendChild(th);
    }
    head.appendChild(header); table.appendChild(head);
    var matrix = [];
    for (day = 0; day < dayCount; day++) matrix[day] = [];
    courses.forEach(function (course) { course.units.forEach(function (unit) { matrix[course.day][unit] = course; }); });
    var tbody = node("tbody");
    for (let unit = 0; unit < state.data.unit_count; unit++) {
      var tr = node("tr", [1,3,5,7].indexOf(unit) !== -1 ? "unit-divider" : "");
      let rowhead = node("th", null, String(unit + 1)); rowhead.setAttribute("scope", "row");
      if (window.KegePeriods && state.settings) {
        var campus = state.settings.campus || "south";
        window.KegePeriods.getPeriod(campus, unit).then(function (period) {
          if (!period || !period.start) return;
          var label = "第" + (unit + 1) + "节 · " + period.label + " " + period.start + "–" + period.end;
          rowhead.title = label; rowhead.setAttribute("aria-label", label);
          if (rowhead.isConnected) state.unitTimes.set(rowhead, [rowhead, period, week]);
          updateCurrentUnit(rowhead, period, week);
        });
      }
      tr.appendChild(rowhead);
      for (day = 0; day < dayCount; day++) {
        var course = matrix[day][unit];
        if (course && unit > 0 && matrix[day][unit - 1] === course) continue;
        var td = node("td", (week === current && day === today ? "is-today " : "") + (day >= 5 ? "weekend-column" : ""));
        if (course) {
          var span = 1;
          while (unit + span < state.data.unit_count && matrix[day][unit + span] === course) span++;
          td.rowSpan = span;
          var block = courseButton(course, "grid-course" + (span === 1 ? " single" : ""), week);
          markCourseTime(block, course, week);
          block.dataset.span = String(span);
          block.appendChild(node("span", "grid-name", course.name)); block.appendChild(node("span", "grid-room", course.room || "教室待定")); td.appendChild(block);
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody); renderGridHint();
  }
  function renderGridHint() {
    var box = $("grid-scroll");
    $("grid-hint").hidden = !$("grid").classList.contains("has-weekend") || box.scrollWidth <= box.clientWidth + 1;
  }
  function exportCalendar(button) {
    button.disabled = true;
    var footer = $("footer");
    var oldStatus = footer.querySelector(".calendar-status");
    if (oldStatus) oldStatus.remove();
    var semesterId = currentSemesterKey();
    var settings = state.settings || {};
    var semesterStart = (settings.semesterStarts || {})[semesterId] || state.data.semester_start || state.originalSemesterStart;
    var campus = settings.campus === "north" ? "north" : "south";
    Promise.resolve().then(function () {
      if (!window.KegeCalendarExport || typeof window.KegeCalendarExport.generateIcs !== "function") {
        throw new Error("日历导出模块尚未加载");
      }
      return window.KegeCalendarExport.generateIcs(state.data, {
        semesterId: semesterId, semesterStart: semesterStart, campus: campus, now: new Date()
      });
    }).then(function (ics) {
      return api("/api/calendar/export", {ics: ics}, "POST");
    }).then(function (result) {
      if (!result || result.status !== 200) throw new Error(result && result.body && result.body.error || "导出失败");
      var message = result.body && result.body.shared ? "已生成日历文件" : "日历文件已下载";
      var status = node("span", "calendar-status", message);
      status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite"); footer.appendChild(status);
    }).catch(function (error) {
      var status = node("span", "calendar-status warning", error && error.message || "日历导出失败");
      status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite"); footer.appendChild(status);
    }).then(function () { button.disabled = false; });
  }

  function renderFooter() {
    var footer = $("footer"); footer.textContent = "";
    if (state.data.demo) {
      footer.appendChild(node("span", null, "虚构课表 · 非实际排课"));
      return;
    }
    var status;
    if (direct && state.data.updated_at) {
      var updated = new Date(state.data.updated_at);
      var old = directCalendar.todayInBeijing(updated) !== directCalendar.todayInBeijing(new Date());
      status = {warning: old || state.data.stale, label: (state.data.stale ? "正在显示本机缓存 · 上次更新：" : "课表更新于 ") +
        formatBeijingTime(updated) + (old ? "（非今日）" : "")};
    } else status = window.KegeTimetableData.snapshotStatus(state.data, todayDate());
    footer.appendChild(node("span", status.warning ? "warning" : "", status.label));
    var week = effectiveWeek(); footer.appendChild(node("span", null, week !== null ? "本学期第 " + week + " 周" : state.data.semester_start ? "尚未开学" : "未配置开学日期"));
    if (!direct && state.todayIso && dayNumber(new Date()) !== dayNumber(todayDate())) {
      var date = todayDate();
      var iso = date.getFullYear() + "-" + ("0" + (date.getMonth() + 1)).slice(-2) + "-" + ("0" + date.getDate()).slice(-2);
      footer.appendChild(node("span", "warning", "本机日期与服务器不一致（服务器 " + iso + "）"));
    }
  }
  function formatBeijingTime(date) {
    return new Intl.DateTimeFormat("zh-CN", {timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short", hourCycle: "h23"}).format(date);
  }
  function renderDrawingTitle() {
    $("drawing-term").textContent = state.data.semesterLabel || state.data.semester || state.data.semesterId || "未提供";
    var updated = state.data.updated_ts ? formatBeijingTime(new Date(state.data.updated_ts * 1000)) : "";
    $("drawing-date").textContent = updated || "未提供";
    $("account-summary").textContent = direct && !state.data.demo && updated ?
      "课表上次同步：" + updated : "重新登录、退出登录并清除";
  }
  function currentMenu() {
    if (state.section === "course" || direct && (state.section === "exam" || state.section === "grade")) {
      return $(state.section + "-menu");
    }
    return null;
  }
  function closeMenu(restore) {
    var menu = currentMenu();
    if (!menu || menu.hidden) return false;
    menu.hidden = true;
    $("more-options").setAttribute("aria-expanded", "false");
    if (restore) $("more-options").focus();
    return true;
  }
  function menuItems(menu) {
    return Array.from(menu.querySelectorAll('[role="menuitem"]')).filter(function (item) {
      return !item.hidden && !item.disabled;
    });
  }
  function openMenu(last) {
    var menu = currentMenu();
    if (!menu) return;
    if (state.section === "course") $("menu-week").disabled = effectiveWeek() === null;
    menu.hidden = false;
    $("more-options").setAttribute("aria-expanded", "true");
    var items = menuItems(menu);
    // 同步期间所有菜单项都可能禁用；菜单本身仍可获焦并响应 Esc。
    (items[last ? items.length - 1 : 0] || menu).focus();
  }
  var settingsRow = null;
  function openSettingsSubpage(row) {
    settingsRow = row;
    var panel = $(row.dataset.settingsTarget);
    var title = panel.getAttribute("aria-labelledby");
    $("settings-overview").hidden = true;
    panel.hidden = false;
    $("settings-page").setAttribute("aria-labelledby", title);
    window.scrollTo(0, 0);
    $(title).focus({preventScroll: true});
  }
  function resetSettingsSubpage(focusRow) {
    if (!settingsRow) return false;
    var row = settingsRow;
    settingsRow = null;
    $(row.dataset.settingsTarget).hidden = true;
    $("settings-overview").hidden = false;
    $("settings-page").setAttribute("aria-labelledby", "settings-title");
    if (focusRow) row.focus();
    return true;
  }
  function bindThemeOptions() {
    var LEGACY = {blueprint: "drafting", amber: "timetable", aurora: "deepseek"};
    var themeOptions = Array.from($("theme-options").querySelectorAll('[role="radio"]'));
    var schemeOptions = $("scheme-options") ? Array.from($("scheme-options").querySelectorAll('[role="radio"]')) : [];
    var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    var nativeSystemDark = null;
    var savedTheme = readStored("kege.theme", "colorgrid");
    var mappedTheme = LEGACY[savedTheme] || savedTheme;
    var activeTheme = themeOptions.some(function (item) { return item.dataset.theme === mappedTheme; }) ? mappedTheme : "colorgrid";
    var savedScheme = readStored("kege.scheme", "system");
    var activeScheme = schemeOptions.some(function (item) { return item.dataset.scheme === savedScheme; }) ? savedScheme : "system";
    if (savedTheme !== activeTheme && readStored("kege.theme", "") !== "") writeStored("kege.theme", activeTheme);

    function systemIsDark() {
      if (nativeSystemDark !== null) return nativeSystemDark;
      try {
        if (window.KegeSystemTheme && typeof window.KegeSystemTheme.isSystemDark === "function") {
          return Boolean(window.KegeSystemTheme.isSystemDark());
        }
      } catch (_) {}
      return Boolean(mq && mq.matches);
    }
    function resolvedScheme(pref) {
      return pref === "dark" || (pref === "system" && systemIsDark()) ? "dark" : "light";
    }
    function apply(persist) {
      var root = document.documentElement;
      var resolved = resolvedScheme(activeScheme);
      root.dataset.theme = activeTheme;
      root.dataset.scheme = resolved;
      var themeOpt = null, schemeOpt = null;
      themeOptions.forEach(function (item) {
        var on = item.dataset.theme === activeTheme;
        if (on) themeOpt = item;
        item.setAttribute("aria-checked", String(on));
        item.tabIndex = on ? 0 : -1;
      });
      schemeOptions.forEach(function (item) {
        var on = item.dataset.scheme === activeScheme;
        if (on) schemeOpt = item;
        item.setAttribute("aria-checked", String(on));
        item.tabIndex = on ? 0 : -1;
      });
      var label = (themeOpt ? themeOpt.textContent.trim() : "") + (schemeOpt ? " · " + schemeOpt.textContent.trim() : "");
      $("theme-summary").textContent = label;
      var bgHex = getComputedStyle(root).getPropertyValue("--bg").trim() || (resolved === "dark" ? "#0F1217" : "#F6F7F9");
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = bgHex;
      try {
        if (window.KegeSystemTheme && typeof window.KegeSystemTheme.syncSystemBars === "function") {
          window.KegeSystemTheme.syncSystemBars(bgHex, resolved === "dark");
        }
      } catch (_) {}
      if (persist) {
        writeStored("kege.theme", activeTheme);
        writeStored("kege.scheme", activeScheme);
      }
    }
    window.KegeOnSystemSchemeChange = function (isDark) {
      nativeSystemDark = Boolean(isDark);
      if (activeScheme === "system") apply(false);
    };
    function bindGroup(options, onSelect) {
      options.forEach(function (option, index) {
        option.addEventListener("click", function () { onSelect(option); });
        option.addEventListener("keydown", function (event) {
          var offset = {ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1}[event.key];
          if (!offset) return;
          event.preventDefault();
          var next = options[(index + offset + options.length) % options.length];
          onSelect(next); next.focus();
        });
      });
    }
    apply(false);
    bindGroup(themeOptions, function (option) { activeTheme = option.dataset.theme; apply(true); });
    bindGroup(schemeOptions, function (option) { activeScheme = option.dataset.scheme; apply(true); });
    if (mq) {
      var onMediaChange = function () { if (activeScheme === "system") apply(false); };
      if (typeof mq.addEventListener === "function") mq.addEventListener("change", onMediaChange);
      else if (typeof mq.addListener === "function") mq.addListener(onMediaChange);
    }
  }
  function staleSyncDays(updatedAt) {
    if (!directCalendar || !updatedAt) return 0;
    var parsed = Date.parse(updatedAt);
    if (!Number.isFinite(parsed)) return 0;
    var updatedDay = directCalendar.todayInBeijing(new Date(parsed));
    var todayDay = directCalendar.todayInBeijing(new Date());
    var diff = Date.parse(todayDay + "T00:00:00Z") - Date.parse(updatedDay + "T00:00:00Z");
    return Number.isFinite(diff) && diff > 0 ? Math.floor(diff / 86400000) : 0;
  }
  function renderStaleSyncBanner() {
    var banner = $("stale-sync-banner");
    if (!banner) return;
    var days = direct && state.section === "course" && state.data && !state.data.demo ? staleSyncDays(state.data.updated_at) : 0;
    var show = days >= 3;
    banner.hidden = !show;
    if (!show) return;
    var message = "已 " + days + " 天没有更新数据，建议前往我的页面重新登录获取数据";
    var text = $("stale-sync-text");
    if (text && text.textContent !== message) text.textContent = message;
  }
  function renderSemesterEstimate() {
    var show = state.section === "course" && state.data && state.data.semester_start_source === "estimate";
    $("semester-estimate").hidden = !show;
    $("semester-adjustments").hidden = !show;
    if (!show) { $("semester-adjust-error").hidden = true; return; }
    var message = "起始日按 " + (state.data.semester_start_anchor === "03-01" ? "3" : "9") + " 月 1 日估算";
    var text = $("semester-estimate-text");
    if (text.textContent !== message) text.textContent = message;
  }
  function shiftSemesterStart(days) {
    if (!direct || state.estimateSaving || !state.data || state.data.semester_start_source !== "estimate") return;
    var data = state.data, key = currentSemesterKey();
    var start = directCalendar.shiftIsoDate(data.semester_start, days);
    var buttons = [$("semester-minus"), $("semester-plus")];
    state.estimateSaving = true;
    buttons.forEach(function (button) { button.disabled = true; });
    $("semester-adjust-error").hidden = true;
    api("/api/settings", null, "GET").then(function (result) {
      if (result.status !== 200 || state.data !== data) throw new Error();
      var starts = Object.assign({}, result.body.semesterStarts);
      starts[key] = start;
      return api("/api/settings", {semesterStarts: starts}, "POST");
    }).then(function (result) {
      if (result.status !== 200) throw new Error();
      if (state.data !== data) return;
      state.settings = result.body;
      data.semester_start = start;
      data.semester_start_source = "user";
      data.semester_start_anchor = null;
      updateSemesterStart(); render();
      if (state.section === "course") $("more-options").focus();
    }).catch(function () {
      if (state.data === data && !$("semester-adjustments").hidden) $("semester-adjust-error").hidden = false;
    }).finally(function () {
      state.estimateSaving = false;
      buttons.forEach(function (button) { button.disabled = false; });
    });
  }
  function openSettings() {
    var request = ++state.settingsRequest;
    var profile = $("profile-preview");
    if (profile) profile.open = false;
    $("settings-error").hidden = true;
    $("settings-error").textContent = "";
    $("campus-select").disabled = true;
    $("semester-select").disabled = true;
    $("semester-start").disabled = true;
    $("settings-save").disabled = true;
    Promise.all([api("/api/settings", null, "GET"), api("/api/semesters", null, "GET")]).then(function (results) {
      if (request !== state.settingsRequest) return;
      var result = results[0], semesterResult = results[1];
      if (result.status !== 200 || !result.body || ["south", "north"].indexOf(result.body.campus) < 0 || semesterResult.status !== 200) {
        throw new Error(result.body && result.body.error || "设置读取失败");
      }
      state.settings = result.body;
      state.semesters = semesterResult.body && Array.isArray(semesterResult.body.semesters) ? semesterResult.body.semesters : [];
      var select = $("semester-select"); select.textContent = "";
      if (!state.semesters.length) {
        var empty = node("option", null, "暂无本地学期记录"); empty.value = ""; select.appendChild(empty); select.disabled = true;
      } else {
        state.semesters.forEach(function (semester) {
          var option = node("option", null, semester.label); option.value = semester.id; select.appendChild(option);
        });
        var selected = state.settings.selectedSemesterId || currentSemesterKey();
        if (!state.semesters.some(function (item) { return item.id === selected; })) selected = state.semesters[0].id;
        select.value = selected; select.disabled = false;
      }
      $("campus-select").value = result.body.campus;
      $("campus-select").disabled = false;
      if (typeof window.KegeSyncPickers === "function") window.KegeSyncPickers();
      readSemesterStart(select.disabled ? currentSemesterKey() : select.value);
    }).catch(function (error) {
      if (request !== state.settingsRequest) return;
      var message = "设置读取失败，请稍后重试";
      $("settings-error").textContent = message;
      $("settings-error").hidden = false;
    });
  }
  function readSemesterStart(key) {
    var input = $("semester-start"), save = $("settings-save");
    var request = ++state.settingsRequest;
    input.disabled = save.disabled = true;
    $("settings-error").hidden = true;
    function fill(value) {
      input.value = state.semesterStartBaseline = value || "";
      input.disabled = save.disabled = false;
      if (typeof window.KegeSyncPickers === "function") window.KegeSyncPickers();
    }
    if (key === currentSemesterKey()) { fill(state.data.semester_start); return; }
    if (!direct) { fill((state.settings.semesterStarts || {})[key]); return; }
    // 只读取已缓存的学期；显示该学期的生效日期，不把估算写到用户设置。
    api("/api/timetable?semesterId=" + encodeURIComponent(key) + "&cached=1", null, "GET").then(function (result) {
      if (request !== state.settingsRequest) return;
      if (result.status === 200) fill(result.body.semester_start);
      else throw new Error();
    }).catch(function () {
      if (request !== state.settingsRequest) return;
      var error = $("settings-error");
      error.textContent = "未能读取该学期的本机课表。";
      error.hidden = false;
    });
  }
  var sections = {course: "course-layout", exam: "exam-page", grade: "grade-page", settings: "settings-page"};
  function showSection(section, focus) {
    if ($(section + "-entry").hidden) return false;
    if (state.section === section) {
      if (section !== "settings" || !resetSettingsSubpage(false)) return false;
      if (focus) {
        window.scrollTo(0, 0);
        $("settings-title").focus({preventScroll: true});
      }
      return true;
    }
    if (state.section === "settings") resetSettingsSubpage(false);
    if (state.section === "course") { state.courseScroll = window.scrollY; setWeekPicker(false); }
    if (state.section === "exam") examView.leave();
    if (state.section === "grade") gradeView.leave();
    closeMenu(false);
    state.section = section;
    Object.keys(sections).forEach(function (name) {
      $(sections[name]).hidden = name !== section;
      var button = $(name + "-entry");
      if (name === section) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    $("footer").hidden = section !== "course";
    renderTabs();
    if (focus) {
      window.scrollTo(0, section === "course" ? state.courseScroll : 0);
      $(section === "course" ? "course-entry" : section + "-title").focus({preventScroll: true});
    }
    if (section === "exam") examView.enter();
    if (section === "grade") gradeView.enter();
    if (section === "settings" && window.KegeRefreshProfileCard) window.KegeRefreshProfileCard();

    return true;
  }
  function saveSettings() {
    var button = $("settings-save");
    var request = state.settingsRequest;
    button.disabled = true;
    var starts = Object.assign({}, state.settings && state.settings.semesterStarts || {});
    var semesterId = $("semester-select").disabled ? null : $("semester-select").value;
    var key = semesterId || currentSemesterKey();
    var value = $("semester-start").value;
    if (!direct || value !== state.semesterStartBaseline) {
      if (value) starts[key] = value;
      else delete starts[key];
    }
    api("/api/settings", {campus: $("campus-select").value, semesterStarts: starts, selectedSemesterId: semesterId}, "POST").then(function (result) {
      if (result.status !== 200) {
        if (request !== state.settingsRequest) return;
        var error = $("settings-error");
        error.textContent = result.body && result.body.error || "校区设置保存失败";
        error.hidden = false;
        button.disabled = false;
        return;
      }
      state.settings = result.body;
      if (request === state.settingsRequest) $("timetable-settings").close();
      if (direct || (semesterId && semesterId !== currentSemesterKey())) {
        api("/api/timetable?semesterId=" + encodeURIComponent(semesterId || key) + "&cached=1", null, "GET").then(function (table) {
          if (table.status === 200) start(table.body);
        });
      } else { updateSemesterStart(); render(); }
    }).catch(function () {
      if (request !== state.settingsRequest) return;
      var error = $("settings-error");
      error.textContent = "设置保存失败，请稍后重试";
      error.hidden = false;
      button.disabled = false;
    });
  }
  function renderTabs() {
    var desktop = window.matchMedia("(min-width: 1024px)").matches;
    var detail = state.section !== "course";
    var menu = currentMenu();
    $("course-options").hidden = !menu;
    if (menu) $("more-options").setAttribute("aria-controls", menu.id);
    else $("more-options").removeAttribute("aria-controls");
    $("view-tabs").hidden = desktop || detail;
    ["today", "week"].forEach(function (view) {
      var selected = state.view === view;
      $("tab-" + view).setAttribute("aria-selected", selected ? "true" : "false");
      $("tab-" + view).tabIndex = selected ? 0 : -1;
      $("pane-" + view).hidden = !desktop && !selected;
      $("pane-" + view).setAttribute("role", desktop ? "region" : "tabpanel");
    });
    renderGridHint(); renderSemesterEstimate(); renderStaleSyncBanner();
  }
  function render() {
    state.renderedDay = dayNumber(todayDate());
    state.courseTimes.clear();
    renderToday(); renderWeek(); renderFooter(); renderTabs(); renderDrawingTitle();
  }
  function changeView(view, focus) {
    if (view !== "week") setWeekPicker(false);
    state.view = view; writeStored(VIEW_KEY, view); renderTabs();
    if (focus) $("tab-" + view).focus();
  }
  function changeWeek(week) {
    state.week = boundedWeek(week, totalWeeks()); renderWeek();
    state.courseTimes.forEach(function (_, button) { if (!button.isConnected) state.courseTimes.delete(button); });
  }
  function resetWeek() {
    if (effectiveWeek() !== null) changeWeek(effectiveWeek());
  }
  function openSheet(course, week, trigger) {
    clearTimeout(state.closing); state.trigger = trigger; state.sheetCourse = course;
    var sheet = $("sheet"); sheet.classList.remove("closing");
    $("sheet-meta").textContent = "周" + WEEKDAYS[course.day] + " · 第 " + unitText(course) + " 节";
    $("sheet-name").textContent = course.name;
    $("sheet-dialog").setAttribute("data-tone", String(hueOf(course.name)));
    var facts = $("sheet-facts"); facts.textContent = "";
    [["pin", "教室", course.room || "待定"], ["person", "教师", course.teachers || (course.custom ? "自添课程" : "—")], ["calendar", "周次", "第 " + weekText(course.weeks) + " 周（共 " + course.weeks.length + " 周）"]].forEach(function (fact) {
      var row = node("div", "fact"), term = node("dt"); term.appendChild(icon(fact[0])); term.appendChild(node("span", null, fact[1])); row.appendChild(term); row.appendChild(node("dd", null, fact[2])); facts.appendChild(row);
    });
    var meetings = meetingsOf(course, week), list = $("meeting-list"); list.textContent = "";
    $("sheet-meetings").hidden = !meetings.length;
    meetings.forEach(function (meeting) {
      var row = node("div", "meeting" + (meeting === course ? " selected" : ""));
      row.setAttribute("data-tone", String(hueOf(meeting.name)));
      row.appendChild(node("span", null, "周" + WEEKDAYS[meeting.day])); row.appendChild(node("span", null, "第 " + unitText(meeting) + " 节")); row.appendChild(node("span", null, meeting.room || "待定")); list.appendChild(row);
    });
    var customActions = $("sheet-custom-actions");
    if (customActions) customActions.hidden = !course.custom;
    sheet.hidden = false; document.body.classList.add("sheet-open");
    $("sheet-close").focus();
    $("app").setAttribute("aria-hidden", "true");
    // inert 在旧微信中可能不可用，另有 Tab 循环和 focusin 兜底。
    $("app").inert = true;
  }
  function closeSheet() {
    if ($("sheet").hidden || $("sheet").classList.contains("closing")) return;
    $("sheet").classList.add("closing");
    var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    state.closing = setTimeout(function () {
      $("sheet").hidden = true; $("sheet").classList.remove("closing");
      document.body.classList.remove("sheet-open"); $("app").inert = false; $("app").removeAttribute("aria-hidden");
      if (state.trigger && document.documentElement.contains(state.trigger)) state.trigger.focus();
    }, reduced ? 0 : 160);
  }
  function bindEvents() {
    var customDialog = $("custom-course-dialog");
    window.closeCourseDetails = function () {
      if (closeMenu(true)) return true;
      var pickerDialog = $("kege-picker-dialog");
      if (pickerDialog && pickerDialog.open) { pickerDialog.close(); return true; }
      if ($("timetable-settings").open) { $("timetable-settings").close(); return true; }
      if (customDialog && customDialog.open) { customDialog.close(); return true; }
      if (direct && !$("login").hidden && !$("login-back").hidden && !$("login-back").disabled) { $("login-back").click(); return true; }
      var notice = $("notice-dialog");
      if (notice && !notice.hidden) { $("notice-confirm").click(); return true; }
      var expired = $("session-expired-dialog");
      if (expired && !expired.hidden) { $("expired-close").click(); return true; }
      if (!$("logout-dialog").hidden) {
        $("logout-dialog").hidden = true; $("app").inert = false;
        if (state.logoutTrigger) state.logoutTrigger.focus();
        return true;
      }
      if ($("sheet").hidden) {
        if (state.section === "settings" && resetSettingsSubpage(true)) return true;
        if (state.section === "exam" && examView.closeEditor && examView.closeEditor(true)) return true;
        return showSection("course", true);
      }
      closeSheet();
      return true;
    };
    $("fatal-retry").addEventListener("click", function () { boot(); });
    var more = $("more-options"), menus = $("course-options"), settingsDialog = $("timetable-settings");
    $("menu-sync").hidden = typeof window.KegeDirectSync !== "function";
    more.addEventListener("click", function () { if (!closeMenu(true)) openMenu(false); });
    more.addEventListener("keydown", function (event) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault(); openMenu(event.key === "ArrowUp");
      }
    });
    menus.querySelectorAll('[role="menu"]').forEach(function (menu) {
      menu.addEventListener("keydown", function (event) {
        if (event.key === "Escape") { event.preventDefault(); closeMenu(true); return; }
        if (event.key === "Tab") { closeMenu(true); return; }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        var items = menuItems(menu), index = items.indexOf(document.activeElement);
        if (!items.length) return;
        var next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
          event.key === "ArrowUp" ? (index <= 0 ? items.length - 1 : index - 1) : (index + 1) % items.length;
        items[next].focus();
      });
      // 先关菜单并恢复焦点，再执行原按钮回调（含直连同步）。
      menu.addEventListener("click", function (event) {
        var item = event.target.closest('[role="menuitem"]');
        if (item && !item.disabled) closeMenu(true);
      }, true);
    });
    document.addEventListener("click", function (event) {
      var menu = currentMenu();
      if (menu && !menu.hidden && !menus.contains(event.target)) {
        closeMenu(menu.contains(document.activeElement) || document.activeElement === document.body);
      }
    });
    $("menu-export").onclick = function () { exportCalendar($("menu-export")); };
    function showTimetableSettings(trigger) {
      state.settingsTrigger = trigger;
      settingsDialog.showModal(); openSettings();
    }
    function buildUnitOptions(select, count) {
      select.textContent = "";
      for (var i = 1; i <= count; i++) {
        var opt = node("option", null, "第 " + i + " 节");
        opt.value = String(i);
        select.appendChild(opt);
      }
      if (typeof window.KegeSyncPickers === "function") window.KegeSyncPickers();
    }
    function readDraftFromForm() {
      var start = Number($("custom-course-start").value), end = Number($("custom-course-end").value);
      var units = [];
      for (var u = Math.min(start, end); u <= Math.max(start, end); u++) units.push(u - 1);
      var weeks = window.KegeTimetableData ? window.KegeTimetableData.parseWeeksExpression($("custom-course-weeks").value) : null;
      return {
        id: state.customEditingId || undefined,
        name: $("custom-course-name").value.trim(),
        day: Number($("custom-course-day").value),
        units: units,
        weeks: weeks || [],
        room: $("custom-course-room").value.trim(),
        teachers: $("custom-course-teachers").value.trim(),
        start: start,
        end: end
      };
    }
    function checkCustomConflict() {
      var note = $("custom-course-conflict");
      if (!note || !state.data || !window.KegeTimetableData) return;
      var draft = readDraftFromForm();
      if (!draft.weeks.length || draft.start > draft.end) { note.hidden = true; return; }
      var conflicts = window.KegeTimetableData.findCourseConflicts(state.data.courses, draft, state.customEditingId);
      if (conflicts.length) {
        note.textContent = "提示：该时段已有《" + conflicts.join("、") + "》，保存后整周格子优先显示新课程。";
        note.hidden = false;
      } else {
        note.hidden = true;
      }
    }
    function openCustomCourseDialog(course, trigger) {
      if (!customDialog || !state.data) return;
      state.customTrigger = trigger || $("add-course-btn") || more;
      state.customEditingId = course && course.id ? course.id : null;
      var unitCount = state.data.unit_count || 10;
      buildUnitOptions($("custom-course-start"), unitCount);
      buildUnitOptions($("custom-course-end"), unitCount);
      $("custom-course-title").textContent = course ? "编辑课程" : "添加课程";
      $("custom-course-name").value = course ? course.name : "";
      $("custom-course-day").value = String(course ? course.day : weekdayIndex(todayDate()));
      var minUnit = course && course.units.length ? Math.min.apply(null, course.units) + 1 : 1;
      var maxUnit = course && course.units.length ? Math.max.apply(null, course.units) + 1 : Math.min(2, unitCount);
      $("custom-course-start").value = String(minUnit);
      $("custom-course-end").value = String(maxUnit);
      var weeksStr = course && window.KegeTimetableData ? window.KegeTimetableData.formatWeeksCompact(course.weeks) : "1-" + Math.max(totalWeeks(), 16);
      $("custom-course-weeks").value = weeksStr;
      $("custom-course-room").value = course ? (course.room || "") : "";
      $("custom-course-teachers").value = course ? (course.teachers || "") : "";
      $("custom-course-error").hidden = true;
      $("custom-course-error").textContent = "";
      checkCustomConflict();
      if (typeof window.KegeSyncPickers === "function") window.KegeSyncPickers();
      customDialog.showModal();
      $("custom-course-name").focus();
    }
    if ($("menu-add-course")) $("menu-add-course").onclick = function () { openCustomCourseDialog(null, more); };
    if ($("add-course-btn")) $("add-course-btn").onclick = function () { openCustomCourseDialog(null, this); };
    if ($("sheet-edit-course")) $("sheet-edit-course").onclick = function () {
      var target = state.sheetCourse;
      if (!target || !target.custom) return;
      state.trigger = null;
      closeSheet();
      openCustomCourseDialog(target, $("add-course-btn") || more);
    };
    if ($("sheet-delete-course")) $("sheet-delete-course").onclick = function () {
      var target = state.sheetCourse;
      if (!target || !target.custom || !window.KegeTimetableData) return;
      window.KegeTimetableData.deleteCustomCourse(window.localStorage, currentSemesterKey(), target.id);
      refreshMergedCourses();
      state.week = boundedWeek(state.week, totalWeeks());
      render();
      closeSheet();
    };
    if (customDialog) {
      customDialog.addEventListener("close", function () {
        var t = state.customTrigger;
        state.customTrigger = null;
        if (t && document.documentElement.contains(t) && !t.closest("[hidden]")) t.focus();
      });
      $("custom-course-cancel").addEventListener("click", function () { customDialog.close(); });
      $("custom-course-start").addEventListener("change", function () {
        if (Number($("custom-course-end").value) < Number(this.value)) $("custom-course-end").value = this.value;
        checkCustomConflict();
      });
      ["custom-course-day", "custom-course-end", "custom-course-weeks"].forEach(function (id) {
        $(id).addEventListener("change", checkCustomConflict);
      });
      $("custom-course-weeks").addEventListener("input", checkCustomConflict);
      customDialog.querySelectorAll("[data-week-preset]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var maxW = Math.max(totalWeeks(), 16);
          var kind = btn.getAttribute("data-week-preset");
          $("custom-course-weeks").value = kind === "odd" ? "1-" + maxW + "单" :
            kind === "even" ? (maxW >= 2 ? "2-" + maxW + "双" : "2双") :
            kind === "current" ? String(state.week || 1) : "1-" + maxW;
          checkCustomConflict();
        });
      });
      $("custom-course-form").addEventListener("submit", function (event) {
        event.preventDefault();
        var err = $("custom-course-error");
        err.hidden = true;
        var draft = readDraftFromForm();
        if (!draft.name) {
          err.textContent = "请填写课程名称"; err.hidden = false; $("custom-course-name").focus(); return;
        }
        if (draft.start > draft.end) {
          err.textContent = "结束节次不能早于开始节次"; err.hidden = false; $("custom-course-end").focus(); return;
        }
        if (!draft.weeks.length) {
          err.textContent = "周次格式无效，可填如 1-16、1-8单 或 1,3,5"; err.hidden = false; $("custom-course-weeks").focus(); return;
        }
        if (!window.KegeTimetableData) return;
        var saved = window.KegeTimetableData.upsertCustomCourse(window.localStorage, currentSemesterKey(), draft, state.data.unit_count);
        if (!saved) {
          err.textContent = "未能保存课程，请检查输入后重试"; err.hidden = false; return;
        }
        refreshMergedCourses();
        if (state.week && saved.weeks.indexOf(state.week) === -1) {
          state.week = boundedWeek(saved.weeks[0], totalWeeks());
        }
        render();
        customDialog.close();
      });
    }
    $("menu-settings").onclick = function () { showTimetableSettings(more); };
    if ($("stale-sync-goto")) $("stale-sync-goto").onclick = function () {
      showSection("settings", true);
      var row = $("settings-row-account");
      if (row) openSettingsSubpage(row);
    };
    $("semester-minus").onclick = function () { shiftSemesterStart(-7); };
    $("semester-plus").onclick = function () { shiftSemesterStart(7); };
    $("menu-sync").onclick = function () { if (window.KegeDirectSync) window.KegeDirectSync(); };
    $("menu-week").onclick = function () { resetWeek(); changeView("week", false); };
    settingsDialog.addEventListener("close", function () {
      ++state.settingsRequest;
      var trigger = state.settingsTrigger;
      (trigger && !trigger.closest("[hidden]") ? trigger : more).focus();
    });
    bindThemeOptions();
    $("settings-page").querySelectorAll("[data-settings-target]").forEach(function (row) {
      row.addEventListener("click", function () { openSettingsSubpage(row); });
    });
    $("settings-page").querySelectorAll("[data-settings-back]").forEach(function (back) {
      back.addEventListener("click", function () { resetSettingsSubpage(true); });
    });
    $("account-controls").hidden = !window.KegeApi;
    $("relogin").hidden = !direct;
    $("relogin").onclick = function () {
      if (window.KegeDirectRelogin) window.KegeDirectRelogin();
      else if (window.KegeDirectSync) window.KegeDirectSync();
    };
    $("logout-button").onclick = function () {
      $("logout-error").hidden = true;
      $("logout-error").textContent = "";
      state.logoutTrigger = this;
      $("logout-dialog").hidden = false;
      $("app").inert = true;
      $("logout-cancel").focus();
    };
    api("/api/reminders/settings", null, "GET").then(function (result) {
      $("reminder-settings").hidden = !result.body.available;
    });
    $("reminder-settings").addEventListener("click", function () {
      api("/api/reminders/settings", null, "POST").then(function (result) {
        if (result.status !== 200) {
          var error = $("settings-error");
          error.textContent = result.body.error;
          error.hidden = false;
        }
      });
    });
    Object.keys(sections).forEach(function (section) {
      $(section + "-entry").addEventListener("click", function () { showSection(section, true); });
    });
    $("settings-cancel").addEventListener("click", function () { settingsDialog.close(); });
    $("settings-save").addEventListener("click", saveSettings);
    $("semester-select").addEventListener("change", function () {
      readSemesterStart($("semester-select").value);
    });
    $("logout-cancel").addEventListener("click", function () {
      $("logout-dialog").hidden = true; $("app").inert = false;
      if (state.logoutTrigger) state.logoutTrigger.focus();
    });
    $("logout-dialog").addEventListener("click", function (event) {
      if (event.target.hasAttribute("data-close-logout")) {
        $("logout-dialog").hidden = true; $("app").inert = false;
        if (state.logoutTrigger) state.logoutTrigger.focus();
      }
    });
    $("logout-confirm").addEventListener("click", function () {
      var button = $("logout-confirm");
      button.disabled = true;
      api("/api/logout", {}, "POST").then(function (result) {
        button.disabled = false;
        if (result.status !== 200) {
          var error = $("logout-error");
          error.textContent = result.body && result.body.error || "退出登录失败，本机数据未能确认清理";
          error.hidden = false;
          return;
        }
        $("logout-dialog").hidden = true;
        $("app").inert = false;
        state.logoutTrigger = null;
        state.data = null;
        ["login-username", "login-password", "login-captcha"].forEach(function (id) {
          var field = $(id);
          if (field) field.value = "";
        });
        if (window.KegeNetworkLogin && typeof window.KegeNetworkLogin.show === "function") {
          window.KegeNetworkLogin.show();
        } else {
          boot();
        }
      }, function () {
        button.disabled = false;
        var error = $("logout-error");
        error.textContent = "退出登录请求失败，请检查网络后重试";
        error.hidden = false;
      });
    });
    ["today", "week"].forEach(function (view) {
      $("tab-" + view).addEventListener("click", function () { changeView(view); });
      $("tab-" + view).addEventListener("keydown", function (event) {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); changeView(view === "today" ? "week" : "today", true); }
      });
    });
    $("week-prev").addEventListener("click", function () { changeWeek(state.week - 1); });
    $("week-next").addEventListener("click", function () { changeWeek(state.week + 1); });
    $("week-label").addEventListener("click", function () { setWeekPicker(!state.weekPickerOpen); });
    $("week-reset").addEventListener("click", function () { setWeekPicker(false); resetWeek(); });
    var weekTouch = null;
    $("pane-week").addEventListener("touchstart", function (event) {
      if (event.touches.length !== 1 || event.target.closest(".week-nav, #week-picker")) { weekTouch = null; return; }
      var touch = event.touches[0];
      if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) { weekTouch = null; return; }
      weekTouch = {x: touch.clientX, y: touch.clientY, inGrid: $("grid-scroll").contains(event.target)};
    }, {passive: true});
    $("pane-week").addEventListener("touchend", function (event) {
      if (!weekTouch || event.changedTouches.length !== 1) return;
      var touch = event.changedTouches[0], dx = touch.clientX - weekTouch.x, dy = touch.clientY - weekTouch.y;
      var fromGrid = weekTouch.inGrid;
      weekTouch = null;
      if (Math.abs(dx) < 56 || Math.abs(dy) > 72) return;
      var grid = $("grid-scroll");
      if (fromGrid && grid.scrollWidth > grid.clientWidth + 1) {
        if (dx < 0 && grid.scrollLeft + grid.clientWidth < grid.scrollWidth - 2) return;
        if (dx > 0 && grid.scrollLeft > 1) return;
      }
      changeWeek(state.week + (dx < 0 ? 1 : -1));
    }, {passive: true});
    $("pane-week").addEventListener("touchcancel", function () { weekTouch = null; }, {passive: true});
    $("sheet-close").addEventListener("click", closeSheet);
    $("sheet").addEventListener("click", function (event) { if (event.target.hasAttribute("data-close")) closeSheet(); });
    document.addEventListener("focusin", function (event) {
      if (!$("sheet").hidden && !$("sheet-dialog").contains(event.target)) $("sheet-close").focus();
    });
    document.addEventListener("keydown", function (event) {
      var menu = currentMenu();
      if (event.defaultPrevented || $("timetable-settings").open || (customDialog && customDialog.open) || (menu && !menu.hidden)) return;
      if (!$("logout-dialog").hidden) {
        if (event.key === "Escape") { event.preventDefault(); window.closeCourseDetails(); }
        if (event.key === "Tab") {
          event.preventDefault();
          var target = event.shiftKey && document.activeElement === $("logout-cancel") ? $("logout-confirm") :
            (!event.shiftKey && document.activeElement === $("logout-confirm") ? $("logout-cancel") :
              (document.activeElement === $("logout-cancel") ? $("logout-confirm") : $("logout-cancel")));
          target.focus();
        }
        return;
      }
      if (!$("sheet").hidden) {
        if (event.key === "Escape") { event.preventDefault(); closeSheet(); }
        if (event.key === "Tab") { event.preventDefault(); $("sheet-close").focus(); }
        return;
      }
      if (state.section !== "course") {
        if (event.key === "Escape" && event.target.tagName !== "SELECT") {
          event.preventDefault();
          window.closeCourseDetails();
        }
        return;
      }
      if (!state.data || $("pane-week").hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable) return;
      if (event.key === "Escape" && state.weekPickerOpen) { event.preventDefault(); setWeekPicker(false); $("week-label").focus(); return; }
      if ($("grid-scroll").contains(event.target) || event.target.closest(".dock")) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); changeWeek(state.week - 1); }
      if (event.key === "ArrowRight") { event.preventDefault(); changeWeek(state.week + 1); }
      if (event.key === "Home") { event.preventDefault(); resetWeek(); }
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.data) {
        var old = state.renderedWeek; if (state.week === old) state.week = boundedWeek(effectiveWeek(), totalWeeks());
        render(); state.renderedWeek = effectiveWeek();
      }
    });
    window.addEventListener("resize", function () { if (state.data) renderTabs(); });
    initCustomPickers();
  }
  function initCustomPickers() {
    if (typeof document.createElement !== "function" || !document.body) return;
    var dialog = $("kege-picker-dialog");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "kege-picker-dialog";
      dialog.className = "kege-picker-dialog";
      dialog.setAttribute("aria-labelledby", "kege-picker-title");
      var head = node("div", "kege-picker-head");
      var titleEl = node("h3", null, "请选择");
      titleEl.id = "kege-picker-title";
      var closeBtn = node("button", "kege-picker-close", "×");
      closeBtn.type = "button";
      closeBtn.id = "kege-picker-close";
      closeBtn.setAttribute("aria-label", "关闭选择框");
      head.appendChild(titleEl);
      head.appendChild(closeBtn);
      var bodyEl = node("div", "kege-picker-body");
      bodyEl.id = "kege-picker-body";
      var footerEl = node("div", "kege-picker-footer");
      footerEl.id = "kege-picker-footer";
      footerEl.hidden = true;
      dialog.appendChild(head);
      dialog.appendChild(bodyEl);
      dialog.appendChild(footerEl);
      document.body.appendChild(dialog);
      closeBtn.addEventListener("click", function () { dialog.close(); });
      dialog.addEventListener("click", function (event) {
        if (event.target === dialog) dialog.close();
      });
    }
    var activeTrigger = null;
    dialog.addEventListener("close", function () {
      var target = activeTrigger;
      activeTrigger = null;
      if (target && document.documentElement.contains(target) && !target.closest("[hidden]") && !target.disabled) {
        target.focus();
      }
    });
    var syncCallbacks = [];
    function syncAllPickers() {
      syncCallbacks.forEach(function (fn) { fn(); });
    }
    window.KegeSyncPickers = syncAllPickers;

    function fieldLabel(el, fallback) {
      var lbl = el.id ? document.querySelector('label[for="' + el.id + '"]') : null;
      return (lbl && lbl.textContent.trim()) || el.getAttribute("aria-label") || fallback;
    }

    function openSelectDialog(selectEl, trigger, titleText, syncFn) {
      if (selectEl.disabled || !selectEl.options.length) return;
      activeTrigger = trigger;
      $("kege-picker-title").textContent = titleText;
      var bodyEl = $("kege-picker-body");
      var footerEl = $("kege-picker-footer");
      bodyEl.textContent = "";
      footerEl.textContent = "";
      footerEl.hidden = true;
      var list = node("div", "kege-picker-options");
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", titleText);
      var selectedBtn = null;
      Array.prototype.forEach.call(selectEl.options, function (opt) {
        if (opt.hidden) return;
        var item = node("button", "kege-picker-option");
        item.type = "button";
        item.setAttribute("role", "option");
        var isSelected = opt.value === selectEl.value;
        item.setAttribute("aria-selected", isSelected ? "true" : "false");
        item.disabled = Boolean(opt.disabled);
        var textSpan = node("span", "kege-picker-option-text", opt.textContent);
        item.appendChild(textSpan);
        if (isSelected) {
          item.appendChild(node("span", "kege-picker-check", "✓"));
          selectedBtn = item;
        }
        item.addEventListener("click", function () {
          if (selectEl.value !== opt.value) {
            selectEl.value = opt.value;
            selectEl.dispatchEvent(new Event("change", {bubbles: true}));
          }
          syncFn();
          dialog.close();
        });
        list.appendChild(item);
      });
      bodyEl.appendChild(list);
      dialog.showModal();
      (selectedBtn || list.firstChild || $("kege-picker-close")).focus();
    }

    ["semester-select", "campus-select", "grade-picker", "exam-picker", "exam-batch",
      "custom-course-day", "custom-course-start", "custom-course-end", "grade-term"].forEach(function (id) {
      var selectEl = $(id);
      if (!selectEl || !selectEl.parentNode || selectEl.dataset.kegeEnhanced) return;
      selectEl.dataset.kegeEnhanced = "1";
      var wrap = document.createElement("div");
      wrap.className = "kege-picker-wrap";
      selectEl.parentNode.insertBefore(wrap, selectEl);
      wrap.appendChild(selectEl);
      selectEl.classList.add("kege-picker-native");
      selectEl.tabIndex = -1;
      selectEl.setAttribute("aria-hidden", "true");
      var trigger = node("button", "kege-picker-trigger");
      trigger.type = "button";
      trigger.setAttribute("aria-haspopup", "listbox");
      var labelSpan = node("span", "kege-picker-label");
      var caretSpan = node("span", "kege-picker-caret", "▾");
      caretSpan.setAttribute("aria-hidden", "true");
      trigger.appendChild(labelSpan);
      trigger.appendChild(caretSpan);
      wrap.appendChild(trigger);
      var titleText = fieldLabel(selectEl, "请选择");
      trigger.setAttribute("aria-label", titleText);
      function syncSelect() {
        var opt = (selectEl.selectedOptions && selectEl.selectedOptions[0]) || selectEl.options[selectEl.selectedIndex] || null;
        labelSpan.textContent = opt ? opt.textContent : "暂无选项";
        trigger.disabled = Boolean(selectEl.disabled) || !selectEl.options.length;
        trigger.hidden = Boolean(selectEl.hidden);
        wrap.hidden = Boolean(selectEl.hidden);
      }
      syncCallbacks.push(syncSelect);
      syncSelect();
      trigger.addEventListener("click", function () {
        openSelectDialog(selectEl, trigger, titleText, syncSelect);
      });
      selectEl.addEventListener("change", syncSelect);
      if (typeof MutationObserver === "function") {
        new MutationObserver(syncSelect).observe(selectEl, {
          childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"]
        });
      }
    });

    var dateInput = $("semester-start");
    if (dateInput && dateInput.parentNode && !dateInput.dataset.kegeEnhanced) {
      dateInput.dataset.kegeEnhanced = "1";
      var dateWrap = document.createElement("div");
      dateWrap.className = "kege-picker-wrap";
      dateInput.parentNode.insertBefore(dateWrap, dateInput);
      dateWrap.appendChild(dateInput);
      dateInput.classList.add("kege-picker-native");
      dateInput.tabIndex = -1;
      dateInput.setAttribute("aria-hidden", "true");
      var dateTrigger = node("button", "kege-picker-trigger kege-date-trigger");
      dateTrigger.type = "button";
      dateTrigger.setAttribute("aria-haspopup", "dialog");
      var dateLabelSpan = node("span", "kege-picker-label");
      var calIcon = icon("calendar");
      dateTrigger.appendChild(dateLabelSpan);
      dateTrigger.appendChild(calIcon);
      dateWrap.appendChild(dateTrigger);
      var dateTitle = fieldLabel(dateInput, "学期起始日");
      dateTrigger.setAttribute("aria-label", dateTitle);

      function formatDateLabel(val) {
        var m = typeof val === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
        if (!m) return "未设置（点击选择周一）";
        var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        var wd = WEEKDAYS[(d.getUTCDay() + 6) % 7];
        return val + "（周" + wd + "）";
      }
      function syncDate() {
        dateLabelSpan.textContent = formatDateLabel(dateInput.value);
        dateTrigger.disabled = Boolean(dateInput.disabled);
        dateTrigger.hidden = Boolean(dateInput.hidden);
        dateWrap.hidden = Boolean(dateInput.hidden);
      }
      syncCallbacks.push(syncDate);
      syncDate();
      dateInput.addEventListener("change", syncDate);
      dateInput.addEventListener("input", syncDate);
      if (typeof MutationObserver === "function") {
        new MutationObserver(syncDate).observe(dateInput, {
          attributes: true, attributeFilter: ["disabled", "hidden", "value"]
        });
      }

      function pad2(n) { return n < 10 ? "0" + n : String(n); }
      function isoFromYmd(y, m, d) { return y + "-" + pad2(m + 1) + "-" + pad2(d); }

      function openDateDialog() {
        if (dateInput.disabled) return;
        activeTrigger = dateTrigger;
        $("kege-picker-title").textContent = dateTitle;
        var bodyEl = $("kege-picker-body");
        var footerEl = $("kege-picker-footer");
        bodyEl.textContent = "";
        footerEl.textContent = "";
        footerEl.hidden = false;

        var now = todayDate();
        var nowY = direct ? now.getUTCFullYear() : now.getFullYear();
        var nowM = direct ? now.getUTCMonth() : now.getMonth();
        var nowD = direct ? now.getUTCDate() : now.getDate();
        var nowUtc = new Date(Date.UTC(nowY, nowM, nowD));
        var nowOffset = (nowUtc.getUTCDay() + 6) % 7;
        nowUtc.setUTCDate(nowUtc.getUTCDate() - nowOffset);
        var todayMondayIso = isoFromYmd(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate());

        var parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput.value || "");
        var viewYear = parsed ? Number(parsed[1]) : nowY;
        var viewMonth = parsed ? Number(parsed[2]) - 1 : nowM;

        var nav = node("div", "kege-cal-nav");
        var prevBtn = node("button", "kege-cal-arrow", "‹");
        prevBtn.type = "button";
        prevBtn.setAttribute("aria-label", "上个月");
        var monthTitle = node("span", "kege-cal-month");
        var nextBtn = node("button", "kege-cal-arrow", "›");
        nextBtn.type = "button";
        nextBtn.setAttribute("aria-label", "下个月");
        nav.appendChild(prevBtn);
        nav.appendChild(monthTitle);
        nav.appendChild(nextBtn);

        var weekdaysRow = node("div", "kege-cal-weekdays");
        ["一", "二", "三", "四", "五", "六", "日"].forEach(function (w) {
          weekdaysRow.appendChild(node("span", null, w));
        });
        var grid = node("div", "kege-cal-grid");
        var hint = node("p", "kege-cal-hint", "仅可选择周一作为第 1 周起始日");
        bodyEl.appendChild(nav);
        bodyEl.appendChild(weekdaysRow);
        bodyEl.appendChild(grid);
        bodyEl.appendChild(hint);

        function renderCal() {
          monthTitle.textContent = viewYear + " 年 " + (viewMonth + 1) + " 月";
          grid.textContent = "";
          var firstDay = new Date(Date.UTC(viewYear, viewMonth, 1));
          var leading = (firstDay.getUTCDay() + 6) % 7;
          var daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
          for (var i = 0; i < leading; i++) {
            grid.appendChild(node("span", "kege-cal-empty"));
          }
          for (var d = 1; d <= daysInMonth; d++) {
            (function (dayNum) {
              var col = (leading + dayNum - 1) % 7;
              var isMonday = col === 0;
              var iso = isoFromYmd(viewYear, viewMonth, dayNum);
              var cell = node("button", "kege-cal-day", String(dayNum));
              cell.type = "button";
              cell.disabled = !isMonday;
              if (iso === dateInput.value) cell.setAttribute("aria-selected", "true");
              if (iso === todayMondayIso) cell.classList.add("is-today-week");
              cell.setAttribute("aria-label", iso + (isMonday ? " 周一" : ""));
              if (isMonday) {
                cell.addEventListener("click", function () {
                  if (dateInput.value !== iso) {
                    dateInput.value = iso;
                    dateInput.dispatchEvent(new Event("change", {bubbles: true}));
                  }
                  syncDate();
                  dialog.close();
                });
              }
              grid.appendChild(cell);
            })(d);
          }
        }
        prevBtn.addEventListener("click", function () {
          viewMonth--;
          if (viewMonth < 0) { viewMonth = 11; viewYear--; }
          renderCal();
        });
        nextBtn.addEventListener("click", function () {
          viewMonth++;
          if (viewMonth > 11) { viewMonth = 0; viewYear++; }
          renderCal();
        });
        renderCal();

        var clearBtn = node("button", "secondary", "清空");
        clearBtn.type = "button";
        clearBtn.addEventListener("click", function () {
          if (dateInput.value !== "") {
            dateInput.value = "";
            dateInput.dispatchEvent(new Event("change", {bubbles: true}));
          }
          syncDate();
          dialog.close();
        });
        var cancelBtn = node("button", "secondary", "取消");
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", function () { dialog.close(); });
        footerEl.appendChild(clearBtn);
        footerEl.appendChild(cancelBtn);
        dialog.showModal();
        (grid.querySelector('[aria-selected="true"]') || grid.querySelector(".kege-cal-day:not(:disabled)") || $("kege-picker-close")).focus();
      }
      dateTrigger.addEventListener("click", openDateDialog);
    }
  }
  if (direct) {
    examView = window.KegeDirectViews.exam;
    gradeView = window.KegeDirectViews.grade;
  } else if (window.KegeExams && vpsExams) {
    examView = window.KegeExams.createView($, node, api, function () { return null; }, true);
  } else if (window.KegeExams && typeof window.parseExamTable === "function") {
    // The sample query is only enabled by the offline preview capability, never by an authenticated backend.
    var previewExamQuery = window.KegeExams.createPreviewQuery(function () {
      return fetch("/data/exams_preview.json", {cache: "no-store"}).then(function (response) {
        if (!response.ok) throw new Error("Missing exam preview data");
        return response.json();
      });
    }, window.parseExamTable, function () { return new Date(); });
    examView = window.KegeExams.createView($, node, previewExamQuery, function () { return window.localStorage; });
  }
  if (!direct && window.KegeGrades && typeof window.parseGradeTable === "function") {
    var loadGrades = window.KegeGrades.createPreviewLoader(function () {
      return fetch("/data/grades_preview.txt", {cache: "no-store"}).then(function (response) {
        if (!response.ok) throw new Error("Missing grade preview data");
        return response.text();
      });
    }, window.parseGradeTable);
    gradeView = window.KegeGrades.createView($, node, loadGrades);
  }
  bindEvents();
  if (direct) window.setInterval(function () {
    if (!state.data || $("app").hidden || document.hidden || state.section !== "course") return;
    var next = effectiveWeek();
    if (state.renderedWeek !== next || state.renderedDay !== dayNumber(todayDate())) {
      if (state.week === state.renderedWeek && next !== null) state.week = boundedWeek(next, totalWeeks());
      state.renderedWeek = next; render(); return;
    }
    // 只更新卡片标记，不重建 DOM，保留读屏和键盘焦点。
    state.courseTimes.forEach(function (entry) { markCourseTime(entry[0], entry[1], entry[2]); });
    state.unitTimes.forEach(function (entry) { updateCurrentUnit(entry[0], entry[1], entry[2]); });
    if (typeof state.refreshTodayHero === "function") state.refreshTodayHero();
  }, 60000);
  window.KegeAppReload = boot;
  boot();
})();
