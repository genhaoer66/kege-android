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
    private static final int VPS_MAX_BODY_BYTES = 2 * 1024 * 1024;
    // Outside the bearer-token alphabet; never sent on the wire.
    private static final String VPS_PUBLIC_MODE = ":public:";
    private static final long VPS_TOKEN_TTL_MS = 30L * 24 * 60 * 60 * 1000;
    private final CredentialStore vpsCredentials;
    private final String vpsHost;
    private final ExecutorService executor;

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
        this(web, allowedHosts, persistCookies, usbFixture, null);
    }

    NativeBridge(WebView web, Set<String> allowedHosts, boolean persistCookies, boolean usbFixture, String vpsHost) {
        boolean vps = vpsHost != null;
        this.vpsHost = vpsHost;
        this.web = web;
        this.vpsCredentials = vps ? new CredentialStore(web.getContext()) : null;
        this.executor = vps ? Executors.newSingleThreadExecutor() : Executors.newFixedThreadPool(2);
        this.usbFixture = usbFixture;
        this.userAgent = web.getSettings().getUserAgentString();
        this.allowedHosts = new HashSet<>();
        if (allowedHosts != null) {
            for (String host : allowedHosts) {
                if (host != null && !host.trim().isEmpty()) this.allowedHosts.add(host.trim().toLowerCase(Locale.ROOT));
            }
        }
        CookieStore store = persistCookies ? new PersistentCookieStore(web.getContext()) : null;
        CookieHandler.setDefault(new CookieManager(store, vps ? CookiePolicy.ACCEPT_NONE : CookiePolicy.ACCEPT_ORIGINAL_SERVER));
    }

    @JavascriptInterface
    public void req(final String id, final String method, final String url,
                    final String body, final String referer, final String headersJson) {
        executor.execute(new Runnable() {
            @Override
            public void run() {
                if (vpsCredentials != null) sendVps(id, method, url, body);
                else send(id, method, url, body, referer, headersJson);
            }
        });
    }

    private void sendVps(String id, String method, String path, String body) {
        HttpURLConnection connection = null;
        JSONObject result = new JSONObject();
        try {
            // Relative route selectors only: JS supplies neither origin nor headers.
            boolean login = "POST".equals(method) && "/api/login".equals(path);
            boolean snapshot = "GET".equals(method) && ("/api/timetable".equals(path) || "/api/exams".equals(path));
            if ((!login && !snapshot) || vpsHost.isEmpty()) throw new IOException("Invalid VPS route");
            URL target = new URL("https", vpsHost, 443, path);
            if (!"https".equals(target.getProtocol()) || !vpsHost.equals(target.getHost()) ||
                    target.getPort() != 443 || !target.getPath().startsWith("/api/") ||
                    target.getUserInfo() != null || target.getRef() != null) throw new IOException("Invalid VPS origin");

            CredentialStore.Credentials token = snapshot ? vpsCredentials.load() : null;
            if (snapshot && (token == null || Long.parseLong(token.username) <= System.currentTimeMillis())) {
                if (token != null) vpsCredentials.clear();
                result.put("status", 401);
            } else {
                connection = (HttpURLConnection) target.openConnection(Proxy.NO_PROXY);
                connection.setConnectTimeout(TIMEOUT_MS);
                connection.setReadTimeout(TIMEOUT_MS);
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setRequestMethod(method);
                connection.setRequestProperty("Accept", "application/json");
                if (login) {
                    Object supplied = new JSONObject(body).opt("password");
                    if (!(supplied instanceof String) || ((String) supplied).length() > 1024) throw new IOException("Invalid VPS login");
                    String password = (String) supplied;
                    byte[] payload = new JSONObject().put("password", password).toString().getBytes(StandardCharsets.UTF_8);
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    connection.setFixedLengthStreamingMode(payload.length);
                    connection.setDoOutput(true);
                    try (OutputStream output = connection.getOutputStream()) { output.write(payload); }
                } else if (!VPS_PUBLIC_MODE.equals(token.password)) {
                    connection.setRequestProperty("Authorization", "Bearer " + token.password);
                }
                int status = connection.getResponseCode();
                if (snapshot && status == 401) vpsCredentials.clear();
                if (status == 200) {
                    byte[] bytes = readBody(connection, status, VPS_MAX_BODY_BYTES);
                    if (login) {
                        JSONObject reply = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                        Object issued = reply.opt("token");
                        boolean publicMode = issued == null || issued == JSONObject.NULL;
                        if (!Boolean.TRUE.equals(reply.opt("ok")) || (!publicMode &&
                                (!(issued instanceof String) || !((String) issued).matches("[A-Za-z0-9._~+/-]{1,4096}={0,2}")))) {
                            throw new IOException("Invalid VPS login response");
                        }
                        vpsCredentials.save(Long.toString(System.currentTimeMillis() + VPS_TOKEN_TTL_MS),
                                publicMode ? VPS_PUBLIC_MODE : (String) issued);
                    } else {
                        result.put("bodyBase64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    }
                }
                result.put("status", status);
            }
        } catch (Exception ignored) {
            // Do not expose upstream URLs, tokens, error bodies or access passwords.
            result = new JSONObject();
            try { result.put("status", 599); } catch (JSONException impossible) { }
        } finally {
            if (connection != null) connection.disconnect();
        }
        callback(id, result);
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
            result.put("bodyBase64", Base64.encodeToString(readBody(connection, status, Integer.MAX_VALUE), Base64.NO_WRAP));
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

    private static byte[] readBody(HttpURLConnection connection, int status, int limit) throws IOException {
        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (stream == null) return new byte[0];
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (count > limit - output.size()) throw new IOException("Response body limit exceeded");
                output.write(buffer, 0, count);
            }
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

