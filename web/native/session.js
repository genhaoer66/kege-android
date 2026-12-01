(function () {
"use strict";

// 会话层只编排协议；Cookie、线程和实际 socket 由 Android 原生请求层拥有。
// request(options) 必须返回 {status, url, headers, body}，body 为字符串或 Uint8Array。
const cryptoApi = typeof require === "function" ? require("./crypto.js") : globalThis.KegeCrypto;
const parseTimetable = typeof require === "function" ? require("./parse_timetable.js") : globalThis.parseTimetable;

class SessionError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = "SessionError";
    this.code = code;
    this.details = details || null;
  }
}

function inputValue(html, id) {
  const pattern = new RegExp("<input\\b[^>]*?(?:id|name)=[\\\"']" + id +
    "[\\\"'][^>]*?value=[\\\"']([^\\\"']*)[\\\"']", "i");
  const reverse = new RegExp("<input\\b[^>]*?value=[\\\"']([^\\\"']*)[\\\"'][^>]*?(?:id|name)=[\\\"']" +
    id + "[\\\"']", "i");
  const match = pattern.exec(html) || reverse.exec(html);
  return match ? match[1] : "";
}

function captchaSwitch(html) {
  const values = [];
  // Scan inert inline script text; strings and comments are consumed before
  // looking for an assignment, and ambiguous declarations are not trusted.
  const tokens = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|<!--[^\r\n]*|-->[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|(?<![\w$.])captchaSwitch\s*=(?!=|>)/g;
  for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\s(?:src|type)\s*=/i.test(attributes)) {
      if (/\ssrc\s*=/i.test(attributes) || !/\stype\s*=\s*(?:"(?:text|application)\/javascript"|'(?:text|application)\/javascript'|(?:text|application)\/javascript(?=\s|$))/i.test(attributes)) continue;
    }
    for (const token of body.matchAll(tokens)) {
      if (!token[0].startsWith("captchaSwitch")) continue;
      const value = /^\s*(?:"([01])"|'([01])'|([01]))(?=[^\S\r\n]*(?:[;,}\r\n]|\/\/|\/\*|$))/.exec(body.slice(token.index + token[0].length));
      values.push(value?.[1] ?? value?.[2] ?? value?.[3]);
    }
  }
  return values.length === 1 ? values[0] ?? null : null;
}

function parseLoginPage(html) {
  const uncommented = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<!--[\s\S]*?(?:-->|$)/gi, (tag) => tag.startsWith("<!--") ? "" : tag);
  const markup = uncommented.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "");
  const captchaImage = [...markup.matchAll(/<img\b[^>]*>/gi)].find(([tag]) =>
    /\sid\s*=\s*(?:"captchaImg"|'captchaImg'|captchaImg(?=[\s/>]))/i.test(tag));
  const source = captchaImage?.[0].match(/\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const hasCaptchaSource = Boolean(source && (source[1] ?? source[2] ?? source[3]).trim());
  const switchValue = captchaSwitch(uncommented);
  const captcha = hasCaptchaSource || (captchaImage ? (switchValue === null ? null : switchValue === "1") : false);
  return {
    execution: inputValue(html, "execution"),
    pwdEncryptSalt: inputValue(html, "pwdEncryptSalt"),
    lt: inputValue(html, "lt"),
    cllt: "userNameLogin",
    dllt: "generalLogin",
    hasCaptcha: captcha, hasCaptchaSource, captchaSwitch: switchValue
  };
}

function matchesEndpoint(target, endpoint) {
  return !target.username && !target.password && !target.hash &&
    target.origin === endpoint.origin && target.pathname === endpoint.pathname;
}
function isEamsUrl(url, eamsBase) { return new URL(url).origin === new URL(eamsBase).origin; }
function formBody(values) {
  return new URLSearchParams(values).toString();
}
function textBody(body) {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  return body == null ? "" : String(body);
}
function bytesToDataUrl(body, contentType) {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  let binary = "";
  for (const value of bytes || []) binary += String.fromCharCode(value);
  const encoded = typeof btoa === "function" ? btoa(binary) : Buffer.from(bytes).toString("base64");
  return "data:" + (contentType || "image/png") + ";base64," + encoded;
}

