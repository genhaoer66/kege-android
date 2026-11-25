package com.kege.snut;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * 为什么：系统分享目标需要通过受临时读取授权保护的 content:// URI 获取日历文件，不能暴露 file:// 路径。
 */
public final class CalendarShareProvider extends ContentProvider {
    @Override
    public boolean onCreate() {
        return getContext() != null;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File file = resolve(uri);
        if (file == null || !file.isFile()) return null;
        String[] columns = projection == null ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor cursor = new MatrixCursor(columns);
        Object[] values = new Object[columns.length];
        for (int index = 0; index < columns.length; index++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[index])) values[index] = "kege-timetable.ics";
            else if (OpenableColumns.SIZE.equals(columns[index])) values[index] = file.length();
        }
        cursor.addRow(values);
        return cursor;
    }

    @Override
    public String getType(Uri uri) {
        return resolve(uri) == null ? null : "text/calendar";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Calendar export is read-only");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Calendar export is read-only");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Calendar export is read-only");
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Calendar export is read-only");
        File file = resolve(uri);
        if (file == null || !file.isFile()) throw new FileNotFoundException("Calendar export not found");
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    private File resolve(Uri uri) {
        if (getContext() == null || uri == null || !"content".equals(uri.getScheme()) ||
                !(getContext().getPackageName() + ".calendar").equals(uri.getAuthority()) ||
                uri.getQuery() != null || uri.getFragment() != null || uri.getPathSegments().size() != 1) return null;
        String name = uri.getLastPathSegment();
        if (name == null || !name.matches("[0-9a-f]{32}\\.ics")) return null;
        try {
            File directory = new File(getContext().getCacheDir(), "calendar-exports").getCanonicalFile();
            File file = new File(directory, name).getCanonicalFile();
            String prefix = directory.getPath() + File.separator;
            if (!file.getPath().startsWith(prefix)) return null;
            return file;
        } catch (IOException invalidPath) {
            return null;
        }
    }
}
