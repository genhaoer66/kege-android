package com.kege.snut;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Offline checks for the future updater. This class does not download or install anything. */
final class UpdatePolicy {
    private static final long MAX_APK_BYTES = 128L * 1024 * 1024;

    private UpdatePolicy() {}

    static boolean isNewer(int installedCode, int offeredCode) {
        return installedCode > 0 && offeredCode > installedCode;
    }

    static boolean isTrustedApkUrl(String url, String trustedHost) {
        if (url == null || trustedHost == null || trustedHost.isEmpty()) return false;
        try {
            URI uri = new URI(url);
            String path = uri.getRawPath();
            String expectedAuthority = uri.getPort() == 443 ? trustedHost + ":443" : trustedHost;
            return "https".equalsIgnoreCase(uri.getScheme())
                    && trustedHost.equalsIgnoreCase(uri.getHost())
                    && expectedAuthority.equalsIgnoreCase(uri.getRawAuthority())
                    && uri.getRawUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null
                    && path != null && path.length() > 4 && path.endsWith(".apk");
        } catch (URISyntaxException e) {
            return false;
        }
    }

    static boolean isSha256(String value) {
        return value != null && value.matches("[0-9a-fA-F]{64}");
    }

    /** Verify bytes up to a caller-selected limit. The caller owns and closes the stream. */
    static boolean matchesSha256(InputStream apk, String expectedHash, long limit) throws IOException {
        if (apk == null || limit <= 0 || limit > MAX_APK_BYTES || !isSha256(expectedHash)) return false;
        byte[] expected = new byte[32];
        for (int i = 0; i < expected.length; i++) {
            expected[i] = (byte) Integer.parseInt(expectedHash.substring(i * 2, i * 2 + 2), 16);
        }
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
        byte[] buffer = new byte[8192];
        long total = 0;
        while (true) {
            int read = apk.read(buffer, 0, (int) Math.min(buffer.length, limit - total + 1));
            if (read == -1) break;
            if (read <= 0 || read > limit - total) return false;
            digest.update(buffer, 0, read);
            total += read;
        }
        return total > 0 && MessageDigest.isEqual(expected, digest.digest());
    }
}
