package com.kege.snut;

import java.io.File;
import java.io.IOException;
import java.util.UUID;

/** One in-memory read lease; tokens never encode a path. All times are elapsed milliseconds. */
final class UpdateApkReadGate {
    static final long TTL_MILLIS = 120_000L;
    private Lease active;

    synchronized Lease begin(UpdateApkStaging.VerifiedApk verified, long now) {
        if (active != null || verified == null || !verified.file().isFile()) {
            throw new IllegalStateException("No update read lease available");
        }
        active = new Lease(verified, now);
        return active;
    }

    synchronized File resolve(String token, long now) {
        if (active == null || !active.token.equals(token) || now < active.start
                || now - active.start >= TTL_MILLIS) return null;
        File file = active.verified.file();
        return file.isFile() ? file : null;
    }

    synchronized void revoke(Lease lease) {
        if (lease != null && active == lease) active = null;
    }

    static final class Lease implements AutoCloseable {
        final String token = UUID.randomUUID().toString();
        private final UpdateApkStaging.VerifiedApk verified;
        private final long start;

        private Lease(UpdateApkStaging.VerifiedApk verified, long start) {
            this.verified = verified;
            this.start = start;
        }

        @Override public void close() throws IOException {
            verified.close();
        }
    }
}
