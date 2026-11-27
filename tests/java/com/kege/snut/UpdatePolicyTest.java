package com.kege.snut;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

public final class UpdatePolicyTest {
    private static final String HOST = "updates.example.invalid";
    private static final String SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    private static void check(boolean condition, String label) {
        if (!condition) throw new AssertionError(label);
    }

    private static InputStream bytes(String value) {
        return new ByteArrayInputStream(value.getBytes(StandardCharsets.US_ASCII));
    }

    public static void main(String[] args) throws IOException {
        check(UpdatePolicy.isNewer(1, 2), "newer version");
        check(!UpdatePolicy.isNewer(1, 1) && !UpdatePolicy.isNewer(3, 1), "same version or downgrade");
        check(!UpdatePolicy.isNewer(0, 1) && !UpdatePolicy.isNewer(1, -1), "invalid version");
        check(UpdatePolicy.isTrustedApkUrl("https://" + HOST + "/app.apk", HOST), "default HTTPS");
        check(UpdatePolicy.isTrustedApkUrl("https://UPDATES.example.invalid:443/d/app.apk", HOST), "explicit HTTPS");
        check(!UpdatePolicy.isTrustedApkUrl("https://" + HOST + "/app.apk", null), "unconfigured trust");
        for (String bad : new String[] {
            "http://" + HOST + "/app.apk", "https://" + HOST + ":9443/app.apk", "https://" + HOST + ":/app.apk",
            "https://" + HOST + ".example.invalid/app.apk", "https://name@" + HOST + "/app.apk",
            "https://" + HOST + "@other.example.invalid/app.apk", "https://" + HOST + "/app.apk?opaque=yes",
            "https://" + HOST + "/app.apk#section", "https://" + HOST + "/version.json", "//" + HOST + "/app.apk",
            "https://" + HOST + "/bad path.apk", "file:///app.apk"
        }) check(!UpdatePolicy.isTrustedApkUrl(bad, HOST), "reject unsafe URL");
        check(UpdatePolicy.matchesSha256(bytes("abc"), SHA, 3), "match at size limit");
        check(UpdatePolicy.matchesSha256(bytes("abc"), SHA.toUpperCase(Locale.ROOT), 16), "uppercase hash");
        check(!UpdatePolicy.matchesSha256(bytes("abx"), SHA, 16), "tampered bytes");
        check(!UpdatePolicy.matchesSha256(bytes("ab"), SHA, 16), "truncated bytes");
        check(!UpdatePolicy.matchesSha256(bytes("abc"), SHA, 2), "size limit");
        check(!UpdatePolicy.matchesSha256(bytes("abc"), SHA, Long.MAX_VALUE), "invalid limit");
        check(!UpdatePolicy.matchesSha256(bytes("abc"), "abc", 16), "invalid hash");
        check(!UpdatePolicy.matchesSha256(bytes(""),
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", 16), "empty artifact");
        try {
            UpdatePolicy.matchesSha256(new InputStream() {
                @Override public int read() throws IOException { throw new IOException("fixture interrupted"); }
            }, SHA, 16);
            throw new AssertionError("IO failure must not produce a valid result");
        } catch (IOException expected) { /* rejected */ }
    }
}
