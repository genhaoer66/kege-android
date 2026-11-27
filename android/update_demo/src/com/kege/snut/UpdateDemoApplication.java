package com.kege.snut;

import android.app.Application;

import java.io.IOException;

/** Recovery of abandoned fixture files before this process accepts any new update. */
public final class UpdateDemoApplication extends Application {
    private boolean cacheReady;

    @Override public void onCreate() {
        super.onCreate();
        try {
            UpdateApkStaging.pruneAbandoned(getCacheDir());
            cacheReady = true;
        } catch (IOException | RuntimeException ignored) {
            // Do not start a new handoff if the private staging directory is unhealthy.
        }
    }

    boolean isUpdateCacheReady() { return cacheReady; }
}
