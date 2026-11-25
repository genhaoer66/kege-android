package com.kege.snut;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        boolean due = ReminderEngine.ACTION_DUE.equals(action);
        if (!due && !Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_TIME_CHANGED.equals(action) &&
                !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action) && !ReminderEngine.ACTION_EXACT_CHANGED.equals(action)) return;
        Context app = context.getApplicationContext();
        long at = due ? intent.getLongExtra(ReminderEngine.EXTRA_AT, 0) : 0;
        PendingResult result = goAsync();
        ReminderEngine.WORK.execute(() -> {
            try {
                if (due) ReminderEngine.deliver(app, at);
                else ReminderEngine.refresh(app);
            } finally {
                result.finish();
            }
        });
    }
}
