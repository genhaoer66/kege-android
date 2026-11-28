"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {webcrypto} = require("node:crypto");
const {test} = require("node:test");
const {SessionClient, SessionError, parseLoginPage} = require("../web/native/session.js");
const {NativeApi} = require("../web/native/api.js");

const page = "<form><input id='cllt' value='fidoLogin'></form>" +
  "<form><input id='cllt' value='userNameLogin'><input id='execution' value='fixture-execution'>" +
  "<input id='pwdEncryptSalt' value='fixture-salt-16x'><input id='lt' value='fixture-lt'></form>";
const captchaPage = page + "<img id='captchaImg' src='/getCaptcha.htl'>";
const refreshedCaptchaPage = "<form><input id='cllt' value='userNameLogin'><input id='execution' value='captcha-execution'>" +
  "<input id='pwdEncryptSalt' value='fixture-salt-16y'><input id='lt' value='captcha-lt'></form>";

function fakeRequestFactory() {
  const calls = [];
  let captchaRejected = true;
  let loginPageCount = 0;
  return {
    calls,
    async request(options) {
      calls.push(options);
      const url = new URL(options.url);
      if (url.pathname === "/authserver/login" && options.method === "GET") {
        loginPageCount += 1;
        return {status: 200, url: options.url, body: loginPageCount === 1 ? page : refreshedCaptchaPage};
      }
      if (url.pathname === "/authserver/getCaptcha.htl") return {status: 200, url: options.url, body: Uint8Array.from([137, 80, 78, 71])};
      if (url.pathname === "/authserver/login" && options.method === "POST") {
        if (captchaRejected && !options.body.includes("captcha=")) return {status: 200, url: options.url, body: "<div id='msg'>验证码错误</div>"};
        captchaRejected = false;
        return {status: 200, url: "https://eams.example.invalid/eams/ssoLogin.action?ticket=fixture", body: "ok"};
      }
      if (url.pathname === "/eams/courseTableForStd.action") return {status: 200, url: options.url, body: "bg.form.addInput(form,\"ids\",\"701\");"};
      if (url.pathname === "/eams/courseTableForStd!courseTable.action") return {
        status: 200, url: options.url, body: fs.readFileSync(path.join(__dirname, "../contract/fixtures/preview.js"), "utf8")
      };
      throw new Error("unexpected fixture request " + options.url);
    }
  };
}

function redirectRequest() {
  const calls = [];
  return {
    calls,
    async request(options) {
      calls.push(options);
      const url = new URL(options.url);
      if (url.pathname === "/authserver/login" && options.method === "GET") return {status: 200, url: options.url, body: page};
      if (url.pathname === "/authserver/login" && options.method === "POST") return {
        status: 302, url: options.url, headers: {Location: "https://eams.example.invalid/eams/ssoLogin.action?ticket=fixture"}, body: ""
      };
      if (url.pathname === "/eams/ssoLogin.action") return {status: 200, url: options.url, body: "fixture"};
      throw new Error("unexpected redirect fixture request " + options.url);
    }
  };
}

function alwaysCaptchaRequest() {
  return {
    async request(options) {
      const url = new URL(options.url);
      if (url.pathname === "/authserver/login" && options.method === "GET") return {status: 200, url: options.url, body: page};
      if (url.pathname === "/authserver/getCaptcha.htl") return {status: 200, url: options.url, body: Uint8Array.from([137, 80, 78, 71])};
      if (url.pathname === "/authserver/login" && options.method === "POST") return {
        status: 200, url: options.url, body: "<div id='msg'>验证码错误</div>"
      };
      throw new Error("unexpected captcha fixture request " + options.url);
    }
  };
}

test("login page hardcodes account-password form values", function () {
  const parsed = parseLoginPage(captchaPage);
  assert.equal(parsed.cllt, "userNameLogin");
  assert.equal(parsed.dllt, "generalLogin");
  assert.equal(parsed.hasCaptcha, true);
});

