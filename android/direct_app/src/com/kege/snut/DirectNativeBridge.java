package com.kege.snut;

import android.content.Context;
import android.os.SystemClock;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import javax.net.ssl.HttpsURLConnection;

/** The direct APK's only network bridge. No generic headers, proxy, or redirect following. */
public final class DirectNativeBridge {
    private static final int MAX_REQUESTS = 16;
    private static final long MIN_REQUEST_INTERVAL_MS = 900;
    private static final int BODY_LIMIT = 2 * 1024 * 1024;
    private static final long AUTH_COOKIE_TTL_MS = 7L * 24 * 60 * 60 * 1000L;
    private static final long EAMS_COOKIE_TTL_MS = 2L * 60 * 60 * 1000L;
    private final WebView web;
    private final String agent;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    // Even a domain-wide CAS cookie must never cross onto the HTTP origin.
    private final DirectCookieJar authStore;
    private final DirectCookieJar eamsStore;
    private final CookieManager authCookies;
    private final CookieManager eamsCookies;
    private int count;
    private boolean active;
    private boolean persistSession;
    // Each server has its own cooldown, which persists across rounds.
    private long nextAuth;
    private long nextEams;

    DirectNativeBridge(Context context, WebView web) {
        CookieHandler.setDefault(null); // This isolated process uses only the two explicit jars below.
        this.web = web;
        this.agent = web.getSettings().getUserAgentString();
        this.authStore = new DirectCookieJar(
            "authserver.snut.edu.cn",
            true,
            AUTH_COOKIE_TTL_MS,
            new DirectCookieVault(context, "kege_direct_auth_cookies", "kege.direct.auth.cookies.v1")
        );
        this.eamsStore = new DirectCookieJar(
            "jwgl.snut.edu.cn",
            false,
            EAMS_COOKIE_TTL_MS,
            new DirectCookieVault(context, "kege_direct_eams_cookies", "kege.direct.eams.cookies.v1")
        );
        this.authCookies = new CookieManager(authStore, CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        this.eamsCookies = new CookieManager(eamsStore, CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        boolean hasSaved = authStore.hasCookies() || eamsStore.hasCookies();
        this.persistSession = hasSaved;
        this.authStore.setPersistEnabled(hasSaved);
        this.eamsStore.setPersistEnabled(hasSaved);
        this.retainedEams = eamsStore.hasCookies();
    }

    @JavascriptInterface public String authBase() { return DirectPolicy.AUTH; }
    @JavascriptInterface public String eamsBase() { return DirectPolicy.EAMS; }

    @JavascriptInterface public synchronized boolean hasSavedSession() {
        return authStore.hasCookies() || eamsStore.hasCookies();
    }

    @JavascriptInterface public synchronized boolean hasAuthSession() {
        return authStore.hasCookies();
    }

    @JavascriptInterface public synchronized boolean hasEamsSession() {
        return retainedEams && eamsStore.hasCookies();
    }

    @JavascriptInterface public synchronized void setPersistSession(boolean persist) {
        persistSession = persist;
        authStore.setPersistEnabled(persist);
        eamsStore.setPersistEnabled(persist);
    }

    @JavascriptInterface public synchronized boolean beginRound() {
        if (active) return false;
        clearCookies();
        count = 0;
        active = true;
        return true;
    }

    @JavascriptInterface public synchronized boolean beginResumeRound() {
        if (active || !(authStore.hasCookies() || eamsStore.hasCookies())) return false;
        count = 0;
        examRound = false;
        gradeRound = false;
        active = true;
        return true;
    }

    private boolean examRound;
    private boolean gradeRound;
    private boolean retainedEams;

    @JavascriptInterface public synchronized boolean beginExamRound() {
        if (active || !retainedEams || !eamsStore.hasCookies()) {
            if (!eamsStore.hasCookies()) retainedEams = false;
            return false;
        }
        count = 0;
        examRound = true;
        active = true;
        return true;
    }

    @JavascriptInterface public synchronized boolean beginGradeRound() {
        if (active || !retainedEams || !eamsStore.hasCookies()) {
            if (!eamsStore.hasCookies()) retainedEams = false;
            return false;
        }
        count = 0;
        gradeRound = true;
        active = true;
        return true;
    }

    @JavascriptInterface public synchronized boolean beginProfileRound() {
        if (active || !retainedEams || !eamsStore.hasCookies()) {
            if (!eamsStore.hasCookies()) retainedEams = false;
            return false;
        }
        count = 0;
        active = true;
        return true;
    }

    @JavascriptInterface public synchronized void finishRound() {
        if (!active) return;
        if (!persistSession) {
            authStore.removeAll();
        }
        retainedEams = eamsStore.hasCookies();
        active = false;
        examRound = false;
        gradeRound = false;
    }

    @JavascriptInterface public synchronized void endRound() {
        active = false;
        clearCookies();
    }

    @JavascriptInterface public synchronized void clearEamsCookies() {
        eamsStore.removeAll();
        retainedEams = false;
    }

    @JavascriptInterface public synchronized void clearAuthCookies() {
        authStore.removeAll();
    }

    @JavascriptInterface public synchronized boolean clearSession() {
        active = false;
        persistSession = false;
        retainedEams = false;
        examRound = false;
        gradeRound = false;
        boolean clearedAuth = authStore.clearAllSafely();
        boolean clearedEams = eamsStore.clearAllSafely();
        return clearedAuth && clearedEams;
    }

    private void clearCookies() {
        persistSession = false;
        retainedEams = false;
        examRound = false;
        gradeRound = false;
        authStore.setPersistEnabled(false);
        eamsStore.setPersistEnabled(false);
        authStore.removeAll();
        eamsStore.removeAll();
    }

    private synchronized void abortActiveRound(Exception failure) {
        active = false;
        examRound = false;
        gradeRound = false;
        if (!persistSession || failure instanceof DirectPolicy.Rejection) {
            clearCookies();
        } else {
            retainedEams = eamsStore.hasCookies();
        }
    }

    @JavascriptInterface public void req(String id, String method, String url, String body,
            String unusedReferer, String unusedHeaders) {
        worker.execute(() -> {
            JSONObject result;
            try {
                result = send(method, url, body);
            } catch (Exception failure) {
                abortActiveRound(failure);
                if (failure instanceof InterruptedException) Thread.currentThread().interrupt();
                result = new JSONObject(DirectFailure.describe(failure));
            }
            final String script = "window.__kegeNativeCallback(" + JSONObject.quote(id) + "," + result + ")";
            web.post(() -> web.evaluateJavascript(script, null));
        });
    }

    private synchronized JSONObject send(String method, String url, String body) throws Exception {
        if (!active || count >= MAX_REQUESTS || url == null || url.length() > 8192 || body == null) {
            throw new DirectFailure.RoundState();
        }
        URI uri = DirectPolicy.parseUri(url);
        String route = DirectPolicy.validate(method, uri, body);
        if (!DirectPolicy.permitsRound(method, route, body, examRound, gradeRound)) {
            throw new DirectFailure.RoundState();
        }
        boolean auth = "https".equals(uri.getScheme());
        long delay = (auth ? nextAuth : nextEams) - SystemClock.elapsedRealtime();
        if (delay > 0) Thread.sleep(delay);
        count++;
        CookieManager cookies = auth ? authCookies : eamsCookies;
        InetAddress pinned = auth ? DirectDualStack.resolveFastest(uri.getHost(), uri.getPort() > 0 ? uri.getPort() : 443) : null;
        URL targetUrl = pinned != null ? DirectDualStack.buildPinnedUrl(uri, pinned) : uri.toURL();
        HttpURLConnection connection = (HttpURLConnection) targetUrl.openConnection(Proxy.NO_PROXY);
        if (pinned != null && connection instanceof HttpsURLConnection) {
            DirectDualStack.configureTlsForPinnedHost((HttpsURLConnection) connection, uri.getHost());
        }
        int status = -1;
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(15000);
            connection.setRequestMethod(method);
            connection.setRequestProperty("User-Agent", agent);
            connection.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9");
            DirectPolicy.applyGradeResultHeaders(connection, method, route);
            for (String cookie : cookies.get(uri, Collections.emptyMap()).getOrDefault("Cookie", Collections.emptyList())) {
                connection.addRequestProperty("Cookie", cookie);
            }
            byte[] bytes = null;
            if ("POST".equals(method)) {
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                if (auth) {
                    connection.setRequestProperty("Origin", "https://" + uri.getHost());
                    connection.setRequestProperty("Referer", uri.toASCIIString());
                } else if (!DirectPolicy.GRADE_ENTRY.equals(route)) {
                    connection.setRequestProperty("Referer", gradeRound ? "http://jwgl.snut.edu.cn" + DirectPolicy.GRADE_ENTRY :
                        examRound ? "http://jwgl.snut.edu.cn" + DirectPolicy.EXAM_ENTRY : DirectPolicy.EAMS + "/courseTableForStd.action");
                    if (DirectPolicy.DATA_QUERY.equals(route) || DirectPolicy.EXAM_ENTRY.equals(route)) connection.setRequestProperty("X-Requested-With", "XMLHttpRequest");
                }
                bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
            }
            // Distinguish a timeout during explicit connection setup from subsequent I/O.
            try {
                try { connection.connect(); }
                catch (SocketTimeoutException ignored) { throw new DirectFailure.ConnectTimeout(); }
                if (bytes != null) {
                    try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
                }
                status = connection.getResponseCode();
                cookies.put(uri, connection.getHeaderFields());
                JSONObject headers = new JSONObject();
                headers.put("location", connection.getHeaderField("Location"));
                headers.put("content-type", connection.getContentType());
                return new JSONObject().put("status", status).put("headers", headers)
                    .put("bodyBase64", Base64.encodeToString(read(connection, status), Base64.NO_WRAP));
            } catch (Exception failure) {
                if (pinned != null && !(failure instanceof DirectFailure.ResponseTooLarge)) {
                    DirectDualStack.invalidate(uri.getHost());
                }
                throw failure;
            }
        } finally {
            connection.disconnect();
            boolean ssoRedirect = !auth && "/eams/ssoLogin.action".equals(route) && (status == 301 || status == 302 || status == 303);
            if (!ssoRedirect) {
                long next = SystemClock.elapsedRealtime() + MIN_REQUEST_INTERVAL_MS;
                if (auth) nextAuth = next;
                else nextEams = next;
            }
        }
    }

    private static byte[] read(HttpURLConnection connection, int status) throws IOException {
        if (connection.getContentLengthLong() > BODY_LIMIT) throw new DirectFailure.ResponseTooLarge();
        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (stream == null) return new byte[0];
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int size;
            long deadline = SystemClock.elapsedRealtime() + 30000;
            while ((size = in.read(buffer)) != -1) {
                if (size > BODY_LIMIT - out.size()) throw new DirectFailure.ResponseTooLarge();
                if (SystemClock.elapsedRealtime() > deadline) throw new SocketTimeoutException();
                out.write(buffer, 0, size);
            }
            return out.toByteArray();
        }
    }

    void close() { worker.shutdownNow(); }
}
