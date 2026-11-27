package com.kege.snut;

import java.io.IOException;
import java.io.InputStream;
import java.util.Map;

/** Validates a decoded manifest and binds the expected digest to the selected candidate. */
final class UpdateManifest {
    private UpdateManifest() {}

    static Candidate selectJson(byte[] bytes, int installedCode, String trustedHost) {
        return select(UpdateManifestJson.decode(bytes), installedCode, trustedHost);
    }

    /**
     * Call selectJson for raw, untrusted JSON.
     * A valid same/older version has no candidate; invalid data throws a fixed, non-sensitive error.
     */
    static Candidate select(Map<String, ?> fields, int installedCode, String trustedHost) {
        if (fields == null || fields.size() != 5 || installedCode <= 0) {
            throw invalid();
        }
        Object codeValue = fields.get("code");
        if (!(codeValue instanceof Integer || codeValue instanceof Long)) throw invalid();
        long code = ((Number) codeValue).longValue();
        if (code <= 0 || code > Integer.MAX_VALUE) throw invalid();

        String version = text(fields.get("version"), 64);
        String url = text(fields.get("apk"), 2048);
        String hash = text(fields.get("sha256"), 64);
        String notes = text(fields.get("notes"), 4096);
        if (!version.matches("[0-9A-Za-z][0-9A-Za-z.+-]*")
                || !UpdatePolicy.isTrustedApkUrl(url, trustedHost)
                || !UpdatePolicy.isSha256(hash)) throw invalid();

        if (!UpdatePolicy.isNewer(installedCode, (int) code)) return null;
        return new Candidate(version, (int) code, url, notes, hash);
    }

    private static String text(Object value, int maxLength) {
        if (!(value instanceof String) || ((String) value).length() > maxLength) throw invalid();
        return (String) value;
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid update manifest or configuration");
    }

    static final class Candidate {
        final String version;
        final int code;
        final String apkUrl;
        final String notes;
        private final String expectedHash;

        private Candidate(String version, int code, String apkUrl, String notes, String expectedHash) {
            this.version = version;
            this.code = code;
            this.apkUrl = apkUrl;
            this.notes = notes;
            this.expectedHash = expectedHash;
        }

        /** Only checks bytes against the manifest; this does not verify package identity or authorize installation. */
        boolean payloadMatchesManifest(InputStream apk, long limit) throws IOException {
            return UpdatePolicy.matchesSha256(apk, expectedHash, limit);
        }
    }
}