test("session client returns captcha challenge then fetches the full timetable", async function () {
  const fake = fakeRequestFactory();
  const client = new SessionClient({
    authBase: "https://auth.example.invalid/authserver", eamsBase: "https://eams.example.invalid/eams",
    request: fake.request, minIntervalMs: 0, crypto: webcrypto
  });
  const challenge = await client.login("fixture-user", "fixture-password");
  assert.equal(challenge.needCaptcha, true);
  assert.match(challenge.imageDataUrl, /^data:image\/png;base64,/);
  const result = await client.submitCaptcha(challenge.challengeId, "2468");
  assert.equal(result.authenticated, true);
  const firstLogin = fake.calls.find(function (item) {
    return item.method === "GET" && item.url.includes("/authserver/login");
  });
  const loginPost = fake.calls.find(function (item) {
    return item.method === "POST" && item.url.includes("/authserver/login") && item.body.includes("captcha=");
  });
  const expectedService = "https://eams.example.invalid/eams/ssoLogin.action";
  assert.equal(new URL(firstLogin.url).searchParams.get("service"), expectedService);
  assert.equal(new URL(loginPost.url).searchParams.get("service"), expectedService);
  assert.equal(loginPost.headers.Referer,
    "https://auth.example.invalid/authserver/login?service=https%3A%2F%2Feams.example.invalid%2Feams%2FssoLogin.action");
  assert.equal(loginPost.headers.Origin, "https://auth.example.invalid");
  const captchaGet = fake.calls.find(function (item) { return item.url.includes("getCaptcha.htl"); });
  assert.ok(new URL(captchaGet.url).searchParams.has("_t"));
  assert.match(loginPost.body, /execution=captcha-execution/);
  assert.match(loginPost.body, /lt=captcha-lt/);
  const authFlow = fake.calls.filter(function (item) {
    return item.url.includes("/authserver/login") || item.url.includes("/authserver/getCaptcha.htl");
  }).map(function (item) {
    if (item.method === "POST") return item.body.includes("captcha=") ? "POST captcha" : "POST password";
    return item.url.includes("getCaptcha.htl") ? "GET captcha" : "GET login";
  });
  assert.deepEqual(authFlow, ["GET login", "POST password", "GET login", "GET captcha", "POST captcha"]);
  const table = await client.timetable("sample-term");
  assert.equal(table.unit_count, 10);
  const request = fake.calls.find(function (item) { return item.url.includes("courseTableForStd!courseTable.action"); });
  assert.match(request.body, /startWeek=&/);
  assert.match(request.body, /ids=701/);
  assert.doesNotMatch(request.body, /project%2Eid|project.id/);
});

test("auth HTTP URL is upgraded only for the configured auth host", async function () {
  const seen = [];
  const client = new SessionClient({authBase: "http://auth.example.invalid/authserver", eamsBase: "https://eams.example.invalid/eams",
    request: async function (options) { seen.push(options.url); return {status: 404, url: options.url, body: ""}; }, minIntervalMs: 0});
  await client._request("GET", "http://auth.example.invalid:80/login");
  assert.equal(seen[0], "https://auth.example.invalid/login");
});

test("captcha challenge IDs expire and rate-limit state is explicit", async function () {
  const fake = fakeRequestFactory();
  const client = new SessionClient({authBase: "https://auth.example.invalid/authserver", eamsBase: "https://eams.example.invalid/eams",
    request: fake.request, minIntervalMs: 0, crypto: webcrypto});
  const challenge = await client.login("fixture-user", "fixture-password");
  await assert.rejects(client.submitCaptcha("wrong-id", "2468"), function (error) {
    return error instanceof SessionError && error.code === "CAPTCHA_EXPIRED";
  });
});

