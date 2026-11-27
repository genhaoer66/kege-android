package com.kege.snut;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;

public final class UpdatePolicyTest {
    private static final String HOST = "updates.example.invalid";
    private static final String SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    private static void check(boolean condition, String label) {
        if (!condition) throw new AssertionError(label);
    }

    private static InputStream bytes(String value) {
        return new ByteArrayInputStream(value.getBytes(StandardCharsets.US_ASCII));
    }

    private static void invalidManifest(Map<String, Object> fields, String host) {
        try {
            UpdateManifest.select(fields, 1, host);
            throw new AssertionError("invalid manifest must not produce a candidate or no-update result");
        } catch (IllegalArgumentException e) {
            check("Invalid update manifest or configuration".equals(e.getMessage()), "fixed safe error");
        }
    }

    private static void checkManifestFlow() throws IOException {
        Map<String, Object> fields = new HashMap<>();
        fields.put("version", "0.2.0-test");
        fields.put("code", 2L);
        fields.put("apk", "https://" + HOST + "/preview.apk");
        fields.put("sha256", SHA);
        fields.put("notes", "仅供离线测试\n第二行");
        UpdateManifest.Candidate candidate = UpdateManifest.select(fields, 1, HOST);
        check(candidate != null && candidate.code == 2 && candidate.version.equals(fields.get("version"))
                && candidate.notes.equals(fields.get("notes")) && candidate.apkUrl.equals(fields.get("apk")),
                "valid manifest exposes candidate metadata");
        check(UpdateManifest.select(fields, 2, HOST) == null, "same version has no candidate");
        check(UpdateManifest.select(fields, 3, HOST) == null, "downgrade has no candidate");
        check(candidate.payloadMatchesManifest(bytes("abc"), 16), "selected manifest matches fixture");
        check(!candidate.payloadMatchesManifest(bytes("abd"), 16), "selected manifest rejects wrong bytes");
        check(!candidate.payloadMatchesManifest(bytes("abc"), 2), "selected manifest rejects oversized payload");
        invalidManifest(fields, null);
        for (Object code : new Object[] {"2", 2.0, 0, -1, 2147483648L}) {
            Map<String, Object> bad = new HashMap<>(fields);
            bad.put("code", code);
            invalidManifest(bad, HOST);
        }
        Map<String, Object> bad = new HashMap<>(fields);
        bad.put("apk", "https://other.example.invalid/preview.apk");
        invalidManifest(bad, HOST);
        bad = new HashMap<>(fields);
        bad.put("sha256", "fixture-invalid-hash");
        invalidManifest(bad, HOST);
        fields.put("sha256", SHA.replace('b', 'c'));
        check(candidate.payloadMatchesManifest(bytes("abc"), 16), "candidate digest is bound to selected manifest");
        bad = new HashMap<>(fields);
        bad.put("notes", new String(new char[4097]));
        invalidManifest(bad, HOST);
        bad.put("notes", "");
        bad.put("unexpected", "fixture-extra-field");
        invalidManifest(bad, HOST);
        bad.remove("unexpected");
        bad.remove("notes");
        invalidManifest(bad, HOST);
    }

    private static void invalidJson(byte[] bytes) {
        try {
            UpdateManifest.selectJson(bytes, 1, HOST);
            throw new AssertionError("invalid JSON must not yield an update or no-update result");
        } catch (IllegalArgumentException e) {
            check("Invalid update JSON".equals(e.getMessage())
                    || "Invalid update manifest or configuration".equals(e.getMessage()), "fixed JSON error");
        }
    }

