package com.kege.snut;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;
import org.json.JSONObject;

/**
 * Narrow storage facade for the network build. It exposes only operations that
 * the JS contract needs; credential and cookie contents never enter logs or
 * Web Storage. The class is not included in the offline preview.
 */
public final class NativeStorageBridge {
    private final Context context;
    private final CredentialStore credentials;
    private final boolean nativeCredentialsOnly;
    private final SnapshotStore snapshot;
    private final SnapshotStore exams;
    private final SharedPreferences settings;

    public NativeStorageBridge(Context context) {
        this(context, false);
    }

    NativeStorageBridge(Context context, boolean nativeCredentialsOnly) {
        this.context = context.getApplicationContext();
        this.credentials = new CredentialStore(this.context);
        this.nativeCredentialsOnly = nativeCredentialsOnly;
        this.snapshot = new SnapshotStore(this.context);
        this.exams = nativeCredentialsOnly ? new SnapshotStore(this.context, "exams") : null;
        this.settings = this.context.getSharedPreferences(ReminderEngine.SETTINGS_PREFS, Context.MODE_PRIVATE);
    }

    @JavascriptInterface
    public synchronized String loadCredentials() {
        if (nativeCredentialsOnly) return "";
        try {
            CredentialStore.Credentials value = credentials.load();
            if (value == null) return "";
            JSONObject result = new JSONObject();
            result.put("username", value.username);
            result.put("password", value.password);
            return result.toString();
        } catch (Exception error) {
            return "";
        }
    }

    @JavascriptInterface
    public synchronized boolean saveCredentials(String username, String password) {
        if (nativeCredentialsOnly) return false;
        try {
            credentials.save(username, password);
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean clearCredentials() {
        try {
            credentials.clear();
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean saveSnapshot(String json, String updatedAt, String semesterId) {
        try {
            snapshot.save(semesterId, json, updatedAt);
            ReminderEngine.snapshotSaved(context, semesterId);
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized String loadSnapshot(String semesterId) {
        try {
            String value = snapshot.load(semesterId);
            return value == null ? "" : value;
        } catch (Exception error) {
            return "";
        }
    }

    @JavascriptInterface
    public synchronized String listSemesters() {
        try {
            return snapshot.listSemesters();
        } catch (Exception error) {
            return "[]";
        }
    }

    @JavascriptInterface
    public synchronized boolean saveExams(String json, String updatedAt) {
        if (exams == null || json == null || json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 2 * 1024 * 1024) return false;
        try {
            exams.save("current", json, updatedAt);
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized String loadExams() {
        if (exams == null) return "";
        try {
            String value = exams.load("current");
            return value == null ? "" : value;
        } catch (Exception error) {
            return "";
        }
    }

    @JavascriptInterface
    public synchronized boolean clearSnapshot() {
        try {
            boolean remindersCleared = ReminderEngine.clear(context);
            snapshot.clear();
            if (exams != null) exams.clear();
            return remindersCleared;
        } catch (Exception error) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized String getSettings() {
        return settings.getString(ReminderEngine.SETTINGS_KEY, "");
    }

    @JavascriptInterface
    public synchronized boolean setSettings(String json) {
        try {
            new JSONObject(json);
            boolean saved = settings.edit().putString(ReminderEngine.SETTINGS_KEY, json).commit();
            if (saved) ReminderEngine.refreshSoon(context);
            return saved;
        } catch (Exception error) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean clearSettings() {
        boolean remindersCleared = ReminderEngine.clear(context);
        return settings.edit().clear().commit() && remindersCleared;
    }
}
