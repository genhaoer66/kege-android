package com.kege.snut;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Arrays;

/**
 * 为什么：把用户明确请求导出的日历放入应用私有缓存，再交由系统分享面板通过受限 URI 读取。
 */
public final class CalendarShareBridge {
    private static final String CALENDAR_MIME = "text/calendar";
    private static final int MAX_BYTES = 1024 * 1024;
    private static final long MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final Activity activity;

    public CalendarShareBridge(Activity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public boolean share(String calendarText) {
        if (calendarText == null || calendarText.length() == 0) return false;
        byte[] content = calendarText.getBytes(StandardCharsets.UTF_8);
        if (content.length > MAX_BYTES || !calendarText.startsWith("BEGIN:VCALENDAR\r\n") ||
                !calendarText.endsWith("END:VCALENDAR\r\n")) return false;
        File directory = new File(activity.getCacheDir(), "calendar-exports");
        if (!directory.exists() && !directory.mkdirs()) return false;
        byte[] random = new byte[16];
        RANDOM.nextBytes(random);
        StringBuilder token = new StringBuilder(32);
        for (byte item : random) token.append(String.format(java.util.Locale.US, "%02x", item & 0xff));
        File file = new File(directory, token + ".ics");
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(content);
            output.flush();
        } catch (IOException failure) {
            return false;
        }
        prune(directory, file);

        Uri uri = Uri.parse("content://" + activity.getPackageName() + ".calendar/" + token + ".ics");
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            new AlertDialog.Builder(activity)
                .setTitle("导出课表日历")
                .setItems(new CharSequence[]{"用日历应用打开", "分享 .ics 文件"},
                    (dialog, choice) -> launchChooser(uri, choice == 0))
                .setNegativeButton(android.R.string.cancel, null)
                .show();
        });
        return true;
    }

    private void launchChooser(Uri uri, boolean open) {
        // Some Android calendars handle VIEW but do not advertise a SEND target.
        Intent target = new Intent(open ? Intent.ACTION_VIEW : Intent.ACTION_SEND);
        if (open) {
            target.setDataAndType(uri, CALENDAR_MIME);
        } else {
            target.setType(CALENDAR_MIME);
            target.putExtra(Intent.EXTRA_STREAM, uri);
        }
        target.setClipData(ClipData.newUri(activity.getContentResolver(), "课表日历", uri));
        target.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(target, open ? "打开课表日历" : "分享课表日历");
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        activity.startActivity(chooser);
    }

    private static void prune(File directory, File current) {
        File[] files = directory.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - MAX_AGE_MS;
        Arrays.sort(files, (left, right) -> Long.compare(right.lastModified(), left.lastModified()));
        int kept = 0;
        for (File file : files) {
            if (!file.isFile()) continue;
            if (!file.equals(current) && (file.lastModified() < cutoff || kept >= 4)) {
                file.delete();
            } else {
                kept++;
            }
        }
    }
}
