(function () {
  "use strict";

  // Offline policy only; callers must authenticate the HTTPS response, bound its read,
  // and reject redirects (or validate each destination before following it).
  const MAX_BYTES = 4096;
  const UNUSABLE_TEXT = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

  function invalid() {
    return new Error("Invalid about contact configuration");
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function trustedUrl(raw, hosts) {
    if (typeof raw !== "string" || raw.length > 2048 || !Array.isArray(hosts) ||
        /[\\\s\u0000-\u001f\u007f-\u009f]/u.test(raw)) throw invalid();
    // Match the raw authority too; URL normalises ports and some misleading spellings.
    const syntax = /^https:\/\/([A-Za-z0-9.-]+)(?::443)?(\/[^?#]*)?$/u.exec(raw);
    if (!syntax) throw invalid();
    let url;
    try {
      url = new URL(raw);
    } catch (_) {
      throw invalid();
    }
    if (url.hostname !== syntax[1].toLowerCase() ||
        !hosts.some(host => typeof host === "string" && host.toLowerCase() === url.hostname)) throw invalid();
    return url;
  }

  /** Check the configured metadata URL before any future network request. */
  function aboutDocumentUrl(raw, hosts) {
    const url = trustedUrl(raw, hosts);
    if (!url.pathname.endsWith("/about.json")) throw invalid();
    return url.href;
  }

  /** Null means no contact block; invalid config fails separately. Treat the label as plain text. */
  function readAboutContact(bytes, sourceUrl, hosts) {
    aboutDocumentUrl(sourceUrl, hosts);
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_BYTES) throw invalid();
    let config;
    try {
      config = JSON.parse(new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes));
    } catch (_) {
      throw invalid();
    }
    if (!isObject(config) || Object.keys(config).some(key => key !== "contact")) throw invalid();
    if (!hasOwn(config, "contact") || config.contact === null) return null;
    const {contact} = config;
    if (!isObject(contact) || Object.keys(contact).length !== 2 ||
        !hasOwn(contact, "label") || !hasOwn(contact, "url") ||
        typeof contact.label !== "string" || typeof contact.url !== "string" ||
        contact.label.length > 80 || UNUSABLE_TEXT.test(contact.label)) throw invalid();
    const label = contact.label.trim();
    if (!label && !contact.url.trim()) return null;
    if (!label) throw invalid();
    return {label, url: trustedUrl(contact.url, hosts).href};
  }

  const policy = Object.freeze({aboutDocumentUrl, readAboutContact});
  if (typeof module === "object" && module.exports) module.exports = policy;
  else window.KegeAboutConfig = policy;
}());
