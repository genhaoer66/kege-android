(function () {
"use strict";

// 网络构建只负责把三层模块接线；认证主机、教务主机和本机存储由构建
// 或 Android 注入，源文件不写死学校地址，也不触碰离线预览入口。
const bridgeApi = typeof require === "function" ? require("./bridge.js") : globalThis.KegeBridge;
const sessionApi = typeof require === "function" ? require("./session.js") : globalThis.KegeSession;
const nativeApi = typeof require === "function" ? require("./api.js") : globalThis.KegeApiFactory;
const storeApi = typeof require === "function" ? require("./android_store.js") : globalThis.KegeStore;

function createNativeApi(options) {
  const settings = options || {};
  if (!settings.vps && (!settings.authBase || !settings.eamsBase)) throw new Error("authBase and eamsBase are required");
  const root = settings.root || globalThis;
  const request = settings.request || bridgeApi.createNativeRequest(root);
  const store = settings.store || (storeApi && storeApi.createAndroidStore ? storeApi.createAndroidStore(root) : {});
  if (settings.vps) return new nativeApi.NativeApi({vpsRequest: request, store});
  const session = new sessionApi.SessionClient({
    request, authBase: settings.authBase, eamsBase: settings.eamsBase,
    service: settings.service, minIntervalMs: settings.minIntervalMs,
    sleep: settings.sleep, now: settings.now, crypto: settings.crypto,
    maxCaptchaAttempts: settings.maxCaptchaAttempts
  });
  return new nativeApi.NativeApi({
    session, store, autoRestore: settings.autoRestore, clearTransport: settings.clearTransport || function () {
      if (root.NativeBridge && typeof root.NativeBridge.clearCookies === "function") root.NativeBridge.clearCookies();
    }, now: settings.now,
    semesterId: settings.semesterId, semesterStart: settings.semesterStart, currentWeek: settings.currentWeek
  });
}

const api = {createNativeApi};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeRuntime = api;
}());
