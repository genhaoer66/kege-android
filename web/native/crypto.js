(function () {
"use strict";

// 认证协议要求随机前缀和随机 IV；这里仅负责字节级加密，不保存密码，
// 也不负责请求。随机源可注入测试替身，但生产默认使用 Web Crypto。
const AES_CHARS = "ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678";

function runtimeCrypto() {
  if (typeof globalThis !== "undefined" && globalThis.crypto) return globalThis.crypto;
  throw new Error("Web Crypto API is required");
}

function randomString(length, cryptoObject) {
  const source = cryptoObject || runtimeCrypto();
  const values = new Uint32Array(length);
  source.getRandomValues(values);
  let result = "";
  for (let index = 0; index < length; index += 1) {
    result += AES_CHARS[values[index] % AES_CHARS.length];
  }
  return result;
}

function bytesToBase64(bytes) {
  if (typeof btoa === "function") {
    let binary = "";
    for (const value of bytes) binary += String.fromCharCode(value);
    return btoa(binary);
  }
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  throw new Error("No Base64 encoder is available");
}

function base64ToBytes(value) {
  if (typeof atob === "function") {
    const binary = atob(value);
    return Uint8Array.from(binary, function (character) { return character.charCodeAt(0); });
  }
  if (typeof Buffer !== "undefined") return Uint8Array.from(Buffer.from(value, "base64"));
  throw new Error("No Base64 decoder is available");
}

async function encryptAesCbc(plaintext, keyText, ivText, cryptoObject) {
  const source = cryptoObject || runtimeCrypto();
  const encoder = new TextEncoder();
  const key = await source.subtle.importKey(
    "raw", encoder.encode(keyText.trim()), {name: "AES-CBC"}, false, ["encrypt"]
  );
  const encrypted = await source.subtle.encrypt(
    {name: "AES-CBC", iv: encoder.encode(ivText)}, key, encoder.encode(plaintext)
  );
  return bytesToBase64(new Uint8Array(encrypted));
}

/** Encrypt the same value expected by the CAS login page. */
async function encryptPassword(password, salt, options) {
  if (!salt) return password;
  const settings = options || {};
  const source = settings.crypto || runtimeCrypto();
  const makeRandom = settings.randomString || function (length) {
    return randomString(length, source);
  };
  const prefix = makeRandom(64);
  const iv = makeRandom(16);
  if (prefix.length !== 64 || iv.length !== 16) throw new Error("Invalid random string length");
  return encryptAesCbc(prefix + password, salt, iv, source);
}

const api = {AES_CHARS, base64ToBytes, encryptAesCbc, encryptPassword, randomString};
if (typeof module !== "undefined") module.exports = api;
else globalThis.KegeCrypto = api;
}());
