// Browser adapter for the loopback/LAN bridge; the token stays in memory.
(function () {
  "use strict";
  var token = "";
  var waiters = [];
  var challenge = null;
  var gate = null;

  function page(id) {
    return document.getElementById(id);
  }
  function setPage(id) {
    ["boot", "fatal", "login", "app"].forEach(function (name) {
      var node = page(name);
      if (node) node.hidden = name !== id;
    });
  }
  function releaseWaiters() {
    var pending = waiters.slice();
    waiters = [];
    pending.forEach(function (resolve) { resolve(); });
  }
  function waitForToken() {
    if (token) return Promise.resolve();
    if (gate && gate.hidden) showGate("");
    return new Promise(function (resolve) { waiters.push(resolve); });
  }
  function makeGate() {
    if (gate) return gate;
    gate = document.createElement("main");
    gate.id = "bridge-unlock";
    gate.className = "entry network-entry";
    gate.hidden = true;
    var logo = document.createElement("svg");
    logo.className = "entry-logo";
    logo.setAttribute("aria-hidden", "true");
    logo.innerHTML = '<use href="#i-logo"></use>';
    var heading = document.createElement("h1");
    heading.textContent = "连接本机课格桥";
    var explanation = document.createElement("p");
    explanation.className = "subtitle";
    explanation.textContent = "输入本机终端显示的随机访问口令；口令不会上传或写入浏览器存储。";
    var form = document.createElement("form");
    form.className = "gate-card";
    form.noValidate = true;
    var label = document.createElement("label");
    label.htmlFor = "bridge-passcode";
    label.textContent = "本机访问口令";
    var input = document.createElement("input");
    input.id = "bridge-passcode";
    input.type = "password";
    input.autocomplete = "off";
    input.required = true;
    var error = document.createElement("p");
    error.id = "bridge-passcode-error";
    error.setAttribute("role", "alert");
    error.setAttribute("aria-live", "polite");
    error.hidden = true;
    var button = document.createElement("button");
    button.className = "primary";
    button.type = "submit";
    button.textContent = "验证并继续";
    form.appendChild(label);
    form.appendChild(input);
    form.appendChild(error);
    form.appendChild(button);
    var note = document.createElement("p");
    note.className = "gate-tip";
    note.textContent = "仅限可信的同一局域网；停止本机桥服务后访问口令失效。";
    gate.appendChild(logo);
    gate.appendChild(heading);
    gate.appendChild(explanation);
    gate.appendChild(form);
    gate.appendChild(note);
    document.body.insertBefore(gate, document.body.firstChild);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      verify(input.value.trim(), error, button, input);
    });
    return gate;
  }
  function showGate(message) {
    var node = makeGate();
    setPage("boot");
    page("boot").hidden = true;
    node.hidden = false;
    var error = page("bridge-passcode-error");
    error.textContent = message || "";
    error.hidden = !message;
    var input = page("bridge-passcode");
    if (input && !document.hidden) input.focus();
  }
  function verify(candidate, error, button, input) {
    if (!candidate) {
      error.textContent = "请输入本机访问口令";
      error.hidden = false;
      return;
    }
    button.disabled = true;
    button.textContent = "正在验证…";
    fetch("/api/health", {cache: "no-store", headers: {Authorization: "Bearer " + candidate}})
      .then(function (response) {
        if (!response.ok) throw new Error("口令无效或本机桥不可用");
        return response.json();
      }).then(function () {
        token = candidate;
        input.value = "";
        error.textContent = "";
        error.hidden = true;
        page("bridge-unlock").hidden = true;
        page("boot").hidden = false;
        releaseWaiters();
      }).catch(function () {
        error.textContent = "验证失败，请检查口令并重试";
        error.hidden = false;
        input.value = "";
        input.focus();
      }).finally(function () {
        button.disabled = false;
        button.textContent = "验证并继续";
      });
  }
  function authorizedFetch(path, body, method) {
    return waitForToken().then(function () {
      var options = {cache: "no-store", method: method, headers: {Authorization: "Bearer " + token}};
      if (body != null) {
        options.headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(body);
      }
      return fetch(path, options).then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (payload) {
          if (response.status === 403 && payload && payload.code === "BRIDGE_AUTH_REQUIRED") {
            token = "";
            showGate("访问口令已失效，请重新输入");
            return waitForToken().then(function () { return authorizedFetch(path, body, method); });
          }
          return {status: response.status, body: payload};
        });
      });
    });
  }
  window.KegeApi = {
    handle: function (path, body, method) {
      var target;
      try { target = new URL(path, location.origin); }
      catch (_) { return Promise.resolve({status: 400, body: {code: "BAD_REQUEST", error: "请求路径无效"}}); }
      if (target.origin !== location.origin || target.pathname.indexOf("/api/") !== 0) {
        return Promise.resolve({status: 404, body: {code: "NOT_FOUND", error: "接口不存在"}});
      }
      var requestMethod = (method || (body == null ? "GET" : "POST")).toUpperCase();
      var localPath = target.pathname + target.search;
      return authorizedFetch(localPath, body, requestMethod);
    }
  };

  function showCaptcha(result) {
    challenge = result && result.body && result.body.needCaptcha ? result.body : null;
    var panel = page("captcha-panel");
    if (panel) panel.hidden = !challenge;
    if (challenge) {
      page("captcha-image").src = challenge.imageDataUrl || "";
      page("login-captcha").value = "";
      page("login-captcha").focus();
    }
  }
  function loginError(text) {
    var node = page("login-error");
    node.textContent = text || "";
    node.hidden = !text;
  }
  window.KegeNetworkLogin = {
    show: function (result) {
      page("bridge-unlock").hidden = true;
      setPage("login");
      var title = page("login-title");
      if (title) title.textContent = "登录教务账号";
      var subtitle = document.querySelector("#login .subtitle");
      if (subtitle) subtitle.textContent = "通过本机桥只读读取教务课表";
      var warning = page("network-warning");
      if (warning) {
        warning.hidden = false;
        warning.textContent = "仅连接本机配置的教务认证与只读课表服务。Windows 使用当前用户 DPAPI 保存凭据；其他系统不保存凭据。";
      }
      var success = page("probe-success");
      if (success) success.hidden = true;
      if (!result && page("remember-credential")) page("remember-credential").checked = false;
      var form = page("login-form");
      if (form) form.hidden = false;
      loginError("");
      if (result && result.body && result.body.needCaptcha) showCaptcha(result);
      else {
        challenge = null;
        var panel = page("captcha-panel");
        if (panel) panel.hidden = true;
      }
    }
  };

  var form = page("login-form");
  if (form) form.addEventListener("submit", function (event) {
    event.preventDefault();
    var username = page("login-username").value.trim();
    var password = page("login-password").value;
    var captcha = page("login-captcha").value.trim();
    if (!challenge && (!username || !password)) {
      loginError("请输入账号和密码");
      return;
    }
    if (challenge && !captcha) {
      loginError("请输入图形验证码");
      return;
    }
    var button = page("login-submit");
    button.disabled = true;
    button.textContent = "正在连接…";
    loginError("");
    var requestBody = challenge ? {challengeId: challenge.challengeId, captcha: captcha} :
      {username: username, password: password, remember: !!(page("remember-credential") && page("remember-credential").checked)};
    window.KegeApi.handle("/api/login", requestBody, "POST").then(function (result) {
      if (result.status !== 200) {
        challenge = null;
        var panel = page("captcha-panel");
        if (panel) panel.hidden = true;
        page("login-password").value = "";
        loginError(result.body && result.body.error || "登录失败，请稍后重试");
        return;
      }
      if (result.body && result.body.needCaptcha) {
        showCaptcha(result);
        return;
      }
      if (result.body && result.body.authenticated) {
        challenge = null;
        page("login-password").value = "";
        var panel = page("captcha-panel");
        if (panel) panel.hidden = true;
        if (typeof window.KegeAppReload === "function") window.KegeAppReload();
        return;
      }
      loginError("登录结果无法确认");
    }).catch(function () {
      challenge = null;
      loginError("本机桥请求失败，请检查网络后重试");
    }).finally(function () {
      button.disabled = false;
      button.textContent = challenge ? "提交验证码" : "登录并读取课表";
    });
  });

  var fragment = location.hash || "";
  var match = /^#kege=([A-Za-z0-9_-]{32,})$/.exec(fragment);
  if (fragment) history.replaceState(null, "", location.pathname + location.search);
  makeGate();
  if (match) {
    showGate("");
    var input = page("bridge-passcode");
    input.value = match[1];
    verify(match[1], page("bridge-passcode-error"), document.querySelector("#bridge-unlock button"), input);
  } else {
    // The app's initial timetable call triggers the token gate after app.js loads.
  }
}());
