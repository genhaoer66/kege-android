package com.kege.snut;

import android.webkit.WebView;

/** Offline preview fixture with the real reminder engine, separate application ID and no networking. */
public final class ReminderDemoActivity extends MainActivity {
    @Override protected void addLocalCapabilities(WebView view) {
        view.addJavascriptInterface(new ReminderSettingsBridge(this), "KegeReminderSettings");
    }

    @Override protected void onResume() {
        super.onResume();
        ReminderEngine.refreshSoon(this);
    }
}
