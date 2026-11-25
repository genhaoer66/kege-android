"use strict";
const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createAndroidStore} = require("../web/native/android_store.js");

test("Android store uses the storage bridge, never the HTTP transport bridge", async function () {
  const calls = [];
  const root = {
    NativeBridge: {req() { throw new Error("transport bridge must not store data"); }},
    NativeStorage: {
      loadCredentials() { calls.push("loadCredentials"); return '{"username":"fixture-user","password":"mock-only"}'; },
      saveCredentials(username, password) { calls.push(["saveCredentials", username, password]); return true; },
      saveSnapshot(json, updatedAt, semesterId) { calls.push(["saveSnapshot", JSON.parse(json), updatedAt, semesterId]); return true; },
      loadSnapshot(semesterId) { calls.push(["loadSnapshot", semesterId]); return '{"semesterId":"fixture-term","courses":[]}'; },
      listSemesters() { calls.push("listSemesters"); return '[{"id":"fixture-term","label":"fixture-term"}]'; },
      getSettings() { calls.push("getSettings"); return '{"backgroundRefresh":false,"campus":"south"}'; },
      setSettings(json) { calls.push(["setSettings", JSON.parse(json)]); return true; },
      clearCredentials() { calls.push("clearCredentials"); return true; },
      clearSnapshot() { calls.push("clearSnapshot"); return true; },
      clearSettings() { calls.push("clearSettings"); return true; }
    }
  };
  const store = createAndroidStore(root);
  assert.deepEqual(store.loadCredentials(), {username: "fixture-user", password: "mock-only"});
  await store.saveCredentials("fixture-user", "mock-only");
  await store.saveSnapshot({semesterId: "fixture-term", courses: []}, "fixture-time", "fixture-term");
  assert.deepEqual(await store.loadSnapshot("fixture-term"), {semesterId: "fixture-term", courses: []});
  assert.deepEqual(await store.listSemesters(), [{id: "fixture-term", label: "fixture-term"}]);
  assert.deepEqual(await store.getSettings(), {backgroundRefresh: false, campus: "south"});
  await store.setSettings({backgroundRefresh: false, campus: "north"});
  await store.clear();
  assert.ok(calls.some((entry) => Array.isArray(entry) && entry[0] === "saveCredentials"));
  assert.ok(calls.some((entry) => Array.isArray(entry) && entry[0] === "setSettings" && entry[1].campus === "north"));
  assert.ok(calls.includes("clearSnapshot"));
});

test("Android store fails closed when the storage facade is not injected", function () {
  assert.throws(() => createAndroidStore({NativeBridge: {req() {}}}), /NativeStorage is unavailable/);
});

test("Android logout attempts every local cleanup even if credential clearing fails", async function () {
  const calls = [];
  const store = createAndroidStore({NativeStorage: {
    clearCredentials() { calls.push("credentials"); return false; },
    clearSnapshot() { calls.push("snapshot-or-reminder"); return true; },
    clearSettings() { calls.push("settings"); return true; }
  }});
  await assert.rejects(store.clear(), /local storage clear failed/);
  assert.deepEqual(calls, ["snapshot-or-reminder", "credentials", "settings"]);
});