    private static UpdateManifest.Candidate checkRawManifest() throws IOException {
        String raw = "{\n\"notes\":\"测试\\n\\uD83D\\uDE00\\t\\\"\\/\",\"code\":2,\"version\":\"0.2.0\","
                + "\"sha256\":\"" + SHA + "\",\"apk\":\"https://" + HOST + "/preview.apk\"}\r\n";
        byte[] utf8 = raw.getBytes(StandardCharsets.UTF_8);
        UpdateManifest.Candidate candidate = UpdateManifest.selectJson(utf8, 1, HOST);
        check(candidate.code == 2 && candidate.notes.equals("测试\n😀\t\"/"), "strict UTF-8 and JSON escapes");
        check(candidate.payloadMatchesManifest(bytes("abc"), 3), "raw manifest binds artifact digest");
        check(UpdateManifest.selectJson(utf8, 2, HOST) == null, "raw manifest recognizes same version");
        for (String invalid : new String[] {
            "", "\ufeff" + raw, raw + "{}", "[" + raw + "]", raw.substring(0, raw.lastIndexOf('}')),
            raw.replace("\"code\":2", "\"code\":2,\"code\":3"),
            raw.replace("\"code\":2", "\"code\":2,\"\\u0063ode\":3"),
            raw.replace("\"code\":2", "\"code\":02"), raw.replace("\"code\":2", "\"code\":2.0"),
            raw.replace("\"code\":2", "\"code\":2e0"), raw.replace("\"code\":2", "\"code\":\"2\""),
            raw.replace("\"code\":2", "\"code\":-2"), raw.replace("\"code\":2", "\"code\":2147483648"),
            raw.replace("\"code\":2,", ""), raw.replace("\"code\":2", "\"unknown\":2"),
            raw.replace("\"version\":\"0.2.0\"", "\"version\":null"), raw.replace("}", ",}"),
            raw.replace("测试", "test\u0001"), raw.replace("测试", "\\x61"),
            raw.replace("测试", "\\u00xz"), raw.replace("\\uDE00", "")
        }) invalidJson(invalid.getBytes(StandardCharsets.UTF_8));
        byte[] badUtf8 = utf8.clone();
        badUtf8[badUtf8.length - 1] = (byte) 0xff;
        invalidJson(badUtf8);
        invalidJson(new byte[UpdateManifestJson.MAX_BYTES + 1]);
        return candidate;
    }

    private static void checkApkIdentity() {
        String app = "com.example.fixture";
        byte[] installed = {1, 2, 3};
        check(UpdateApkIdentity.matches(app, 1, 2, installed, app, 2, new byte[] {1, 2, 3}),
                "same current certificate and exact update identity");
        check(!UpdateApkIdentity.matches(app, 1, 2, installed, app + ".other", 2, installed), "wrong package");
        check(!UpdateApkIdentity.matches(app, 1, 2, installed, app, 3, installed), "wrong archive version");
        check(!UpdateApkIdentity.matches(app, 3, 2, installed, app, 2, installed), "no downgrade");
        check(!UpdateApkIdentity.matches(app, 2, 2, installed, app, 2, installed), "no same-version install");
        check(!UpdateApkIdentity.matches(app, 0, 2, installed, app, 2, installed), "unknown installed version");
        check(!UpdateApkIdentity.matches(app, (1L << 32) + 1, 2, installed, app, 2, installed),
                "no truncation of installed version");
        check(!UpdateApkIdentity.matches(app, 1, 2, installed, app, (1L << 32) + 2, installed),
                "no truncation of archive version");
        check(!UpdateApkIdentity.matches(app, 1, 2, installed, app, 2, new byte[] {1, 2, 4}), "wrong certificate");
        check(!UpdateApkIdentity.matches(app, 1, 2, null, app, 2, installed), "missing installed certificate");
        check(!UpdateApkIdentity.matches(app, 1, 2, installed, app, 2, null), "missing archive certificate");
        check(!UpdateApkIdentity.matches(app, 1, 2, new byte[0], app, 2, new byte[0]), "empty certificates");
    }

    private static void checkEmpty(Path cache) throws IOException {
        try (Stream<Path> files = Files.list(cache)) {
            check(!files.findAny().isPresent(), "failed or closed stage leaves no file");
        }
    }

