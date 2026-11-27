(function () {
  "use strict";

  const host = "contact.example.invalid";
  const source = `https://${host}/about.json`;

  function renderAboutPreview(block, label, bytes, policy) {
    block.hidden = true;
    label.textContent = "";
    let contact;
    try {
      contact = policy.readAboutContact(bytes, source, [host]);
    } catch (_) {
      return;
    }
    if (!contact) return;
    // The fixture demonstrates visibility only; never create a navigable URL.
    label.textContent = contact.label;
    block.hidden = false;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {renderAboutPreview};
    return;
  }
  const block = document.getElementById("about-preview");
  const label = document.getElementById("about-preview-label");
  if (!block || !label || !window.KegeAboutConfig || typeof TextEncoder === "undefined") return;
  const fixture = {contact: {label: "项目反馈（示例）", url: `https://${host}/support`}};
  renderAboutPreview(block, label, new TextEncoder().encode(JSON.stringify(fixture)), window.KegeAboutConfig);
}());
