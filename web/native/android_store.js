(function () {
"use strict";

// Android data stays behind a narrow synchronous Java facade. HTTP transport
// is exposed separately as NativeBridge and never receives storage payloads.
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
    async saveSnapshot(snapshot, updatedAt) {
      if (!call("saveSnapshot", [JSON.stringify(snapshot), updatedAt || ""])) throw new Error("snapshot save failed");
    },
    async loadSnapshot() {
      const raw = call("loadSnapshot", []);
      return raw ? JSON.parse(raw) : null;
    },
    async getSettings() {
      const raw = call("getSettings", []);
      return raw ? JSON.parse(raw) : null;
    },
    async setSettings(value) {
      if (!call("setSettings", [JSON.stringify(value)])) throw new Error("settings save failed");
    },
    async clear() {
      if (!call("clearCredentials", []) || !call("clearSnapshot", []) || !call("clearSettings", [])) {
        throw new Error("local storage clear failed");
      }
    }
  };
}

const api = {createAndroidStore};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeStore = api;
}());
