(function (root, factory) {
  "use strict";
  var api = factory(root);
  if (typeof module !== "undefined") module.exports = api;
  else root.KegePeriods = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  // 供提醒、导出和小组件复用同一份本地作息表，避免各功能自行解释时刻。
  var nodeData = typeof module !== "undefined" && module.exports ? require("./periods.json") : null;
  var cachedData = nodeData;
  var pendingLoad = null;

  function periodFrom(data, campus, section) {
    if (!data || !data.campuses || !Number.isInteger(section) || section < 1) return null;
    var schedule = data.campuses[campus];
    if (!schedule || !Array.isArray(schedule.periods)) return null;
    var match = schedule.periods.find(function (period) { return period.section === section; });
    return match ? Object.assign({}, match) : null;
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
    return {getPeriod: function (campus, section) { return periodFrom(data, campus, section); }};
  }

  function getPeriod(campus, section) {
    if (cachedData) return Promise.resolve(periodFrom(cachedData, campus, section));
    return loadPeriods().then(function (data) { return periodFrom(data, campus, section); });
  }

  return {createLookup: createLookup, getPeriod: getPeriod, loadPeriods: loadPeriods};
}));
