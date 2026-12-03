package com.kege.snut;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;

public final class WebBundlePolicyTest {
    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }

    public static void main(String[] args) throws Exception {
        URI bundleUri = WebBundlePolicy.deriveBundleManifestUri(
                URI.create("https://060131.xyz/static/updates/version.json"));
        check("https://060131.xyz/static/updates/bundle.json".equals(bundleUri.toString()),
                "derived bundle URI mismatch: " + bundleUri);

        check(WebBundlePolicy.isAllowedAssetPath("style.css"), "style.css should be allowed");
        check(WebBundlePolicy.isAllowedAssetPath("native/direct_app.js"), "native js should be allowed");
        check(WebBundlePolicy.isAllowedAssetPath("native/parse_profile.js"), "parse_profile js should be allowed");
        check(!WebBundlePolicy.isAllowedAssetPath("../evil.js"), "traversal rejected");
        check(!WebBundlePolicy.isAllowedAssetPath("/style.css"), "leading slash rejected");
        check(!WebBundlePolicy.isAllowedAssetPath("native/unknown.js"), "unknown path rejected");

        check(WebBundlePolicy.isTrustedAssetUrl(
                "https://060131.xyz/static/updates/bundle-r2/style.css", "060131.xyz"),
                "same-host HTTPS CSS accepted");
        check(!WebBundlePolicy.isTrustedAssetUrl(
                "http://060131.xyz/static/updates/bundle-r2/style.css", "060131.xyz"),
                "HTTP rejected");
        check(!WebBundlePolicy.isTrustedAssetUrl(
                "https://evil.example/static/updates/bundle-r2/style.css", "060131.xyz"),
                "cross-host rejected");
        check(!WebBundlePolicy.isTrustedAssetUrl(
                "https://060131.xyz/static/updates/bundle-r2/style.css?v=2", "060131.xyz"),
                "query rejected");

        int base = WebBundlePolicy.BUNDLED_REVISION;
        check(WebBundlePolicy.isOfferApplicable(4, base, base + 1, 4), "newer rev on compatible app accepted");
        check(!WebBundlePolicy.isOfferApplicable(4, base + 1, base + 1, 4), "same rev rejected");
        check(!WebBundlePolicy.isOfferApplicable(4, base, base, 4), "bundled rev not re-offered");
        check(!WebBundlePolicy.isOfferApplicable(4, base, Math.max(1, base - 1), 4), "older rev rejected");
        check(!WebBundlePolicy.isOfferApplicable(3, base, base + 1, 4), "older app below minAppCode rejected");

        byte[] sample = "hello kege".getBytes(StandardCharsets.UTF_8);
        String h1 = WebBundlePolicy.sha256Hex(sample);
        String h2 = WebBundlePolicy.sha256Hex(new ByteArrayInputStream(sample), 1024);
        check(WebBundlePolicy.isSha256(h1) && h1.equals(h2), "sha256 helpers must agree");
        check(WebBundlePolicy.sha256Hex(new ByteArrayInputStream(sample), 4) == null, "size limit enforced");

        System.out.println("PASS WebBundlePolicyTest (" + WebBundlePolicy.ALLOWED_PATHS.size() + " paths)");
    }
}
