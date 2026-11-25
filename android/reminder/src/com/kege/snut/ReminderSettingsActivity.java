package com.kege.snut;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** Settings and system permission requests start only in response to user taps. */
public final class ReminderSettingsActivity extends Activity {
    private static final int NOTIFICATIONS_REQUEST = 50;
    private Switch enabled;
    private EditText minutes;
    private TextView status;
    private Button notifications, exact, save;
    private int revision;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(24), dp(20), dp(24), dp(24));
        scroll.addView(content);
        setContentView(scroll);

        TextView title = new TextView(this);
        title.setText("课前提醒");
        title.setTextSize(26);
        add(content, title, 0);
        title.setAccessibilityHeading(true);
        TextView help = new TextView(this);
        help.setText((ReminderEngine.isDemo(this) ? "仅使用虚构课表和南校区时刻，不联网。" :
                "按本机课表和所选校区时刻提醒，不联网。请先确认学期起始日。")
                + "手机重启后，请打开一次课格以重新安排提醒。");
        add(content, help, 8);
        enabled = new Switch(this);
        enabled.setText("启用课前提醒");
        enabled.setMinHeight(dp(48));
        enabled.setChecked(saved == null ? ReminderEngine.enabled(this) : saved.getBoolean("draftEnabled"));
        add(content, enabled, 16);

        TextView label = new TextView(this);
        label.setText("提前时间（分钟，1–120）");
        minutes = new EditText(this);
        minutes.setId(View.generateViewId());
        label.setLabelFor(minutes.getId());
        add(content, label, 12);
        minutes.setInputType(InputType.TYPE_CLASS_NUMBER);
        minutes.setFilters(new InputFilter[]{new InputFilter.LengthFilter(3)});
        minutes.setText(saved == null ? String.valueOf(ReminderEngine.lead(this)) : saved.getString("draftLead", "15"));
        add(content, minutes, 0);
        notifications = button(content, "允许发送通知", this::openNotificationPermission, 12);
        exact = button(content, "允许精确闹钟", this::openExactAlarmPermission, 4);
        status = new TextView(this);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(content, status, 12);
        save = button(content, "保存", this::save, 16);
        button(content, "返回课格", this::finish, 4);
        enabled.setOnCheckedChangeListener((view, checked) -> updateState());
    }

    @Override protected void onResume() {
        super.onResume();
        updateState();
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        out.putBoolean("draftEnabled", enabled.isChecked());
        out.putString("draftLead", minutes.getText().toString());
        super.onSaveInstanceState(out);
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == NOTIFICATIONS_REQUEST) updateState();
    }

    private void updateState() {
        boolean checked = enabled.isChecked();
        minutes.setEnabled(checked);
        notifications.setVisibility(checked && !ReminderEngine.hasNotifications(this) ? View.VISIBLE : View.GONE);
        exact.setVisibility(checked && !ReminderEngine.hasExactAlarm(this) ? View.VISIBLE : View.GONE);
        int current = ++revision;
        Context app = getApplicationContext();
        ReminderEngine.WORK.execute(() -> {
            ReminderEngine.Status value = ReminderEngine.refresh(app);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || current != revision) return;
                if (checked != ReminderEngine.enabled(app)) {
                    status.setText(checked ? "保存后启用；通知和精确闹钟均获准后才会提醒。" : "保存后取消已安排的提醒。");
                } else {
                    show(value);
                }
            });
        });
    }

    private void save() {
        boolean checked = enabled.isChecked();
        int lead = ReminderEngine.lead(this);
        if (checked) {
            try { lead = Integer.parseInt(minutes.getText().toString()); }
            catch (NumberFormatException invalid) { lead = 0; }
            if (lead < 1 || lead > ReminderSchedule.MAX_LEAD) {
                minutes.setError("请输入 1 到 120 的整数");
                minutes.requestFocus();
                return;
            }
        }
        final int value = lead;
        int current = ++revision;
        save.setEnabled(false);
        Context app = getApplicationContext();
        ReminderEngine.WORK.execute(() -> {
            ReminderEngine.Status result = ReminderEngine.configure(app, checked, value);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                save.setEnabled(true);
                if (current == revision) show(result);
            });
        });
    }

    private void show(ReminderEngine.Status value) {
        switch (value.state) {
            case OFF: status.setText("课前提醒已关闭。"); break;
            case NO_NOTIFICATION: status.setText("尚未允许通知，不会发出提醒。"); break;
            case NO_EXACT_ALARM: status.setText("尚未允许精确闹钟，不会安排提醒。"); break;
            case NO_TIMETABLE: status.setText("没有可用课表或学期起始日，暂不安排提醒。"); break;
            case NONE_UPCOMING: status.setText("本学期没有可安排的后续课程。"); break;
            case ARMED:
                String time = DateTimeFormatter.ofPattern("M 月 d 日 HH:mm", Locale.CHINA)
                        .format(Instant.ofEpochMilli(value.at).atZone(ReminderSchedule.ZONE));
                status.setText("下一次提醒：" + time + "（北京时间）");
                break;
            default: status.setText("暂时无法安排提醒，请重新打开设置检查权限和课表。");
        }
    }

    private void openNotificationPermission() {
        ReminderEngine.ensureChannel(this);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED &&
                (!getPreferences(MODE_PRIVATE).getBoolean("askedForNotifications", false) ||
                        shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("askedForNotifications", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS_REQUEST);
        } else {
            openSystem(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
        }
    }

    private void openExactAlarmPermission() {
        if (Build.VERSION.SDK_INT >= 31) openSystem(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                Uri.fromParts("package", getPackageName(), null)));
    }

    private void openSystem(Intent intent) {
        try { startActivity(intent); }
        catch (ActivityNotFoundException | SecurityException missing) {
            ++revision;
            status.setText("无法打开系统授权页面，请在系统设置中手动允许课格的提醒权限。");
        }
    }

    private Button button(LinearLayout parent, String title, Runnable action, int gap) {
        Button button = new Button(this);
        button.setText(title);
        button.setMinHeight(dp(48));
        button.setOnClickListener(view -> action.run());
        add(parent, button, gap);
        return button;
    }

    private void add(LinearLayout parent, View view, int gap) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(gap);
        parent.addView(view, params);
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