class SessionClient {
  constructor(options) {
    const settings = options || {};
    if (typeof settings.request !== "function") throw new TypeError("request is required");
    this.request = settings.request;
    this.authBase = settings.authBase.replace(/\/$/, "");
    this.eamsBase = settings.eamsBase.replace(/\/$/, "");
    this.service = settings.service || this.eamsBase + "/ssoLogin.action";
    this.minInterval = Math.max(0, settings.minIntervalMs == null ? 3000 : settings.minIntervalMs);
    this.crypto = settings.crypto || null;
    this.sleep = settings.sleep || function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
    this.now = settings.now || function () { return Date.now(); };
    this.lastByHost = new Map();
    this.requestTails = new Map();
    this.timetablePage = null;
    this.maxCaptchaAttempts = settings.maxCaptchaAttempts || 3;
    this.challenge = null;
  }

  _transportUrl(url) {
    const target = new URL(url);
    const auth = new URL(this.authBase);
    if (target.protocol === "http:" && target.hostname.toLowerCase() === auth.hostname.toLowerCase() &&
        (target.port === "" || target.port === "80")) {
      target.protocol = "https:";
      target.port = "";
    }
    return target;
  }

  _isAuthLogin(target) {
    return matchesEndpoint(this._transportUrl(target), this._transportUrl(this.authBase + "/login"));
  }

  _isEamsReadOnlyLoginTarget(target) {
    return ["/ssoLogin.action", "/courseTableForStd.action"].some((path) =>
      matchesEndpoint(target, new URL(this.eamsBase + path)));
  }

  _redirectTarget(location, base) {
    try {
      return new URL(location, base);
    } catch (_) {
      throw new SessionError("UPSTREAM_FAILED", "重定向目标地址无效");
    }
  }

  async _request(method, url, options) {
    const target = this._transportUrl(url);
    const key = target.hostname.toLowerCase();
    const previousRequest = this.requestTails.get(key) || Promise.resolve();
    const pending = previousRequest.catch(function () {}).then(async () => {
      const previous = this.lastByHost.get(key);
      const remaining = previous == null ? 0 : this.minInterval - (this.now() - previous);
      if (remaining > 0) await this.sleep(remaining);
      this.lastByHost.set(key, this.now());
      return this.request(Object.assign({method, url: target.toString()}, options || {}));
    });
    this.requestTails.set(key, pending.then(function () {}, function () {}));
    return pending;
  }

