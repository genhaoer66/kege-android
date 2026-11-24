(function (root, factory) {
  "use strict";
  var api = factory(root);
  if (typeof module !== "undefined") module.exports = api;
  else root.KegePeriods = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  // 作息表的原图行包含起床、午休等非教学事件；查询必须只按五个大节映射教学节次。
  var nodeData = typeof module !== "undefined" && module.exports ? require("./periods.json") : null;
  var cachedData = nodeData;
  var pendingLoad = null;

  function periodFrom(data, campus, unit) {
    if (!data || !data.campuses || !Number.isInteger(unit) || unit < 0) return null;
    var schedule = data.campuses[campus];
    if (!schedule || !Array.isArray(schedule.bigPeriods) || unit >= data.unitCount) return null;
    if (unit === 10 && data.unitCount === 11) {
      return {unit: unit, section: unit + 1, label: "待用户确认", status: "pending_confirmation", start: null, end: null};
    }
    var match = schedule.bigPeriods.find(function (period) { return period.units.indexOf(unit) !== -1; });
    if (!match) return null;
    var seasonKey = schedule.season === "夏季" ? "summer" : "winter";
    var times = match.seasonTimes[seasonKey];
    return {
      unit: unit, section: unit + 1, bigPeriod: match.bigPeriod, label: match.label,
      start: times.start, end: times.end
    };
  }

  function loadPeriods(fetcher) {
    if (cachedData) return Promise.resolve(cachedData);
    if (pendingLoad) return pendingLoad;
    var request = fetcher || root.fetch;
    if (typeof request !== "function") return Promise.reject(new Error("作息表读取功能不可用"));
    pendingLoad = Promise.resolve(request("/data/periods.json", {cache: "no-store"})).then(function (response) {
      if (!response || response.ok === false) throw new Error("作息表读取失败");
      return typeof response.json === "function" ? response.json() : response;
    }).then(function (data) {
      if (!data || !data.campuses || !Number.isInteger(data.unitCount)) throw new Error("作息表数据格式无效");
      cachedData = data;
      return data;
    }).catch(function (error) {
      pendingLoad = null;
      throw error;
    });
    return pendingLoad;
  }

  function createLookup(data) {
    return {getPeriod: function (campus, unit) { return periodFrom(data, campus, unit); }};
  }

  function getPeriod(campus, unit) {
    if (cachedData) return Promise.resolve(periodFrom(cachedData, campus, unit));
    return loadPeriods().then(function (data) { return periodFrom(data, campus, unit); });
  }

  return {createLookup: createLookup, getPeriod: getPeriod, loadPeriods: loadPeriods};
}));
