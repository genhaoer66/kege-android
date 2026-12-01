"use strict";

// Browser-side bootstrap for the isolated/authenticated Android build. Endpoint
// values arrive from the Activity query string; this file contains no school
// host, account, password, or certificate.
(function () {
  var query = new URLSearchParams(location.search);
  var authBase = query.get("authBase") || "";
  var eamsBase = query.get("eamsBase") || "";
  var semesterId = query.get("semesterId") || "";
  var semesterStart = query.get("semesterStart") || "";
  var weekText = query.get("currentWeek") || "";
  var currentWeek = /^[1-9][0-9]?$/.test(weekText) ? Number(weekText) : null;
  var probeOnly = query.get("probeOnly") === "1";
  var challenge = null;
  var usbSync = document.getElementById("usb-fixture-sync");

  if (query.get("vps") === "1") {
    window.KegeApi = window.KegeRuntime.createNativeApi({vps: true, root: window});
    window.KegeNetworkLogin = {show: function () { showOnly("login"); }};
    function reloadVps() { return window.KegeAppReload(); }
    ["vps-login-form", "vps-settings-form"].forEach(function (id) {
      var form = document.getElementById(id);
      form.addEventListener("submit", async function (event) {
        event.preventDefault();
        var field = form.querySelector("input");
        var button = form.querySelector("button");
        var status = form.querySelector("[role=status]");
        if (button.disabled) return;
        button.disabled = true;
        status.textContent = "正在验证访问口令…";
        try {
          var pending = window.KegeApi.handle("/api/login", {password: field.value}, "POST");
          field.value = "";
          var result = await pending;
          if (result.status === 200) {
            status.textContent = "";
            await reloadVps();
          } else status.textContent = errorText(result);
        } catch (_) {
          status.textContent = "无法连接 VPS，请稍后重试";
        } finally { button.disabled = false; }
      });
    });
    var vpsSync = document.getElementById("vps-sync");
    vpsSync.addEventListener("click", function () {
      vpsSync.disabled = true;
      reloadVps().finally(function () { vpsSync.disabled = false; });
    });
    return;
  }

  function showOnly(id) {
    ["boot", "fatal", "login", "app"].forEach(function (name) {
      var node = document.getElementById(name);
      if (node) node.hidden = name !== id;
    });
  }
  function errorText(result) {
    return result && result.body && result.body.error ? result.body.error : "登录失败，请检查输入后重试";
  }
  function setError(text) {
    var node = document.getElementById("login-error");
    node.textContent = text || "";
    node.hidden = !text;
  }
  function setBusy(busy) {
    var button = document.getElementById("login-submit");
    if (button) {
      button.disabled = busy;
      button.textContent = busy ? "正在连接…" : (challenge ? "提交验证码" :
        (probeOnly ? "验证认证与教务会话" : "登录并读取课表"));
    }
  }
  function showCaptcha(value) {
    challenge = value;
    var panel = document.getElementById("captcha-panel");
    var image = document.getElementById("captcha-image");
    var field = document.getElementById("login-captcha");
    image.src = value.imageDataUrl || "";
    panel.hidden = false;
    field.value = "";
    field.focus();
    setBusy(false);
  }
  function showLogin(result) {
    showOnly("login");
    var warning = document.getElementById("network-warning");
    if (warning) {
      warning.hidden = false;
      warning.textContent = probeOnly ?
        "仅在你确认后连接学校系统；不会保存账号密码，成功后清理临时 Cookie" :
        usbSync ? "仅通过 USB 连接本机测试服务，使用内置虚构账号" :
          "本包仅连接模拟器本机测试服务，请勿输入真实账号或密码";
    }
    var title = document.getElementById("login-title");
    if (title) title.textContent = probeOnly ? "T-04 手动验证" : (usbSync ? "USB 真机同步测试" : "本机模拟登录");
    setError("");
    if (result && result.body && result.body.needCaptcha) showCaptcha(result.body);
    else if (!challenge) setBusy(false);
  }

  window.KegeNetworkLogin = {show: showLogin};
  if (!window.KegeRuntime || !authBase || !eamsBase) {
    window.KegeNetworkLogin.show();
    setError("网络配置未就绪，本构建只接受显式配置的测试或正式环境");
    return;
  }

  try {
    var store = probeOnly ? {} : (window.KegeStore && window.KegeStore.createAndroidStore(window));
    window.KegeApi = window.KegeRuntime.createNativeApi({
      root: window,
      authBase: authBase,
      eamsBase: eamsBase,
      service: eamsBase.replace(/\/$/, "") + "/ssoLogin.action",
      semesterId: semesterId,
      semesterStart: semesterStart || null,
      currentWeek: currentWeek,
      autoRestore: !probeOnly,
      store: store
    });
  } catch (error) {
    window.KegeNetworkLogin.show();
    setError("本机网络组件未就绪");
    return;
  }

  if (usbSync) usbSync.addEventListener("click", function () {
    if (usbSync.disabled || typeof window.KegeAppReload !== "function") return;
    usbSync.disabled = true;
    window.KegeAppReload().finally(function () { usbSync.disabled = false; });
  });
  var form = document.getElementById("login-form");
  if (!form) return;
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var username = document.getElementById("login-username").value.trim();
    var password = document.getElementById("login-password").value;
    var captcha = document.getElementById("login-captcha").value.trim();
    if (!challenge && (!username || !password)) {
      setError("请输入账号和密码");
      return;
    }
    if (challenge && !captcha) {
      setError("请输入图形验证码");
      return;
    }
    setError("");
    setBusy(true);
    var body = challenge ? {challengeId: challenge.challengeId, captcha: captcha} :
      {username: username, password: password};
    window.KegeApi.handle("/api/login", body, "POST").then(function (result) {
      if (result.status !== 200) {
        if (probeOnly && window.NativeBridge && typeof window.NativeBridge.clearCookies === "function") {
          window.NativeBridge.clearCookies();
        }
        var code = result.body && result.body.code;
        if (challenge && ["AUTH_REJECTED", "CAPTCHA_LIMIT", "CAPTCHA_EXPIRED"].indexOf(code) >= 0) {
          challenge = null;
          var stalePanel = document.getElementById("captcha-panel");
          if (stalePanel) stalePanel.hidden = true;
          document.getElementById("login-captcha").value = "";
          document.getElementById("login-password").value = "";
        }
        setBusy(false);
        setError(errorText(result));
        return;
      }
      if (result.body && result.body.needCaptcha) {
        showCaptcha(result.body);
        return;
      }
      if (result.body && result.body.authenticated) {
        challenge = null;
        document.getElementById("login-password").value = "";
        var panel = document.getElementById("captcha-panel");
        if (panel) panel.hidden = true;
        if (probeOnly) {
          form.hidden = true;
          var success = document.getElementById("probe-success");
          if (success) success.hidden = false;
          if (window.NativeBridge && typeof window.NativeBridge.clearCookies === "function") {
            window.NativeBridge.clearCookies();
          }
          return;
        }
        if (typeof window.KegeAppReload === "function") window.KegeAppReload();
        return;
      }
      setBusy(false);
      setError("登录结果无法确认");
    }, function () {
      if (probeOnly && window.NativeBridge && typeof window.NativeBridge.clearCookies === "function") {
        window.NativeBridge.clearCookies();
      }
      setBusy(false);
      setError("网络请求失败，请稍后重试");
    });
  });
  if (probeOnly) showLogin();
}());
