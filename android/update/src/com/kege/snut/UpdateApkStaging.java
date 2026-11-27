package com.kege.snut;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.DirectoryStream;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;

/** Stages and checks exactly one file, without exposing it to other apps. */
final class UpdateApkStaging {
    private UpdateApkStaging() {}

    static Path dedicatedDirectory(File privateCache) throws IOException {
        Path directory = privateCache.toPath().resolve("kege-update-staging");
        try {
            Files.createDirectory(directory);
        } catch (FileAlreadyExistsException exists) {
            if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) {
                throw new IOException("Invalid update cache directory");
            }
        }
        return directory;
    }

    /** Called once at process startup, before any handoff or stage is active. */
    static void pruneAbandoned(File privateCache) throws IOException {
        Path directory = dedicatedDirectory(privateCache);
        try (DirectoryStream<Path> files = Files.newDirectoryStream(directory)) {
            for (Path file : files) {
                if (file.getFileName().toString().matches("kege-update-[0-9]+\\.apk")
                        && Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
                    Files.deleteIfExists(file);
                }
            }
        }
    }

    interface IdentityCheck {
        boolean matches(File stagedFile);
    }

    /** The directory must be app-private. The caller owns the input stream. */
    static VerifiedApk stage(File privateCache, InputStream source, UpdateManifest.Candidate candidate,
            long limit, IdentityCheck identity) throws IOException {
        if (privateCache == null || source == null || candidate == null || identity == null
                || limit <= 0 || limit > UpdatePolicy.MAX_APK_BYTES) return null;
        Path staged = Files.createTempFile(privateCache.toPath(), "kege-update-", ".apk");
        boolean keep = false;
        try {
            try (OutputStream output = Files.newOutputStream(staged)) {
                if (!copyBounded(source, output, limit)) return null;
            }
            try (InputStream saved = Files.newInputStream(staged)) {
                if (!candidate.payloadMatchesManifest(saved, limit)) return null;
            }
            if (!identity.matches(staged.toFile())) return null;
            VerifiedApk result = new VerifiedApk(staged);
            keep = true;
            return result;
        } finally {
            if (!keep) Files.deleteIfExists(staged);
        }
    }

    private static boolean copyBounded(InputStream source, OutputStream output, long limit) throws IOException {
        byte[] buffer = new byte[8192];
        long total = 0;
        while (true) {
            int size = source.read(buffer, 0, (int) Math.min(buffer.length, limit - total + 1));
            if (size == -1) return total > 0;
            if (size <= 0 || size > limit - total) return false;
            output.write(buffer, 0, size);
            total += size;
        }
    }

    /** The caller owns this staged file until close; it must not rewrite or move it. */
    static final class VerifiedApk implements AutoCloseable {
        private final Path path;
        private boolean closed;

        private VerifiedApk(Path path) {
            this.path = path;
        }

        File file() {
            if (closed) throw new IllegalStateException("Staged update is closed");
            return path.toFile();
        }

        @Override public void close() throws IOException {
            if (closed) return;
            Files.deleteIfExists(path);
            closed = true;
        }
    }
}