test("session client follows only an allowed auth-to-EAMS redirect", async function () {
  const fake = redirectRequest();
  const client = new SessionClient({authBase: "https://auth.example.invalid/authserver", eamsBase: "https://eams.example.invalid/eams",
    request: fake.request, minIntervalMs: 0, crypto: webcrypto});
  const result = await client.login("fixture-user", "fixture-password");
  assert.equal(result.authenticated, true);
  assert.equal(fake.calls.filter(function (item) { return item.method === "GET"; }).length, 2);
});

test("login stops before an unapproved hop following the EAMS callback", async function (t) {
  const auth = "https://auth.example.invalid/authserver";
  const eams = "https://eams.example.invalid/eams";
  const cases = {
    path: eams + "/not-approved.action?marker=fixture-only",
    scheme: "http://eams.example.invalid/eams/courseTableForStd.action",
    port: "https://eams.example.invalid:9443/eams/courseTableForStd.action",
    origin: "https://other.example.invalid/eams/courseTableForStd.action",
    fragment: eams + "/courseTableForStd.action#fixture-only"
  };
  for (const [name, location] of Object.entries(cases)) {
    await t.test(name, async function () {
      const calls = [];
      const client = new SessionClient({authBase: auth, eamsBase: eams, minIntervalMs: 0, crypto: webcrypto,
        request: async function ({method, url}) {
          calls.push({method, path: new URL(url).pathname});
          if (calls.length === 1) return {status: 200, url, body: page};
          if (calls.length === 2) return {status: 302, url, headers: {Location: eams + "/ssoLogin.action"}};
          return {status: 302, url, headers: {Location: location}};
        }});
      await assert.rejects(client.login("fixture-user", "fixture-password"), function (error) {
        return error.code === "UPSTREAM_FAILED" && !error.message.includes("fixture-only") &&
          !error.message.includes("example.invalid");
      });
      assert.deepEqual(calls, [
        {method: "GET", path: "/authserver/login"},
        {method: "POST", path: "/authserver/login"},
        {method: "GET", path: "/eams/ssoLogin.action"}
      ]);
    });
  }
});

test("login permits the known relative EAMS timetable path after its callback", async function () {
  const eams = "https://eams.example.invalid/eams";
  const calls = [];
  const client = new SessionClient({authBase: "https://auth.example.invalid/authserver", eamsBase: eams,
    minIntervalMs: 0, crypto: webcrypto, request: async function ({url}) {
      calls.push(url);
      if (calls.length === 1) return {status: 200, url, body: page};
      if (calls.length === 2) return {status: 302, url, headers: {Location: eams + "/ssoLogin.action"}};
      if (calls.length === 3) return {status: 302, url, headers: {Location: "courseTableForStd.action"}};
      return {status: 200, url, body: "fixture"};
    }});
  assert.deepEqual(await client.login("fixture-user", "fixture-password"), {authenticated: true});
  assert.equal(calls[3], eams + "/courseTableForStd.action");
});

test("login stops on redirect statuses that preserve the form submission", async function () {
  const eams = "https://eams.example.invalid/eams";
  for (const status of [307, 308]) {
    const calls = [];
    const client = new SessionClient({authBase: "https://auth.example.invalid/authserver", eamsBase: eams,
      minIntervalMs: 0, crypto: webcrypto, request: async function ({method, url}) {
        calls.push(method);
        if (method === "GET") return {status: 200, url, body: page};
        return {status, url, headers: {Location: eams + "/ssoLogin.action"}};
      }});
    await assert.rejects(client.login("fixture-user", "fixture-password"), {code: "UPSTREAM_FAILED"});
    assert.deepEqual(calls, ["GET", "POST"]);
  }
});

