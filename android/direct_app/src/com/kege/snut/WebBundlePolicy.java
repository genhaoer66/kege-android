package com.kege.snut;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Pure Java validation and SHA-256 policy for direct-mode WebBundle resource updates.
 * Kept free of Android framework dependencies so it can be unit-tested cleanly on JDK.
 */
final class WebBundlePolicy {
    static final int BUNDLED_REVISION = 10;
    static final int MAX_MANIFEST_BYTES = 128 * 1024;
    static final long MAX_FILE_BYTES = 2L * 1024 * 1024;
    static final long MAX_TOTAL_BYTES = 8L * 1024 * 1024;

    static final Set<String> ALLOWED_PATHS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "index.html",
            "style.css",
            "direct.css",
            "app.js",
            "data/exams.js",
            "data/grades.js",
            "data/timetable.js",
            "data/periods.js",
            "data/calendar_export.js",
            "native/crypto.js",
            "native/parse_timetable.js",
            "native/parse_html_table.js",
            "native/parse_exams.js",
            "native/parse_grades.js",
            "native/parse_profile.js",
            "native/api.js",
            "native/session.js",
            "native/direct_session.js",
            "native/direct_app.js",
            "native/direct_api.js",
            "native/bridge.js"
    )));

    private WebBundlePolicy() {}

    static URI deriveBundleManifestUri(URI apkManifestUri) {
        if (apkManifestUri == null) throw new IllegalArgumentException("Invalid manifest URI");
        String path = apkManifestUri.getRawPath();
        if (path == null || !path.endsWith(".json")) {
            throw new IllegalArgumentException("Invalid manifest URI");
        }
        int slash = path.lastIndexOf('/');
        String bundlePath = (slash >= 0 ? path.substring(0, slash + 1) : "/") + "bundle.json";
        try {
            return new URI(
                    apkManifestUri.getScheme(),
                    apkManifestUri.getRawAuthority(),
                    bundlePath,
                    null,
                    null
            );
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("Invalid bundle manifest URI", e);
        }
    }

    static boolean isAllowedAssetPath(String relativePath) {
        return relativePath != null && ALLOWED_PATHS.contains(relativePath);
    }

    static boolean isTrustedAssetUrl(String url, String trustedHost) {
        if (url == null || trustedHost == null || trustedHost.isEmpty()) return false;
        try {
            URI uri = new URI(url);
            String path = uri.getRawPath();
            String expectedAuthority = uri.getPort() == 443 ? trustedHost + ":443" : trustedHost;
            return "https".equalsIgnoreCase(uri.getScheme())
                    && trustedHost.equalsIgnoreCase(uri.getHost())
                    && expectedAuthority.equalsIgnoreCase(uri.getRawAuthority())
                    && uri.getRawUserInfo() == null
                    && uri.getRawQuery() == null
                    && uri.getRawFragment() == null
                    && path != null && path.length() > 1
                    && (path.endsWith(".html") || path.endsWith(".css") || path.endsWith(".js"));
        } catch (URISyntaxException e) {
            return false;
        }
    }

    static boolean isSha256(String value) {
        return value != null && value.matches("[0-9a-fA-F]{64}");
    }

    static boolean isOfferApplicable(int installedAppCode, int currentRev, int offeredRev, int minAppCode) {
        return installedAppCode > 0
                && minAppCode > 0
                && installedAppCode >= minAppCode
                && offeredRev > Math.max(currentRev, BUNDLED_REVISION);
    }

    static String sha256Hex(InputStream in, long maxBytes) throws IOException {
        if (in == null || maxBytes <= 0 || maxBytes > MAX_FILE_BYTES) return null;
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
        byte[] buffer = new byte[8192];
        long total = 0;
        while (true) {
            int limit = (int) Math.min(buffer.length, maxBytes - total + 1);
            int read = in.read(buffer, 0, limit);
            if (read == -1) break;
            if (read <= 0 || read > maxBytes - total) return null;
            digest.update(buffer, 0, read);
            total += read;
        }
        if (total <= 0) return null;
        return toHex(digest.digest());
    }

    static String sha256Hex(byte[] data) {
        if (data == null || data.length == 0 || data.length > MAX_FILE_BYTES) return null;
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
        return toHex(digest.digest(data));
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            int v = b & 0xFF;
            if (v < 16) sb.append('0');
            sb.append(Integer.toHexString(v));
        }
        return sb.toString();
    }
}