  async _readTimetablePage() {
    this.timetablePage = null;
    const url = this.eamsBase + "/courseTableForStd.action";
    const response = await this._request("GET", url);
    const raw = textBody(response.body);
    if (response.status === 429 || /过快点击/.test(raw)) {
      throw new SessionError("RATE_LIMITED", "请求过快，请稍后再试");
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const headers = response.headers || {};
      const location = headers.Location || headers.location;
      if (location) {
        const target = this._redirectTarget(location, response.url || url);
        if (this._isAuthLogin(target)) return null;
      }
      throw new SessionError("UPSTREAM_FAILED", "课表页重定向未获支持");
    }
    if (response.status === 401 || response.status === 403) return null;
    if (response.status !== 200) throw new SessionError("UPSTREAM_FAILED", "课表页请求未成功");
    if (response.url && !isEamsUrl(response.url, this.eamsBase)) return null;
    const matches = [...raw.matchAll(/addInput\s*\(\s*form\s*,\s*["']ids["']\s*,\s*["'](\d+)["']\s*\)/g)];
    if (!matches.length) {
      if (/id=["']cllt["']|name=["']username["']|authserver\/login/i.test(raw)) return null;
      throw new SessionError("INVALID_UPSTREAM_DATA", "课表页缺少记录编号");
    }
    this.timetablePage = {response, ids: matches[0][1]};
    return this.timetablePage;
  }

  async hasEamsSession() {
    return Boolean(await this._readTimetablePage());
  }

  async silentSso() {
    const url = this.authBase + "/login?" + new URLSearchParams({service: this.service}).toString();
    const response = await this._request("GET", url);
    const raw = textBody(response.body);
    if (response.status === 429 || /过快点击/.test(raw)) {
      throw new SessionError("RATE_LIMITED", "认证服务请求过快，请稍后再试");
    }
    const final = await this._followLoginRedirects(response, url);
    if (this._success(final)) return true;
    if (final.status >= 500) throw new SessionError("UPSTREAM_FAILED", "静默认证服务暂不可用");
    if (final.status === 401 || final.status === 403 || final.status === 200) return false;
    return false;
  }

  async restoreSession(credentials) {
    if (await this.hasEamsSession()) return {authenticated: true, restoredBy: "cookie"};
    if (await this.silentSso() && await this.hasEamsSession()) {
      return {authenticated: true, restoredBy: "sso"};
    }
    const saved = typeof credentials === "function" ? await credentials() : credentials;
    if (!saved || typeof saved.username !== "string" ||
        typeof saved.password !== "string" || !saved.username || !saved.password) {
      return {authenticated: false};
    }
    const result = await this.login(saved.username, saved.password);
    return Object.assign({}, result, {restoredBy: "credentials"});
  }

  async _prepare() {
    const url = this.authBase + "/login?" + new URLSearchParams({service: this.service}).toString();
    const response = await this._request("GET", url);
    if (response.status === 429 || /过快点击/.test(textBody(response.body))) {
      throw new SessionError("RATE_LIMITED", "认证服务请求过快，请稍后再试");
    }
    if (response.status !== 200) throw new SessionError("UPSTREAM_FAILED", "无法读取认证页面");
    const params = parseLoginPage(textBody(response.body));
    if (!params.execution) throw new SessionError("INVALID_UPSTREAM_DATA", "认证页面缺少 execution");
    return params;
  }

  _success(response) { return response.status >= 200 && response.status < 300 && isEamsUrl(response.url, this.eamsBase); }

  async _captchaResult(message, attempts) {
    // CAS login parameters are one-time. Match the source client: refresh the
    // form first, then fetch its captcha, and submit both together.
    const params = await this._prepare();
    const image = await this._request("GET", this.authBase + "/getCaptcha.htl?_t=" + Date.now());
    if (image.status === 429 || /过快点击/.test(textBody(image.body))) {
      throw new SessionError("RATE_LIMITED", "认证服务请求过快，请稍后再试");
    }
    if (image.status !== 200) throw new SessionError("UPSTREAM_FAILED", "无法读取验证码图片");
    const id = cryptoApi.randomString(24);
    this.challenge = {id, attempts: attempts || 0, params};
    const headers = image.headers || {};
    return {needCaptcha: true, challengeId: id,
      imageDataUrl: bytesToDataUrl(image.body, headers["Content-Type"] || headers["content-type"] || "image/png"), message};
  }

  async _followLoginRedirects(response, firstUrl, submittedForm) {
    let current = response;
    let url = firstUrl;
    for (let hops = 0; hops < 5; hops += 1) {
      if (current.status === 429 || /过快点击/.test(textBody(current.body))) {
        throw new SessionError("RATE_LIMITED", "认证服务请求过快，请稍后再试");
      }
      if (![301, 302, 303, 307, 308].includes(current.status)) return current;
      const headers = current.headers || {};
      const location = headers.Location || headers.location;
      if (!location) break;
      if (hops === 0 && submittedForm && [307, 308].includes(current.status)) {
        throw new SessionError("UPSTREAM_FAILED", "已停止认证表单重定向");
      }
      const next = this._redirectTarget(location, current.url || url);
      if (!this._isAuthLogin(next) && !this._isEamsReadOnlyLoginTarget(next)) {
        throw new SessionError("UPSTREAM_FAILED", "认证重定向目标不在只读白名单");
      }
      url = next.toString();
      current = await this._request("GET", url);
    }
    if ([301, 302, 303, 307, 308].includes(current.status)) {
      throw new SessionError("UPSTREAM_FAILED", "认证重定向次数超限或目标缺失");
    }
    if (current.status === 429 || /过快点击/.test(textBody(current.body))) {
      throw new SessionError("RATE_LIMITED", "认证服务请求过快，请稍后再试");
    }
    return current;
  }

  async _submit(params, username, password, captcha, attempts) {
    const encrypted = await cryptoApi.encryptPassword(password, params.pwdEncryptSalt,
      this.crypto ? {crypto: this.crypto} : undefined);
    const loginUrl = this.authBase + "/login?" +
      new URLSearchParams({service: this.service}).toString();
    const response = await this._request("POST", loginUrl, {
        headers: {"Content-Type": "application/x-www-form-urlencoded",
          // 金智认证有时会校验来源；与源项目保持一致。
          "Referer": loginUrl,
          "Origin": new URL(this.authBase).origin},
        body: formBody({username, password: encrypted, _eventId: "submit", cllt: params.cllt,
          dllt: params.dllt, lt: params.lt, execution: params.execution, _encoded: "false",
          ...(captcha ? {captcha} : {})})
      });
    if (response.status === 429 || /过快点击/.test(textBody(response.body))) {
      throw new SessionError("RATE_LIMITED", "认证服务请求过快，请稍后再试");
    }
    const final = await this._followLoginRedirects(response, loginUrl, true);
    const body = textBody(final.body);
    if (this._success(final)) return {authenticated: true};
    if (/验证码|captcha/i.test(body)) {
      const used = captcha ? (attempts || 0) + 1 : (attempts || 0);
      if (used >= this.maxCaptchaAttempts) {
        this.challenge = null;
        throw new SessionError("CAPTCHA_LIMIT", "验证码错误次数过多，请稍后重试");
      }
      return this._captchaResult("需要输入图形验证码", used);
    }
    throw new SessionError("AUTH_REJECTED", captcha ?
      "认证未通过；可能是账号、密码或验证码问题，请核对后重试" : "账号或密码未通过认证");
  }

  async login(username, password) {
    this.username = username;
    this.password = password;
    try {
      const result = await this._submit(await this._prepare(), username, password, "");
      if (result.authenticated) this.clearCredentials();
      return result;
    } catch (error) {
      if (error.code !== "RATE_LIMITED") this.clearCredentials();
      throw error;
    }
  }

  async submitCaptcha(challengeId, captcha) {
    if (!this.challenge || challengeId !== this.challenge.id) throw new SessionError("CAPTCHA_EXPIRED", "验证码挑战已失效");
    if (!captcha) throw new SessionError("CAPTCHA_REJECTED", "验证码不能为空");
    const attempts = this.challenge.attempts;
    try {
      const result = await this._submit(this.challenge.params, this.username, this.password, captcha, attempts);
      if (result.authenticated) {
        this.challenge = null;
        this.clearCredentials();
      }
      return result;
    } catch (error) {
      if (error.code === "CAPTCHA_LIMIT" || error.code === "CAPTCHA_EXPIRED" || error.code === "AUTH_REJECTED") {
        this.clearCredentials();
      }
      throw error;
    }
  }

  clearCredentials() {
    this.username = "";
    this.password = "";
    this.challenge = null;
    this.timetablePage = null;
  }

  async timetable(semesterId) {
    const page = this.timetablePage || await this._readTimetablePage();
    this.timetablePage = null;
    if (!page) throw new SessionError("AUTH_REQUIRED", "课表页需要登录");
    const body = formBody({ignoreHead: "1", "setting.kind": "std", startWeek: "",
      "semester.id": String(semesterId), ids: page.ids});
    const response = await this._request("POST", this.eamsBase + "/courseTableForStd!courseTable.action", {
      headers: {"Content-Type": "application/x-www-form-urlencoded"}, body
    });
    const raw = textBody(response.body);
    if (response.status === 429 || /过快点击/.test(raw)) throw new SessionError("RATE_LIMITED", "请求过快，请稍后再试");
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const headers = response.headers || {};
      const location = headers.Location || headers.location;
      if (location) {
        const target = this._redirectTarget(location, response.url || this.eamsBase);
        if (this._isAuthLogin(target)) {
          throw new SessionError("AUTH_REQUIRED", "课表会话已失效");
        }
      }
    }
    if (response.status === 401 || response.status === 403 ||
        (response.url && !isEamsUrl(response.url, this.eamsBase)) || /没有权限/.test(raw)) {
      throw new SessionError("AUTH_REQUIRED", "课表会话已失效");
    }
    if (response.status !== 200) throw new SessionError("UPSTREAM_FAILED", "课表请求未成功");
    // This parser also serves offline fixtures and returns [] on text it cannot
    // recognise. Treat an empty result from the network as unverified until the
    // school’s actual empty-table response has been independently identified.
    const declaredUnits = /\bvar\s+unitCount\s*=\s*(\d+)\s*;/.exec(raw);
    const units = declaredUnits ? Number(declaredUnits[1]) : 0;
    if (!Number.isSafeInteger(units) || units < 1 || !/\bnew\s+TaskActivity\s*\(/.test(raw)) {
      throw new SessionError("INVALID_UPSTREAM_DATA", "无法确认教务课表响应，未更新课表");
    }
    const timetable = parseTimetable(raw);
    if (!timetable.courses.length) {
      throw new SessionError("INVALID_UPSTREAM_DATA", "无法确认教务课表响应，未更新课表");
    }
    return timetable;
  }
}

const api = {SessionClient, SessionError, parseLoginPage};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeSession = api;
}());
