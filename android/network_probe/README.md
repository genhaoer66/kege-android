# Isolated Android network probe

This APK is a disposable test artifact, not the app preview and not a school
client. It contains `INTERNET` permission plus a network-security policy that
trusts one temporary CA and permits cleartext only for the emulator host alias
`10.0.2.2`. The corresponding HTTP/HTTPS fixture binds to host loopback only.

`python scripts/build_network_probe.py --openssl <openssl-path>` creates a
short-lived CA, an IP-SAN server certificate for `10.0.2.2`, and the probe APK.
The private key and generated certificates stay under ignored `build/` files.
`python scripts/check_android_probe.py emulator-5558` starts the local fixture
and checks the Android bridge callback, explicit HTTPS-to-HTTP redirect, Secure
and path-scoped cookie handling, then HTTPS reuse, persistent storage and clear.
The checker only targets Android emulators. Never upload this APK, import its CA
into the system store, or use it with real school URLs or credentials.

The offline preview is built separately and must remain without network
permission, network-security XML, or probe assets.