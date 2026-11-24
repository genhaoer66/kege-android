"use strict";

const assert = require("node:assert/strict");
const {webcrypto} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const path = require("node:path");
const {test} = require("node:test");

const vectors = JSON.parse(execFileSync(process.env.PYTHON || "python", [
  path.join(__dirname, "aes_vectors.py")
], {encoding: "utf8"}));

for (const [index, vector] of vectors.entries()) {
  test("AES-CBC/PKCS7 vector " + (index + 1), async function () {
    const plain = Buffer.from(vector.message, "hex");
    const algorithm = {name: "AES-CBC", iv: Buffer.from(vector.iv, "hex")};
    const key = await webcrypto.subtle.importKey("raw", Buffer.from(vector.key, "hex"),
      "AES-CBC", false, ["encrypt"]);
    const actual = await webcrypto.subtle.encrypt(algorithm, key, plain);
    assert.deepEqual(Buffer.from(actual), Buffer.from(vector.expected, "hex"));
    assert.equal(actual.byteLength, (Math.floor(plain.length / 16) + 1) * 16);
  });
}
