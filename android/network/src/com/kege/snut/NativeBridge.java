package com.kege.snut;

import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.CookieStore;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Experimental network bridge; deliberately excluded from the offline preview build.
 * The Java side transports bytes only. Login, parsing, throttling and error mapping
 * stay in JavaScript so the browser and Android clients share one protocol layer.
 */
public final class NativeBridge {
    static final int USB_AUTH_PORT = 19443;
    static final int USB_EAMS_PORT = 19080;
    private static final int TIMEOUT_MS = 60_000;
    private final WebView web;
    private final String userAgent;
    private final Set<String> allowedHosts;
    private final boolean usbFixture;
    private final ExecutorService executor = Executors.newFixedThreadPool(2);

    public NativeBridge(WebView web) {
        this(web, Collections.singleton("10.0.2.2"));
    }

    public NativeBridge(WebView web, Set<String> allowedHosts) {
        this(web, allowedHosts, true);
    }

    /** In-memory mode is used by the user-operated T-04 probe so interrupted tests retain no session. */
    public NativeBridge(WebView web, Set<String> allowedHosts, boolean persistCookies) {
        this(web, allowedHosts, persistCookies, false);
    }

    public NativeBridge(WebView web, Set<String> allowedHosts, boolean persistCookies, boolean usbFixture) {
        this.web = web;
        this.usbFixture = usbFixture;
        this.userAgent = web.getSettings().getUserAgentString();
        this.allowedHosts = new HashSet<>();
        if (allowedHosts != null) {
            for (String host : allowedHosts) {
                if (host != null && !host.trim().isEmpty()) this.allowedHosts.add(host.trim().toLowerCase(Locale.ROOT));
            }
        }
        CookieStore store = persistCookies ? new PersistentCookieStore(web.getContext()) : null;
        CookieHandler.setDefault(new CookieManager(store, CookiePolicy.ACCEPT_ORIGINAL_SERVER));
    }

    @JavascriptInterface
    public void req(final String id, final String method, final String url,
                    final String body, final String referer, final String headersJson) {
        executor.execute(new Runnable() {
            @Override
            public void run() {
                send(id, method, url, body, referer, headersJson);
            }
        });
    }

    private void send(String id, String method, String url, String body,
                      String referer, String headersJson) {
        HttpURLConnection connection = null;
        JSONObject result = new JSONObject();
        try {
            URL target = new URL(url);
            if (!("http".equalsIgnoreCase(target.getProtocol()) || "https".equalsIgnoreCase(target.getProtocol()))) {
                throw new IOException("Unsupported request protocol");
            }
            if (!allowedHosts.contains(target.getHost().toLowerCase(Locale.ROOT))) {
                throw new IOException("Request host is not allowed");
            }
            if (usbFixture && !("https".equals(target.getProtocol()) && "127.0.0.1".equals(target.getHost())
                    && (target.getPort() == USB_AUTH_PORT || target.getPort() == USB_EAMS_PORT)
                    && target.getUserInfo() == null && target.getRef() == null)) {
                throw new IOException("USB fixture origin is not allowed");
            }
            connection = (HttpURLConnection) (usbFixture ? target.openConnection(Proxy.NO_PROXY) : target.openConnection());
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(method == null ? "GET" : method);
            connection.setRequestProperty("User-Agent", userAgent);
            if (referer != null && !referer.isEmpty()) connection.setRequestProperty("Referer", referer);
            applyHeaders(connection, headersJson);
            byte[] requestBytes = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
            if (requestBytes.length > 0) {
                connection.setDoOutput(true);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(requestBytes);
                }
            }
            int status = connection.getResponseCode();
            result.put("status", status);
            result.put("url", connection.getURL().toString());
            result.put("headers", headers(connection));
            result.put("bodyBase64", Base64.encodeToString(readBody(connection, status), Base64.NO_WRAP));
        } catch (Exception error) {
            try {
                result.put("status", 599);
                // Keep URLs, query parameters and payload details out of the JS error surface.
                result.put("error", error.getClass().getSimpleName());
            } catch (JSONException ignored) {
                // The callback below still receives a valid minimal error object.
            }
        } finally {
            if (connection != null) connection.disconnect();
        }
        callback(id, result);
    }

    private static void applyHeaders(HttpURLConnection connection, String headersJson) throws JSONException {
        if (headersJson == null || headersJson.isEmpty()) return;
        JSONObject headers = new JSONObject(headersJson);
        Iterator<String> names = headers.keys();
        while (names.hasNext()) {
            String name = names.next();
            connection.setRequestProperty(name, headers.optString(name, ""));
        }
    }

    private static JSONObject headers(HttpURLConnection connection) throws JSONException {
        JSONObject result = new JSONObject();
        for (String name : connection.getHeaderFields().keySet()) {
            if (name == null) continue;
            String lower = name.toLowerCase(Locale.ROOT);
            if (lower.equals("location") || lower.equals("content-type") || lower.equals("retry-after") ||
                    lower.equals("cache-control")) {
                result.put(name, connection.getHeaderField(name));
            }
        }
        return result;
    }

    private static byte[] readBody(HttpURLConnection connection, int status) throws IOException {
        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (stream == null) return new byte[0];
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }

    private void callback(final String id, final JSONObject result) {
        final String script = "window.__kegeNativeCallback(" + JSONObject.quote(id) + "," + result + ")";
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(script, null);
            }
        });
    }

    public void close() {
        executor.shutdownNow();
    }

    @JavascriptInterface
    public void clearCookies() {
        CookieHandler handler = CookieHandler.getDefault();
        if (handler instanceof CookieManager) {
            ((CookieManager) handler).getCookieStore().removeAll();
        }
    }
}

