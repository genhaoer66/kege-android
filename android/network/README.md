# Network bridge (isolated)

This source set is for the future authenticated build only. It is intentionally
outside `android/src/` and is not collected by `scripts/build_apk.py`, so the
offline preview remains permission-free and cannot make network requests.

`NativeBridge.req(...)` performs one asynchronous request on a bounded executor,
keeps redirects visible to the JavaScript protocol layer, and returns response
bytes as `bodyBase64`. It does not parse school pages, store credentials, or
follow arbitrary navigation. The JavaScript session layer remains the owner of
login and parsing policy.
