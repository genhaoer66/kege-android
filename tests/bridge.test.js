"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {createNativeRequest, decodeBase64} = require("../web/native/bridge.js");

function base64(value) { return Buffer.from(value, "utf8").toString("base64"); }

test("bridge adapter forwards request fields and decodes response bytes", async function () {
  const calls = [];
  const root = {
    NativeBridge: {req: function (id, method, url, body, referer, headers) {
      calls.push({id, method, url, body, referer, headers});
      setImmediate(function () { root.__kegeNativeCallback(id, {
        status: 201, url, headers: {"Content-Type": "text/plain"}, bodyBase64: base64("fixture body")
      }); });
    }}
  };
  const request = createNativeRequest(root);
  const result = await request({method: "post", url: "http://fixture.invalid/submit", body: "a=1",
    referer: "http://fixture.invalid/", headers: {"Content-Type": "application/x-www-form-urlencoded"}});
  assert.deepEqual(result.body, Uint8Array.from(Buffer.from("fixture body", "utf8")));
  assert.equal(result.status, 201);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    id: calls[0].id, method: "POST", url: "http://fixture.invalid/submit", body: "a=1",
    referer: "http://fixture.invalid/", headers: '{"Content-Type":"application/x-www-form-urlencoded"}'
  });
});

test("concurrent callbacks are matched by unique request IDs", async function () {
  const root = {NativeBridge: {req: function (id) {
    const delay = id.endsWith("1") ? 5 : 0;
    const url = "https://fixture.invalid/" + id.slice(-1);
    setTimeout(function () { root.__kegeNativeCallback(id, {status: 200, url, bodyBase64: base64(url)}); }, delay);
  }}};
  const request = createNativeRequest(root);
  const results = await Promise.all([request({method: "GET", url: "https://fixture.invalid/1"}),
    request({method: "GET", url: "https://fixture.invalid/2"})]);
  assert.equal(new TextDecoder().decode(results[0].body), results[0].url);
  assert.equal(new TextDecoder().decode(results[1].body), results[1].url);
});

test("bridge preserves native error status as a response", async function () {
  const root = {NativeBridge: {req: function (id) {
    root.__kegeNativeCallback(id, {status: 599, error: "TimeoutException", bodyBase64: ""});
  }}};
  const result = await createNativeRequest(root)({method: "GET", url: "https://fixture.invalid/timeout"});
  assert.equal(result.status, 599);
  assert.equal(result.error, "TimeoutException");
});

test("invalid bridge inputs fail locally and Base64 decoding stays byte exact", async function () {
  assert.deepEqual(decodeBase64("AAH/"), Uint8Array.from([0, 1, 255]));
  const request = createNativeRequest({NativeBridge: {req: function () {}}});
  await assert.rejects(request({method: "GET"}), /method and url/);
});