    private static void checkStaging(UpdateManifest.Candidate candidate, Path cache) throws IOException {
        File dir = cache.toFile();
        AtomicReference<File> inspected = new AtomicReference<>();
        UpdateApkStaging.IdentityCheck verifier = file -> { inspected.set(file); return true; };
        check(UpdateApkStaging.stage(dir, bytes("abx"), candidate, 3, verifier) == null, "bad digest");
        check(UpdateApkStaging.stage(dir, bytes("abcd"), candidate, 3, verifier) == null, "too large");
        check(UpdateApkStaging.stage(dir, bytes(""), candidate, 3, verifier) == null, "empty input");
        check(inspected.get() == null, "bad payload never reaches identity inspection");
        checkEmpty(cache);
        check(UpdateApkStaging.stage(dir, bytes("abc"), candidate, 3, file -> false) == null,
                "valid digest but invalid identity leaves no usable APK");
        checkEmpty(cache);
        try {
            UpdateApkStaging.stage(dir, new InputStream() {
                @Override public int read() throws IOException { throw new IOException("fixture interrupted"); }
            }, candidate, 3, verifier);
            throw new AssertionError("I/O failure must propagate");
        } catch (IOException expected) { /* rejected */ }
        checkEmpty(cache);
        UpdateApkStaging.VerifiedApk verified = UpdateApkStaging.stage(dir, bytes("abc"), candidate, 3, verifier);
        check(verified != null, "valid payload and identity");
        try (UpdateApkStaging.VerifiedApk owned = verified) {
            File file = owned.file();
            check(file.equals(inspected.get()) && file.getParentFile().equals(dir), "same private staged file");
            check(Arrays.equals(Files.readAllBytes(file.toPath()), new byte[] {97, 98, 99}), "unchanged staged payload");
        }
        checkEmpty(cache);
        verified.close();
        try {
            verified.file();
            throw new AssertionError("closed staged file must not be accessible");
        } catch (IllegalStateException expected) { /* closed */ }
    }

    private static void checkReadLease(UpdateManifest.Candidate candidate, Path cache) throws IOException {
        UpdateApkReadGate gate = new UpdateApkReadGate();
        check(gate.resolve("not-registered", 100) == null, "empty registry has no read access");
        try (UpdateApkStaging.VerifiedApk verified =
                     UpdateApkStaging.stage(cache.toFile(), bytes("abc"), candidate, 3, file -> true)) {
            UpdateApkReadGate.Lease lease = gate.begin(verified, 100);
            try (UpdateApkReadGate.Lease owned = lease) {
                check(verified.file().equals(gate.resolve(lease.token, 100)), "valid lease uses exact verified file");
                check(gate.resolve("../" + lease.token, 100) == null, "arbitrary token not a file path");
                check(gate.resolve(lease.token, 99) == null, "invalid elapsed time denied");
                check(gate.resolve(lease.token, 100 + UpdateApkReadGate.TTL_MILLIS - 1) != null,
                        "valid just before expiry");
                check(gate.resolve(lease.token, 100 + UpdateApkReadGate.TTL_MILLIS) == null,
                        "new open denied at expiry");
                try {
                    gate.begin(verified, 101);
                    throw new AssertionError("overlapping handoff must fail");
                } catch (IllegalStateException expected) { /* rejected */ }
                gate.revoke(lease);
                check(gate.resolve(lease.token, 101) == null, "revoked token cannot resolve");
            }
        }
        checkEmpty(cache);
    }

    private static void checkAbandonedStages(UpdateManifest.Candidate candidate, Path cache) throws IOException {
        Path directory = UpdateApkStaging.dedicatedDirectory(cache.toFile());
        Path unrelated = Files.createFile(directory.resolve("keep.txt"));
        Path outside = Files.createFile(cache.resolve("kege-update-123.apk"));
        Path subdir = Files.createDirectory(directory.resolve("kege-update-456.apk"));
        try (UpdateApkStaging.VerifiedApk abandoned =
                     UpdateApkStaging.stage(directory.toFile(), bytes("abc"), candidate, 3, file -> true)) {
            Path staged = abandoned.file().toPath();
            check(Files.exists(staged), "fixture contains a stage from prior process");
            UpdateApkStaging.pruneAbandoned(cache.toFile());
            UpdateApkStaging.pruneAbandoned(cache.toFile());
            check(!Files.exists(staged), "abandoned APK is removed on next startup");
            check(Files.exists(unrelated) && Files.exists(outside) && Files.isDirectory(subdir),
                    "do not delete other files or directories");
        }
        Files.delete(unrelated);
        Files.delete(outside);
        Files.delete(subdir);
        Files.delete(directory);
        Files.createFile(directory);
        try {
            UpdateApkStaging.pruneAbandoned(cache.toFile());
            throw new AssertionError("non-directory staging path must be rejected");
        } catch (IOException expected) { /* rejected */ }
        check(Files.isRegularFile(directory), "invalid staging path was not removed");
        Files.delete(directory);
        checkEmpty(cache);
    }

    public static void main(String[] args) throws IOException {
        checkApkIdentity();
        UpdateManifest.Candidate candidate = checkRawManifest();
        checkStaging(candidate, Paths.get(args[0]));
        checkReadLease(candidate, Paths.get(args[0]));
        checkAbandonedStages(candidate, Paths.get(args[0]));
        checkManifestFlow();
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
