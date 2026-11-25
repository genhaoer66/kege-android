package com.kege.snut;

import android.app.Activity;
import android.content.Intent;
import android.webkit.JavascriptInterface;

/** Bundled frontend can open settings; it cannot grant permissions or set an alarm. */
public final class ReminderSettingsBridge {
    private final Activity activity;

    public ReminderSettingsBridge(Activity activity) { this.activity = activity; }

    @JavascriptInterface public void open() {
        activity.runOnUiThread(() -> {
            if (!activity.isFinishing() && !activity.isDestroyed()) {
                activity.startActivity(new Intent(activity, ReminderSettingsActivity.class));
            }
        });
    }
}
