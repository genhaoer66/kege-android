"use strict";

const assert = require("node:assert/strict");
const {webcrypto} = require("node:crypto");
const {test} = require("node:test");
const cryptoApi = require("../web/native/crypto.js");

function fixedRandom(length) {
  return length === 64 ? "A".repeat(64) : "B".repeat(length);
}

test("empty salt preserves the plaintext without invoking Web Crypto", async function () {
  assert.equal(await cryptoApi.encryptPassword("fixture-password", ""), "fixture-password");
});

test("CAS password encryption decrypts to the random prefix plus password", async function () {
  const salt = "fixture-salt-16x";
  const encrypted = await cryptoApi.encryptPassword("fixture-password", salt, {
    crypto: webcrypto, randomString: fixedRandom
  });
  assert.notEqual(encrypted, "fixture-password");
  const key = await webcrypto.subtle.importKey("raw", new TextEncoder().encode(salt),
    {name: "AES-CBC"}, false, ["decrypt"]);
  const iv = new TextEncoder().encode("B".repeat(16));
  const decrypted = await webcrypto.subtle.decrypt({name: "AES-CBC", iv}, key,
    cryptoApi.base64ToBytes(encrypted));
  assert.equal(new TextDecoder().decode(decrypted), "A".repeat(64) + "fixture-password");
});

test("AES-CBC helper rejects a random IV with the wrong byte length", async function () {
  await assert.rejects(
    cryptoApi.encryptAesCbc("fixture", "fixture-salt-16x", "short", webcrypto),
    /OperationError|length/i
  );
});
