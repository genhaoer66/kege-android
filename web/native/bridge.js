(function () {
"use strict";

// 把 Android NativeBridge 的异步回调转成 SessionClient 所需的 Promise。
// 该模块不创建 WebView、不决定目标域名，也不保存 Cookie 或凭据。

function decodeBase64(value) {
  if (!value) return new Uint8Array(0);
  if (typeof atob === "function") {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  if (typeof Buffer !== "undefined") return Uint8Array.from(Buffer.from(value, "base64"));
  throw new Error("No Base64 decoder is available");
}

function createNativeRequest(root) {
  const host = root || globalThis;
  if (!host.NativeBridge || typeof host.NativeBridge.req !== "function") {
    throw new Error("NativeBridge.req is unavailable");
  }
  const pending = new Map();
  let sequence = 0;
  const previous = host.__kegeNativeCallback;
  host.__kegeNativeCallback = function (id, result) {
    const task = pending.get(String(id));
    if (!task) {
      if (typeof previous === "function") previous(id, result);
      return;
    }
    pending.delete(String(id));
    clearTimeout(task.timer);
    if (!result || typeof result !== "object") {
      task.reject(new Error("NativeBridge returned an invalid response"));
      return;
    }
    task.resolve({
      status: Number(result.status) || 599,
      url: typeof result.url === "string" ? result.url : task.url,
      headers: result.headers && typeof result.headers === "object" ? result.headers : {},
      body: decodeBase64(result.bodyBase64),
      error: result.error || "",
      ...(result.status === 599 ? {
        reason: result.reason, policyCode: result.policyCode,
        ticketLength: result.ticketLength, ticketClasses: result.ticketClasses,
      } : {})
    });
  };
  return function request(options) {
    const settings = options || {};
    if (!settings.url || !settings.method) return Promise.reject(new Error("Native request needs method and url"));
    const id = "req-" + Date.now().toString(36) + "-" + (++sequence).toString(36);
    return new Promise(function (resolve, reject) {
      const task = {resolve, reject, url: settings.url, timer: null};
      task.timer = setTimeout(function () {
        pending.delete(id);
        reject(new Error("NativeBridge callback timed out"));
      }, 65_000);
      pending.set(id, task);
      try {
        host.NativeBridge.req(
          id,
          String(settings.method).toUpperCase(),
          String(settings.url),
          settings.body == null ? "" : String(settings.body),
          settings.referer == null ? "" : String(settings.referer),
          JSON.stringify(settings.headers || {})
        );
      } catch (error) {
        clearTimeout(task.timer);
        pending.delete(id);
        reject(error);
      }
    });
  };
}

const api = {createNativeRequest, decodeBase64};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeBridge = api;
}());
