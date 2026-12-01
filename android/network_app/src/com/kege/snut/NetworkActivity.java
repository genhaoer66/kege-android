package com.kege.snut;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.net.URL;

/**
 * Authenticated-build shell. The app only serves its bundled frontend through
 * the appassets origin; all upstream traffic must go through NativeBridge.
 * Default endpoint values are synthetic placeholders and are replaced only by
 * explicit build/intent configuration. No school URL is embedded here.
 */
public final class NetworkActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/index.html";
    private WebView web;
    private NativeBridge bridge;

    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        boolean dark = (getResources().getConfiguration().uiMode & 0x30) == 0x20;
        int surface = Color.parseColor(dark ? "#0E1213" : "#F5F6F4");
        getWindow().setStatusBarColor(surface);
        getWindow().setNavigationBarColor(surface);
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0 :
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        web = new WebView(this);
        web.setBackgroundColor(surface);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        boolean t04Mode = "com.kege.snut.t04test".equals(getPackageName());
        boolean usbFixture = "com.kege.snut.usbfixture".equals(getPackageName());
        boolean vpsMode = "com.kege.snut.vps".equals(getPackageName());
        String authBase;
        String eamsBase;
        Set<String> allowedHosts = new HashSet<>();
        if (vpsMode) {
            authBase = eamsBase = "";
        } else if (t04Mode) {
            // Endpoints are injected into this ignored, user-operated test build only.
            authBase = T04Config.AUTH_BASE;
            eamsBase = T04Config.EAMS_BASE;
            allowedHosts.add(Uri.parse(authBase).getHost());
            allowedHosts.add(Uri.parse(eamsBase).getHost());
        } else if (usbFixture) {
            authBase = "https://127.0.0.1:" + NativeBridge.USB_AUTH_PORT + "/authserver";
            eamsBase = "https://127.0.0.1:" + NativeBridge.USB_EAMS_PORT + "/eams";
            allowedHosts.add("127.0.0.1");
        } else {
            String authPort = validPort(extra("authPort", "9443"), "9443");
            String eamsPort = validPort(extra("eamsPort", "9080"), "9080");
            authBase = "https://10.0.2.2:" + authPort + "/authserver";
            eamsBase = "http://10.0.2.2:" + eamsPort + "/eams";
            allowedHosts.add("10.0.2.2");
        }
        bridge = new NativeBridge(web, allowedHosts, !t04Mode && !vpsMode, usbFixture, vpsMode ? VpsConfig.HOST : null);
        web.addJavascriptInterface(bridge, "NativeBridge");
        if (!t04Mode && !usbFixture && !vpsMode) web.addJavascriptInterface(new CalendarShareBridge(this), "KegeCalendarShare");
        if (!t04Mode && !usbFixture && !vpsMode && "1".equals(extra("testClearCookies", "0"))) {
            // Emulator-only recovery test hook; not present in the T-04 variant.
            bridge.clearCookies();
        }
        if (!t04Mode) {
            NativeStorageBridge storage = new NativeStorageBridge(this, vpsMode);
            web.addJavascriptInterface(storage, "NativeStorage");
            if (!usbFixture && !vpsMode) web.addJavascriptInterface(new ReminderSettingsBridge(this), "KegeReminderSettings");
        }
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!"GET".equals(request.getMethod()) || !ORIGIN.equals(uri.getScheme() + "://" + uri.getHost())) {
                    return notFound();
                }
                String path = uri.getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                String asset = assetName(path);
                return asset == null ? notFound() : asset(asset);
            }
        });
        setContentView(web);
        if (vpsMode) {
            web.loadUrl(HOME + "?vps=1");
            return;
        }
        String semesterId = "fixture-term";
        String semesterStart = "";
        String currentWeek = extra("currentWeek", "");
        String query = "?authBase=" + Uri.encode(authBase) + "&eamsBase=" + Uri.encode(eamsBase) +
            "&semesterId=" + Uri.encode(semesterId) + "&semesterStart=" + Uri.encode(semesterStart) +
            "&currentWeek=" + Uri.encode(currentWeek) + "&probeOnly=" + (t04Mode ? "1" : "0");
        web.loadUrl(HOME + query);
    }

    private String extra(String name, String fallback) {
        String value = getIntent().getStringExtra(name);
        return value == null || value.isEmpty() ? fallback : value;
    }

    private static String validPort(String value, String fallback) {
        try {
            int port = Integer.parseInt(value);
            return port >= 1 && port <= 65535 ? Integer.toString(port) : fallback;
        } catch (Exception invalidPort) {
            return fallback;
        }
    }

    private static String assetName(String path) {
        if (path.equals("/index.html")) return "index.html";
        if (path.equals("/app.js")) return "app.js";
        if (path.equals("/style.css")) return "style.css";
        if (path.equals("/favicon.svg")) return "favicon.svg";
        if (path.equals("/data/periods.js") || path.equals("/data/periods.json") || path.equals("/data/calendar_export.js") || path.equals("/data/timetable.js") || path.equals("/data/exams.js")) return path.substring(1);
        if (path.startsWith("/native/") && path.endsWith(".js")) return path.substring(1);
        return null;
    }

    private WebResourceResponse asset(String name) {
        String type = name.endsWith(".css") ? "text/css" : name.endsWith(".svg") ? "image/svg+xml" :
            name.endsWith(".json") ? "application/json" : "application/javascript";
        if (name.endsWith(".html")) type = "text/html";
        try {
            return new WebResourceResponse(type, "UTF-8", getAssets().open(name));
        } catch (IOException missing) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.closeCourseDetails()", handled -> {
            if (!"true".equals(handled)) super.onBackPressed();
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        if ("com.kege.snut.network".equals(getPackageName())) ReminderEngine.refreshSoon(this);
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) bridge.close();
        if (web != null) {
            setContentView(new View(this));
            web.destroy();
        }
        super.onDestroy();
    }
}


