(function () {
"use strict";

// Per-semester cache; legacy unscoped snapshots are not shown as a semester and never cross terms.
function createAndroidStore(root) {
  const host = root || globalThis;
  const native = host.NativeStorage;
  if (!native) throw new Error("NativeStorage is unavailable");
  function call(name, args) {
    if (typeof native[name] !== "function") throw new Error("Native storage method is unavailable: " + name);
    return native[name].apply(native, args || []);
  }
  return {
    loadCredentials() {
      const raw = call("loadCredentials", []);
      return raw ? JSON.parse(raw) : null;
    },
    async saveCredentials(username, password) {
      if (!call("saveCredentials", [username, password])) throw new Error("credential save failed");
    },
    async saveSnapshot(snapshot, updatedAt, semesterId) {
      const id = semesterId || snapshot && snapshot.semesterId;
      if (!id || !call("saveSnapshot", [JSON.stringify(snapshot), updatedAt || "", id])) throw new Error("snapshot save failed");
    },
    async loadSnapshot(semesterId) {
      const raw = call("loadSnapshot", [semesterId]);
      return raw ? JSON.parse(raw) : null;
    },
    async saveExams(snapshot) {
      if (!call("saveExams", [JSON.stringify(snapshot), snapshot.updated_at])) throw new Error("exam cache save failed");
    },
    async loadExams() {
      const raw = call("loadExams", []);
      return raw ? JSON.parse(raw) : null;
    },
    async listSemesters() {
      const raw = call("listSemesters", []);
      return raw ? JSON.parse(raw) : [];
    },
    async getSettings() {
      const raw = call("getSettings", []);
      return raw ? JSON.parse(raw) : null;
    },
    async setSettings(value) {
      if (!call("setSettings", [JSON.stringify(value)])) throw new Error("settings save failed");
    },
    async clear() {
      const operations = ["clearSnapshot", "clearCredentials", "clearSettings"];
      const results = operations.map(function (name) {
        try { return call(name, []); } catch (_) { return false; }
      });
      if (!results.every(Boolean)) {
        throw new Error("local storage clear failed");
      }
    }
  };
}

const api = {createAndroidStore};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeStore = api;
}());