test("three rejected captcha submissions end the challenge", async function () {
  const fake = alwaysCaptchaRequest();
  const client = new SessionClient({authBase: "https://auth.example.invalid/authserver", eamsBase: "https://eams.example.invalid/eams",
    request: fake.request, minIntervalMs: 0, crypto: webcrypto});
  let challenge = await client.login("fixture-user", "fixture-password");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    challenge = await client.submitCaptcha(challenge.challengeId, "wrong");
    assert.equal(challenge.needCaptcha, true);
  }
  await assert.rejects(client.submitCaptcha(challenge.challengeId, "wrong"), function (error) {
    return error instanceof SessionError && error.code === "CAPTCHA_LIMIT";
  });
});
test("login success must match the configured EAMS origin including port", async function () {
  const client = new SessionClient({
    authBase: "https://auth.example.invalid/authserver",
    eamsBase: "http://eams.example.invalid:9080/eams",
    service: "http://eams.example.invalid:9080/eams/ssoLogin.action",
    minIntervalMs: 0,
    crypto: webcrypto,
    request: async function (options) {
      if (options.method === "GET") return {status: 200, url: options.url, body: page};
      return {status: 200, url: "http://eams.example.invalid:9999/eams/ssoLogin.action", body: "wrong origin"};
    }
  });
  await assert.rejects(client.login("fixture-user", "fixture-password"), function (error) {
    return error.code === "AUTH_REJECTED";
  });
});

for (const eamsProtocol of ["https:", "http:"]) {
  test(`observed two-hop CAS callback fails closed with ${eamsProtocol} EAMS configuration`, async function () {
    const callback = "http://eams.example.invalid/eams/ssoLogin.action";
    const ticket = "fixture-cas-sensitive-marker";
    const calls = [];
    const client = new SessionClient({
      authBase: "https://auth.example.invalid/authserver",
      eamsBase: `${eamsProtocol}//eams.example.invalid/eams`,
      minIntervalMs: 0, crypto: webcrypto,
      async request({method, url}) {
        const target = new URL(url);
        calls.push([method, target.protocol, target.pathname, target.searchParams.has("ticket")]);
        if (method === "GET" && target.pathname === "/authserver/login") {
          return {status: 200, url, body: page};
        }
        if (method === "POST" && target.pathname === "/authserver/login") {
          return {status: 302, url, headers: {Location: `${callback}?ticket=${ticket}`}};
        }
        if (method === "GET" && target.pathname === "/eams/ssoLogin.action") {
          return {status: 302, url, headers: {
            Location: target.searchParams.has("ticket") ? callback : "/eams/homeExt.action"
          }};
        }
        assert.fail("unexpected upstream request");
      }
    });
    const cached = Object.freeze({semesterId: "fixture-term", updatedAt: "2026-11-24T08:00:00Z"});
    const api = new NativeApi({session: client, semesterId: cached.semesterId, autoRestore: false, store: {
      async loadSnapshot() { return cached; },
      async saveSnapshot() { assert.fail("must not overwrite the local timetable"); },
      async saveCredentials() { assert.fail("must not persist credentials after failed login"); },
      async clear() { assert.fail("must not delete the local timetable"); }
    }});
    const result = await api.handle("/api/login", {username: "fixture-user", password: "fixture-password"}, "POST");
    assert.deepEqual(result, {status: 502, body: {code: "UPSTREAM_FAILED", error: "认证重定向目标不在只读白名单"}});
    assert.equal(api.authenticated, false);
    assert.equal(api.pendingCredentials, null);
    assert.deepEqual(await api.handle("/api/timetable", null, "GET"), {
      status: 200, body: {...cached, stale: true}
    });
    const authCalls = [
      ["GET", "https:", "/authserver/login", false],
      ["POST", "https:", "/authserver/login", false]
    ];
    // The HTTPS configuration blocks before sending a ticket over HTTP. The
    // legacy HTTP test configuration reproduces both hops but never sends the
    // homepage request; it must not be mistaken for protected transport.
    assert.deepEqual(calls, eamsProtocol === "https:" ? authCalls : authCalls.concat([
      ["GET", "http:", "/eams/ssoLogin.action", true],
      ["GET", "http:", "/eams/ssoLogin.action", false]
    ]));
  });
}
