package com.kege.snut;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One alarm for the next class time. Only the timestamp crosses the alarm boundary. */
final class ReminderEngine {
    static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    static final String ACTION_DUE = "com.kege.snut.reminder.DUE";
    static final String ACTION_EXACT_CHANGED = "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED";
    static final String EXTRA_AT = "at";
    static final String SETTINGS_PREFS = "kege_settings";
    static final String SETTINGS_KEY = "json";
    private static final String CHANNEL_ID = "kege_class_reminder";
    private static final int NOTICE_ID = 50;
    private static final String PREFS = "kege_class_reminders";
    private static final String TERM = "latestCachedTerm";
    private static final String ENABLED = "enabled";
    private static final String LEAD = "lead";
    private static final String ARMED = "armedAt";
    private static final long DELIVERY_GRACE_MS = 5 * 60_000L;
    private static final int MAX_COURSES = 4000;
    private static final int MAX_ASSET = 1024 * 1024;
    private static final String DEMO_PACKAGE = "com.kege.snut.reminderdemo";

    enum State { OFF, NO_NOTIFICATION, NO_EXACT_ALARM, NO_TIMETABLE, NONE_UPCOMING, ARMED, FAILED }

    static final class Status {
        final State state;
        final long at;
        Status(State state, long at) { this.state = state; this.at = at; }
    }

    static boolean isDemo(Context context) { return DEMO_PACKAGE.equals(context.getPackageName()); }
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
    static boolean enabled(Context context) { return prefs(context).getBoolean(ENABLED, false); }
    static int lead(Context context) { return prefs(context).getInt(LEAD, ReminderSchedule.DEFAULT_LEAD); }

    static boolean hasNotifications(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED) return false;
        if (notifications == null || !notifications.areNotificationsEnabled()) return false;
        NotificationChannel channel = notifications.getNotificationChannel(CHANNEL_ID);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static boolean hasExactAlarm(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        return alarms != null && (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms());
    }

    static void refreshSoon(Context context) {
        Context app = context.getApplicationContext();
        WORK.execute(() -> refresh(app));
    }

    static synchronized Status configure(Context context, boolean enabled, int minutes) {
        if (minutes < 1 || minutes > ReminderSchedule.MAX_LEAD || !prefs(context).edit()
                .putBoolean(ENABLED, enabled).putInt(LEAD, minutes).commit()) return state(State.FAILED);
        if (!enabled) cancelNotice(context);
        return refresh(context);
    }

    static synchronized void snapshotSaved(Context context, String semesterId) {
        prefs(context).edit().putString(TERM, semesterId).commit();
        refresh(context);
    }

    static synchronized boolean clear(Context context) {
        cancelAlarm(context);
        cancelNotice(context);
        return prefs(context).edit().clear().commit();
    }

    static synchronized Status refresh(Context context) {
        return schedule(context, false, 0);
    }

    static synchronized void deliver(Context context, long at) {
        if (at > 0 && prefs(context).getLong(ARMED, 0) == at) schedule(context, true, at);
    }

