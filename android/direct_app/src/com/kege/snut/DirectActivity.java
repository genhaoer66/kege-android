package com.kege.snut;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.net.Uri;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;

/** Only built-in assets or verified WebBundle overrides are rendered. School responses never become WebView documents. */
public final class DirectActivity extends Activity {
    private static final String LOCAL = "https://kege.invalid";
    private WebView web;
    private DirectNativeBridge bridge;
    private WebBundleManager bundles;
    private DirectUpdater updater;
    private volatile boolean lastSystemDark;

    @Override public void onCreate(Bundle instance) {
        super.onCreate(instance);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        web = new WebView(this);
        web.setImportantForAutofill(WebView.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        bridge = new DirectNativeBridge(this, web);
        bundles = new WebBundleManager(this);
        updater = new DirectUpdater(this, web, bundles);
        web.addJavascriptInterface(bridge, "NativeBridge");
        web.addJavascriptInterface(updater, "KegeDirectUpdate");
        web.addJavascriptInterface(new CalendarShareBridge(this), "KegeCalendarShare");
        web.addJavascriptInterface(new DirectStorage(this), "NativeStorage");
        web.addJavascriptInterface(new SystemThemeBridge(), "KegeSystemTheme");
        lastSystemDark = isSystemNightMode(getResources().getConfiguration());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("GET".equals(request.getMethod()) && "https".equals(uri.getScheme()) &&
                        "kege.invalid".equals(uri.getEncodedAuthority())) {
                    String path = uri.getEncodedPath();
                    if (path != null && path.matches("/(index\\.html|app\\.js|(?:style|direct)\\.css|native/(crypto|parse_timetable|parse_html_table|parse_exams|parse_grades|parse_profile|api|session|direct_session|direct_app|direct_api|bridge)\\.js|data/(exams|grades|timetable|periods|calendar_export)\\.js)")) {
                        String mime = path.endsWith(".html") ? "text/html" : path.endsWith(".css") ? "text/css" : "application/javascript";
                        String relPath = path.substring(1);
                        try {
                            InputStream overridden = bundles != null ? bundles.openAsset(relPath) : null;
                            InputStream stream = overridden != null ? overridden : getAssets().open(relPath);
                            return new WebResourceResponse(mime, "UTF-8", stream);
                        } catch (IOException ignored) { }
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        setContentView(web);
        applySystemBars(lastSystemDark ? "#0F1217" : "#F6F7F9", lastSystemDark);
        web.loadUrl(LOCAL + "/index.html");
    }

    private static boolean isSystemNightMode(Configuration config) {
        return config != null && (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void notifySystemScheme(Configuration config) {
        if (web == null) return;
        final boolean dark = isSystemNightMode(config);
        lastSystemDark = dark;
        web.post(() -> {
            if (web != null) {
                web.evaluateJavascript(
                    "window.KegeOnSystemSchemeChange && window.KegeOnSystemSchemeChange(" + (dark ? "true" : "false") + ");",
                    null
                );
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void applySystemBars(String bgHex, boolean darkScheme) {
        if (bgHex == null || !bgHex.matches("#[0-9a-fA-F]{6}")) return;
        int color = Color.parseColor(bgHex);
        if (web != null) web.setBackgroundColor(color);
        Window window = getWindow();
        if (window == null) return;
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);
        View decor = window.getDecorView();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller == null && decor != null) controller = decor.getWindowInsetsController();
            if (controller != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(darkScheme ? 0 : mask, mask);
            }
        } else if (decor != null) {
            int flags = decor.getSystemUiVisibility();
            int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility(darkScheme ? (flags & ~lightFlags) : (flags | lightFlags));
        }
    }

    @Override public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        notifySystemScheme(newConfig);
    }

    @Override protected void onResume() {
        super.onResume();
        notifySystemScheme(getResources().getConfiguration());
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("typeof window.closeCourseDetails === 'function' && window.closeCourseDetails()",
            handled -> { if (!"true".equals(handled)) finish(); });
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == DirectUpdater.INSTALL_REQUEST_CODE && updater != null) updater.onInstallResult(result);
    }

    @Override protected void onDestroy() {
        if (updater != null) updater.close();
        bridge.close();
        setContentView(new android.view.View(this));
        web.destroy();
        super.onDestroy();
    }

    public static final class DirectStorage {
        private final CredentialStore credentials;
        private final SnapshotStore snapshots;

        private final SnapshotStore exams;
        private final SnapshotStore grades;
        private final SnapshotStore profile;

        DirectStorage(Activity activity) {
            credentials = new CredentialStore(activity);
            snapshots = new SnapshotStore(activity);
            exams = new SnapshotStore(activity, "exams");
            grades = new SnapshotStore(activity, "grades");
            profile = new SnapshotStore(activity, "profile");
        }

        @JavascriptInterface public String loadCredentials() {
            try {
                CredentialStore.Credentials c = credentials.load();
                return c == null ? "" : new JSONObject().put("username", c.username).put("password", c.password).toString();
            } catch (Exception ignored) { return ""; }
        }

        @JavascriptInterface public boolean saveCredentials(String username, String password) {
            try { credentials.save(username, password); return true; }
            catch (Exception ignored) { return false; }
        }

        @JavascriptInterface public boolean clearCredentials() {
            try { credentials.clear(); return true; }
            catch (Exception ignored) { return false; }
        }

        @JavascriptInterface public boolean saveSnapshot(String json, String at, String id) {
            try { snapshots.save(id, json, at); return true; }
            catch (Exception ignored) { return false; }
        }

        @JavascriptInterface public String loadSnapshot(String id) {
            try { return snapshots.load(id); }
            catch (Exception ignored) { return ""; }
        }

        @JavascriptInterface public String listSemesters() {
            try { return snapshots.listSemesters(); }
            catch (Exception ignored) { return "[]"; }
        }

        @JavascriptInterface public boolean saveExams(String json, String updatedAt, String key, boolean current) {
            if (key == null || !key.matches("[0-9]{1,10}")) return false;
            if (json == null || json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 2 * 1024 * 1024) return false;
            try {
                exams.save(key, json, updatedAt);
                if (current) exams.save("current", new org.json.JSONObject().put("target", key).toString(), updatedAt);
                return true;
            }
            catch (Exception ignored) { return false; }
        }

        @JavascriptInterface public String loadExams(String key) {
            if (key == null || !("current".equals(key) || key.matches("[0-9]{1,10}"))) return "";
            try {
                String value = exams.load(key);
                if (!"current".equals(key) || value == null) return value;
                // The legacy current snapshot has no verified numeric semester, so do not reuse it.
                String target = new org.json.JSONObject(value).optString("target");
                return target.matches("[0-9]{1,10}") ? exams.load(target) : "";
            }
            catch (Exception ignored) { return ""; }
        }

        @JavascriptInterface public String listExamSemesters() {
            try { return exams.listSemesters(); }
            catch (Exception ignored) { return "[]"; }
        }

        @JavascriptInterface public boolean saveGrades(String json, String updatedAt, String key) {
            if (!gradeKey(key)) return false;
            if (json == null || json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 2 * 1024 * 1024) return false;
            try { grades.save(key, json, updatedAt); return true; }
            catch (Exception ignored) { return false; }
        }

        @JavascriptInterface public String loadGrades(String key) {
            if (!gradeKey(key)) return null;
            try { return grades.load(key); }
            catch (Exception ignored) { return ""; }
        }

        private boolean gradeKey(String key) {
            return key != null && key.matches("current|[0-9]{1,10}");
        }

        @JavascriptInterface public String listGradeSemesters() {
            try { return grades.listSemesters(); }
            catch (Exception ignored) { return "[]"; }
        }

        @JavascriptInterface public boolean saveProfile(String json, String updatedAt) {
            if (json == null || json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 64 * 1024) return false;
            try { profile.save("current", json, updatedAt); return true; }
            catch (Exception ignored) { return false; }
        }

        @JavascriptInterface public String loadProfile() {
            try { return profile.load("current"); }
            catch (Exception ignored) { return ""; }
        }

        @JavascriptInterface public boolean clearSnapshot() {
            boolean cleared = true;
            try { snapshots.clear(); }
            catch (Exception ignored) { cleared = false; }
            try { exams.clear(); }
            catch (Exception ignored) { cleared = false; }
            try { grades.clear(); }
            catch (Exception ignored) { cleared = false; }
            try { profile.clear(); }
            catch (Exception ignored) { cleared = false; }
            return cleared;
        }
    }

    public final class SystemThemeBridge {
        @JavascriptInterface public boolean isSystemDark() {
            return lastSystemDark;
        }

        @JavascriptInterface public void syncSystemBars(String bgHex, boolean darkScheme) {
            if (bgHex == null || !bgHex.matches("#[0-9a-fA-F]{6}")) return;
            runOnUiThread(() -> applySystemBars(bgHex, darkScheme));
        }
    }
}
