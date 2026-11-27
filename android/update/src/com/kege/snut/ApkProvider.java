package com.kege.snut;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** Dormant until explicitly registered as non-exported with grants enabled. */
public final class ApkProvider extends ContentProvider {
    private static final String SUFFIX = ".apk-update";
    private static final UpdateApkReadGate GATE = new UpdateApkReadGate();

    @Override public void attachInfo(Context context, ProviderInfo info) {
        if (info.exported || !info.grantUriPermissions || info.multiprocess
                || !(context.getPackageName() + SUFFIX).equals(info.authority)) {
            throw new SecurityException("Invalid APK provider configuration");
        }
        super.attachInfo(context, info);
    }

    @Override public boolean onCreate() { return getContext() != null; }

    /** Transfers ownership of the verified file; does not grant access or start any activity. */
    static ReadHandoff prepare(Context context, UpdateApkStaging.VerifiedApk verified) {
        Context app = context.getApplicationContext();
        String authority = app.getPackageName() + SUFFIX;
        UpdateApkReadGate.Lease lease = GATE.begin(verified, SystemClock.elapsedRealtime());
        Uri uri = new Uri.Builder().scheme("content").authority(authority)
                .appendPath(lease.token).build();
        return new ReadHandoff(app, lease, uri);
    }

    static final class ReadHandoff implements AutoCloseable {
        final Uri uri;
        private final Context app;
        private final UpdateApkReadGate.Lease lease;

        private ReadHandoff(Context app, UpdateApkReadGate.Lease lease, Uri uri) {
            this.app = app;
            this.lease = lease;
            this.uri = uri;
        }

        @Override public void close() throws IOException {
            GATE.revoke(lease);
            try {
                app.revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } finally {
                lease.close();
            }
        }
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Read-only update");
        File file = resolve(uri);
        if (file == null) throw new FileNotFoundException("Update unavailable");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] arguments, String order) {
        File file = resolve(uri);
        if (file == null) return null;
        String[] columns = projection == null ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor cursor = new MatrixCursor(columns);
        Object[] row = new Object[columns.length];
        for (int i = 0; i < columns.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = "kege-update.apk";
            if (OpenableColumns.SIZE.equals(columns[i])) row[i] = file.length();
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override public String getType(Uri uri) {
        return token(uri) == null ? null : "application/vnd.android.package-archive";
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw readOnly(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw readOnly(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw readOnly(); }

    private static UnsupportedOperationException readOnly() {
        return new UnsupportedOperationException("Read-only update");
    }

    private File resolve(Uri uri) {
        String token = token(uri);
        return token == null ? null : GATE.resolve(token, SystemClock.elapsedRealtime());
    }

    private String token(Uri uri) {
        Context context = getContext();
        if (context == null || uri == null || !"content".equals(uri.getScheme())
                || !(context.getPackageName() + SUFFIX).equals(uri.getAuthority())
                || uri.getEncodedQuery() != null || uri.getEncodedFragment() != null) return null;
        String path = uri.getEncodedPath();
        if (path == null || !path.matches("/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")) return null;
        return path.substring(1);
    }
}