    private static Status schedule(Context context, boolean deliver, long expected) {
        cancelAlarm(context);
        if (!enabled(context)) return state(State.OFF);
        if (!hasNotifications(context)) return state(State.NO_NOTIFICATION);
        if (!hasExactAlarm(context)) return state(State.NO_EXACT_ALARM);
        try {
            Input input = load(context);
            if (input == null) return state(State.NO_TIMETABLE);
            long now = System.currentTimeMillis();
            int lead = lead(context);
            if (deliver && expected <= now && now - expected <= DELIVERY_GRACE_MS) {
                ReminderSchedule.Next due = ReminderSchedule.next(input.start, input.starts, input.courses, lead, expected - 1);
                if (due != null && due.at == expected && due.classAt > now) notifyClass(context, due);
            }
            ReminderSchedule.Next next = ReminderSchedule.next(input.start, input.starts, input.courses, lead, now);
            if (next == null) return state(State.NONE_UPCOMING);
            AlarmManager alarms = context.getSystemService(AlarmManager.class);
            PendingIntent pending = alarmIntent(context, next.at, PendingIntent.FLAG_UPDATE_CURRENT);
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.at, pending);
            } catch (SecurityException revoked) {
                pending.cancel();
                return state(State.NO_EXACT_ALARM);
            }
            if (!prefs(context).edit().putLong(ARMED, next.at).commit()) {
                cancelAlarm(context);
                return state(State.FAILED);
            }
            return new Status(State.ARMED, next.at);
        } catch (Exception invalidLocalState) {
            return state(State.FAILED);
        }
    }

    private static Status state(State value) { return new Status(value, 0); }

    private static PendingIntent alarmIntent(Context context, long at, int flags) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(ACTION_DUE).putExtra(EXTRA_AT, at);
        return PendingIntent.getBroadcast(context, NOTICE_ID, intent, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void cancelAlarm(Context context) {
        PendingIntent pending = alarmIntent(context, 0, PendingIntent.FLAG_NO_CREATE);
        if (pending != null) {
            AlarmManager alarms = context.getSystemService(AlarmManager.class);
            if (alarms != null) alarms.cancel(pending);
            pending.cancel();
        }
        if (prefs(context).contains(ARMED)) prefs(context).edit().remove(ARMED).commit();
    }

    private static void cancelNotice(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (notifications != null) notifications.cancel(NOTICE_ID);
    }

    static void ensureChannel(Context context) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (notifications == null || notifications.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "课前提醒", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("根据本机课表，在上课前提醒");
        channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
        channel.setShowBadge(false);
        notifications.createNotificationChannel(channel);
    }

    private static void notifyClass(Context context, ReminderSchedule.Next due) {
        ensureChannel(context);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (notifications == null || !hasNotifications(context)) return;
        String time = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)
                .format(Instant.ofEpochMilli(due.classAt).atZone(ReminderSchedule.ZONE));
        StringBuilder lines = new StringBuilder();
        for (ReminderSchedule.Course course : due.courses) {
            if (lines.length() != 0) lines.append('\n');
            lines.append(time).append("  ").append(course.name);
            if (!course.room.isEmpty()) lines.append(" · ").append(course.room);
            if (lines.length() > 500) break;
        }
        int icon = context.getApplicationInfo().icon;
        Notification.Builder notice = new Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(icon != 0 ? icon : android.R.drawable.ic_dialog_info)
                .setContentTitle(isDemo(context) ? "课前提醒 · 虚构样例" : "课前提醒")
                .setContentText(lines.toString().split("\\n", 2)[0])
                .setStyle(new Notification.BigTextStyle().bigText(lines))
                .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true);
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch != null) notice.setContentIntent(PendingIntent.getActivity(context, NOTICE_ID, launch, PendingIntent.FLAG_IMMUTABLE));
        notifications.notify(NOTICE_ID, notice.build());
    }

    private static final class Input {
        final LocalDate start;
        final LocalTime[] starts;
        final List<ReminderSchedule.Course> courses;
        Input(LocalDate start, LocalTime[] starts, List<ReminderSchedule.Course> courses) {
            this.start = start; this.starts = starts; this.courses = courses;
        }
    }

    private static Input load(Context context) throws Exception {
        String raw = context.getSharedPreferences(SETTINGS_PREFS, Context.MODE_PRIVATE).getString(SETTINGS_KEY, "");
        JSONObject settings = raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
        JSONObject snapshot;
        String term = "";
        if (isDemo(context)) {
            snapshot = new JSONObject(readAsset(context, "timetable.json"));
            if (!snapshot.optBoolean("demo", false)) return null;
        } else {
            if (!settings.isNull("selectedSemesterId")) term = settings.optString("selectedSemesterId", "");
            if (term.isEmpty()) term = prefs(context).getString(TERM, "");
            if (term.isEmpty()) return null;
            String value = new SnapshotStore(context).load(term);
            if (value == null) return null;
            snapshot = new JSONObject(value);
            if (!Boolean.FALSE.equals(snapshot.opt("demo"))) return null;
        }
        JSONObject overrides = settings.optJSONObject("semesterStarts");
        String first = overrides == null || overrides.isNull(term) ? "" : overrides.optString(term, "");
        if ((overrides == null || !overrides.has(term)) && !snapshot.isNull("semester_start")) {
            first = snapshot.optString("semester_start", "");
        }
        if (first.isEmpty()) return null;
        LocalDate start = LocalDate.parse(first);
        if (start.getDayOfWeek() != java.time.DayOfWeek.MONDAY) return null;

        JSONObject campuses = new JSONObject(readAsset(context, "data/periods.json")).getJSONObject("campuses");
        JSONObject campus = campuses.getJSONObject("north".equals(settings.optString("campus")) ? "north" : "south");
        String season = "夏季".equals(campus.getString("season")) ? "summer" : "winter";
        JSONArray periods = campus.getJSONArray("bigPeriods");
        LocalTime[] starts = new LocalTime[ReminderSchedule.TEACHING_UNITS];
        for (int index = 0; index < periods.length(); index++) {
            JSONObject period = periods.getJSONObject(index);
            LocalTime time = LocalTime.parse(period.getJSONObject("seasonTimes").getJSONObject(season).getString("start"));
            for (int unit : ints(period.getJSONArray("units"), ReminderSchedule.TEACHING_UNITS)) {
                if (unit >= 0 && unit < starts.length) starts[unit] = time;
            }
        }
        JSONArray rows = snapshot.getJSONArray("courses");
        if (rows.length() > MAX_COURSES) return null;
        List<ReminderSchedule.Course> courses = new ArrayList<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;
            courses.add(new ReminderSchedule.Course(text(row.opt("name")), text(row.opt("room")),
                    integer(row.opt("day")), ints(row.optJSONArray("units"), ReminderSchedule.TEACHING_UNITS + 1),
                    ints(row.optJSONArray("weeks"), ReminderSchedule.MAX_WEEK)));
        }
        return new Input(start, starts, courses);
    }

    private static String text(Object value) {
        if (!(value instanceof String)) return "";
        String input = ((String) value).trim().replaceAll("[\\r\\n\\t]", " ");
        return input.length() > 120 ? input.substring(0, 120) : input;
    }

    private static int integer(Object value) { return value instanceof Integer ? (Integer) value : -1; }

    private static int[] ints(JSONArray values, int max) {
        if (values == null || values.length() > max) return new int[0];
        int[] result = new int[values.length()];
        for (int i = 0; i < result.length; i++) result[i] = integer(values.opt(i));
        return result;
    }

    private static String readAsset(Context context, String path) throws Exception {
        try (InputStream input = context.getAssets().open(path); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[8192];
            for (int count; (count = input.read(bytes)) != -1;) {
                if (output.size() + count > MAX_ASSET) throw new IllegalStateException("Asset exceeds bounds");
                output.write(bytes, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private ReminderEngine() {}
}
