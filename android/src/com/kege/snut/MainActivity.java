package com.kege.snut;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

public class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/index.html";
    private WebView web;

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
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        web.addJavascriptInterface(new CalendarShareBridge(this), "KegeCalendarShare");
        addLocalCapabilities(web);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if ("GET".equals(request.getMethod()) && url.startsWith(ORIGIN + "/")) {
                    String path = url.substring(ORIGIN.length());
                    if (path.equals("/api/timetable")) return asset("timetable.json", "application/json");
                    if (path.equals("/data/periods.json")) return asset("data/periods.json", "application/json");
                    if (path.equals("/data/calendar_export.js")) return asset("data/calendar_export.js", "application/javascript");
                    if (path.equals("/data/periods.js")) return asset("data/periods.js", "application/javascript");
                    if (path.equals("/data/timetable.js")) return asset("data/timetable.js", "application/javascript");
                    if (path.equals("/native/parse_html_table.js")) return asset("native/parse_html_table.js", "application/javascript");
                    if (path.equals("/native/parse_exams.js")) return asset("native/parse_exams.js", "application/javascript");
                    if (path.equals("/data/exams.js")) return asset("data/exams.js", "application/javascript");
                    if (path.equals("/data/exams_preview.json")) return asset("data/exams_preview.json", "application/json");
                    if (path.equals("/native/parse_grades.js")) return asset("native/parse_grades.js", "application/javascript");
                    if (path.equals("/data/grades.js")) return asset("data/grades.js", "application/javascript");
                    if (path.equals("/native/about_config.js")) return asset("native/about_config.js", "application/javascript");
                    if (path.equals("/data/about_preview.js")) return asset("data/about_preview.js", "application/javascript");
                    if (path.equals("/data/grades_preview.txt")) return asset("data/grades_preview.txt", "text/plain");
                    if (path.equals("/index.html")) return asset("index.html", "text/html");
                    if (path.equals("/style.css")) return asset("style.css", "text/css");
                    if (path.equals("/app.js")) return asset("app.js", "application/javascript");
                    if (path.equals("/favicon.svg")) return asset("favicon.svg", "image/svg+xml");
                }
                return notFound();
            }
        });
        setContentView(web);
        web.loadUrl(HOME);
    }

    protected void addLocalCapabilities(WebView view) {}

    private WebResourceResponse asset(String file, String type) {
        try {
            return new WebResourceResponse(type, "UTF-8", getAssets().open(file));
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
    protected void onDestroy() {
        web.removeJavascriptInterface("KegeCalendarShare");
        setContentView(new View(this));
        web.destroy();
        super.onDestroy();
    }
}
