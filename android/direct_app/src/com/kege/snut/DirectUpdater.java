package com.kege.snut;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.zip.GZIPInputStream;

/**
 * HTTPS app updater for the direct variant.
 * Reads UpdateConfig.MANIFEST_URL when pinned at build time, or an explicit HTTPS URL during testing,
 * verifies SHA-256 and signing certificate via AndroidUpdateApkInspector, and hands off via ApkProvider.
 */
public final class DirectUpdater {
    static final int INSTALL_REQUEST_CODE = 101;
    private static final int CONNECT_TIMEOUT_MS = 8_000;
    private static final int READ_TIMEOUT_MS = 15_000;
    private static final int APK_READ_TIMEOUT_MS = 30_000;
    private static final int NOTICE_TIMEOUT_MS = 5_000;

    private final Activity activity;
    private final WebView web;
    private final WebBundleManager bundles;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newFixedThreadPool(4);
    private final Runnable expireHandoff = () -> closeHandoff("更新读取授权已过期");

    private UpdateManifest.Candidate pendingCandidate;
    private ApkProvider.ReadHandoff activeHandoff;
    private boolean busy;
    private boolean backgroundChecked;
    private boolean noticeChecked;

    DirectUpdater(Activity activity, WebView web, WebBundleManager bundles) {
        this.activity = activity;
        this.web = web;
        this.bundles = bundles;
    }

    @JavascriptInterface public String defaultManifestUrl() {
        return UpdateConfig.MANIFEST_URL == null ? "" : UpdateConfig.MANIFEST_URL;
    }

    @JavascriptInterface public int currentVersionCode() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return (int) info.getLongVersionCode();
        } catch (Exception e) {
            return 0;
        }
    }

    @JavascriptInterface public String currentVersionName() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return info.versionName == null ? "" : info.versionName;
        } catch (Exception e) {
            return "";
        }
    }

    @JavascriptInterface public int currentBundleRevision() {
        return bundles == null ? WebBundlePolicy.BUNDLED_REVISION : bundles.currentRevision();
    }

    @JavascriptInterface public int pendingBundleRevision() {
        return bundles == null ? currentBundleRevision() : bundles.pendingRevision();
    }

    @JavascriptInterface public void reloadForBundle() {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            if (bundles != null) bundles.reloadActiveState(false);
            web.loadUrl("https://kege.invalid/index.html");
        });
    }

    @JavascriptInterface public void setScreenSecure(boolean secure) {
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) return;
            if (secure) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        });
    }

    @JavascriptInterface public void checkNoticeInBackground() {
        String pinned = defaultManifestUrl().trim();
        if (pinned.isEmpty()) return;
        synchronized (this) {
            if (noticeChecked) return;
            noticeChecked = true;
        }
        try {
            worker.execute(() -> {
                try {
                    URI manifestUri = resolveManifestUri(pinned);
                    URI noticeUri = NoticePolicy.deriveNoticeUri(manifestUri);
                    byte[] raw = downloadBytes(noticeUri, NoticePolicy.MAX_BYTES, NOTICE_TIMEOUT_MS);
                    NoticePolicy.Notice notice = NoticePolicy.parse(raw);
                    if (notice != null) {
                        emit(json("notice")
                            .put("id", notice.id)
                            .put("title", notice.title)
                            .put("body", notice.body)
                            .put("confirmText", notice.confirmText));
                    }
                } catch (Exception ignored) { }
            });
        } catch (RuntimeException ignored) { }
    }

    @JavascriptInterface public void checkBundleInBackground() {
        String pinned = defaultManifestUrl().trim();
        if (pinned.isEmpty() || bundles == null) return;
        synchronized (this) {
            if (backgroundChecked) return;
            backgroundChecked = true;
        }
        try {
            worker.execute(() -> {
                try {
                    URI manifestUri = resolveManifestUri(pinned);
                    int installedCode = currentVersionCode();
                    if (installedCode <= 0) return;
                    WebBundleManager.SyncResult res = bundles.syncFromApkManifestUri(manifestUri);
                    if (res.updated) {
                        emit(json("bundle_ready")
                            .put("rev", res.rev)
                            .put("notes", res.notes)
                            .put("message", "已就绪在线界面更新，点击即可应用"));
                    }
                } catch (Exception ignored) { }
            });
        } catch (RuntimeException ignored) { }
    }

    @JavascriptInterface public void checkUpdate(String suppliedUrl) {
        worker.execute(() -> runCheck(suppliedUrl));
    }

    @JavascriptInterface public void installPending() {
        worker.execute(this::runInstall);
    }

    void onInstallResult(int resultCode) {
        closeHandoff(resultCode == Activity.RESULT_OK ? "安装器已完成操作" : "安装已取消或未完成");
    }

    void close() {
        handler.removeCallbacks(expireHandoff);
        closeQuietly(activeHandoff);
        activeHandoff = null;
        worker.shutdownNow();
    }

    private void runCheck(String suppliedUrl) {
        synchronized (this) {
            if (busy) {
                emit("error", "正在检查或下载更新，请稍候");
                return;
            }
            busy = true;
            pendingCandidate = null;
        }
        try {
            URI manifestUri = resolveManifestUri(suppliedUrl);
            int installedCode = currentVersionCode();
            if (installedCode <= 0) throw new IllegalStateException("无法读取当前应用版本号");
            UpdateApkStaging.pruneAbandoned(
                UpdateApkStaging.dedicatedDirectory(activity.getCacheDir()).toFile());
            // 并发预拉取 bundle.json，避免无新版 APK 时再串行等待一次完整往返。
            Future<WebBundleManager.SyncResult> bundleFuture = bundles == null ? null : worker.submit(() -> {
                try { return bundles.syncFromApkManifestUri(manifestUri); }
                catch (Exception ignored) { return null; }
            });
            byte[] manifestBytes = downloadBytes(manifestUri, UpdateManifestJson.MAX_BYTES);
            UpdateManifest.Candidate candidate = UpdateManifest.selectJson(
                manifestBytes, installedCode, manifestUri.getHost());
            if (candidate == null) {
                if (bundleFuture != null) {
                    try {
                        WebBundleManager.SyncResult res = bundleFuture.get();
                        if (res != null && res.updated) {
                            emit(json("bundle_ready")
                                .put("rev", res.rev)
                                .put("notes", res.notes)
                                .put("message", "已下载在线资源更新，点击立即应用并刷新"));
                            return;
                        }
                    } catch (Exception ignored) { }
                }
                int activeRev = currentBundleRevision();
                emit(json("up_to_date")
                    .put("code", installedCode)
                    .put("version", currentVersionName())
                    .put("rev", activeRev)
                    .put("message", "当前已是最新版本（v" + currentVersionName() + "）"));
                return;
            }
            if (bundleFuture != null) bundleFuture.cancel(false);
            synchronized (this) {
                pendingCandidate = candidate;
            }
            emit(json("available")
                .put("code", candidate.code)
                .put("version", candidate.version)
                .put("notes", candidate.notes)
                .put("message", "发现新版本 v" + candidate.version));
        } catch (Exception e) {
            emit("error", describeFailure(e, "检查更新失败"));
        } finally {
            synchronized (this) {
                busy = false;
            }
        }
    }

    private void runInstall() {
        UpdateManifest.Candidate candidate;
        synchronized (this) {
            if (busy) {
                emit("error", "正在下载或校验更新，请稍候");
                return;
            }
            candidate = pendingCandidate;
            if (candidate == null) {
                emit("error", "请先检查更新");
                return;
            }
            busy = true;
        }
        UpdateApkStaging.VerifiedApk verified = null;
        try {
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                activity.runOnUiThread(() -> {
                    Intent permission = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(permission);
                });
                emit("need_permission", "请在系统设置中允许安装未知应用后，再点击下载并安装");
                return;
            }
            URI apkUri = URI.create(candidate.apkUrl);
            HttpURLConnection conn = openHttps(apkUri, CONNECT_TIMEOUT_MS, APK_READ_TIMEOUT_MS, false);
            try {
                int status = conn.getResponseCode();
                if (status != 200) throw new IOException(httpError(status));
                long contentLength = conn.getContentLengthLong();
                if (contentLength > UpdatePolicy.MAX_APK_BYTES) throw new IOException("安装包体积超出限制");
                try (InputStream in = conn.getInputStream()) {
                    verified = AndroidUpdateApkInspector.stageCandidate(
                        activity, in, candidate, UpdatePolicy.MAX_APK_BYTES);
                }
            } finally {
                conn.disconnect();
            }
            if (verified == null) {
                emit("error", "安装包校验未通过（SHA-256、包名、版本号或签名证书不匹配）");
                return;
            }
            UpdateApkStaging.VerifiedApk staged = verified;
            verified = null;
            activity.runOnUiThread(() -> launchInstaller(staged));
        } catch (Exception e) {
            closeQuietly(verified);
            emit("error", describeFailure(e, "下载安装包失败"));
        } finally {
            synchronized (this) {
                busy = false;
            }
        }
    }

    private void launchInstaller(UpdateApkStaging.VerifiedApk staged) {
        if (activity.isFinishing() || activity.isDestroyed()) {
            closeQuietly(staged);
            return;
        }
        closeQuietly(activeHandoff);
        activeHandoff = null;
        handler.removeCallbacks(expireHandoff);
        try {
            activeHandoff = ApkProvider.prepare(activity, staged);
            Intent intent = new Intent(Intent.ACTION_INSTALL_PACKAGE, activeHandoff.uri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.putExtra(Intent.EXTRA_RETURN_RESULT, true);
            handler.postDelayed(expireHandoff, UpdateApkReadGate.TTL_MILLIS);
            emit("installing", "校验通过，正在打开系统安装器…");
            activity.startActivityForResult(intent, INSTALL_REQUEST_CODE);
        } catch (RuntimeException e) {
            if (activeHandoff == null) closeQuietly(staged);
            closeQuietly(activeHandoff);
            activeHandoff = null;
            emit("error", "无法打开系统安装器");
        }
    }

    private void closeHandoff(String message) {
        handler.removeCallbacks(expireHandoff);
        if (activeHandoff != null) {
            closeQuietly(activeHandoff);
            activeHandoff = null;
            emit("done", message);
        }
    }

    private URI resolveManifestUri(String suppliedUrl) {
        String pinned = defaultManifestUrl().trim();
        String raw = pinned.isEmpty() ? (suppliedUrl == null ? "" : suppliedUrl.trim()) : pinned;
        if (raw.isEmpty()) throw new IllegalArgumentException("请先填写 HTTPS 更新清单地址（version.json）");
        URI uri = URI.create(raw);
        String host = uri.getHost();
        int port = uri.getPort();
        String authority = port == 443 ? host + ":443" : host;
        if (!"https".equalsIgnoreCase(uri.getScheme())
                || host == null || host.isEmpty()
                || (port != -1 && port != 443)
                || !authority.equalsIgnoreCase(uri.getRawAuthority())
                || uri.getRawUserInfo() != null
                || uri.getRawQuery() != null
                || uri.getRawFragment() != null
                || uri.getRawPath() == null
                || !uri.getRawPath().endsWith(".json")) {
            throw new IllegalArgumentException("更新清单地址必须是无参数且以 .json 结尾的 HTTPS 地址");
        }
        return uri;
    }

    private static HttpURLConnection openHttps(URI uri, int connectTimeoutMs, int readTimeoutMs, boolean allowGzip) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) uri.toURL().openConnection(Proxy.NO_PROXY);
        conn.setInstanceFollowRedirects(false);
        conn.setUseCaches(false);
        conn.setConnectTimeout(connectTimeoutMs);
        conn.setReadTimeout(readTimeoutMs);
        conn.setRequestMethod("GET");
        conn.setRequestProperty("Accept-Encoding", allowGzip ? "gzip" : "identity");
        return conn;
    }

    private static byte[] downloadBytes(URI uri, int maxBytes) throws IOException {
        return downloadBytes(uri, maxBytes, READ_TIMEOUT_MS);
    }

    private static byte[] downloadBytes(URI uri, int maxBytes, int timeoutMs) throws IOException {
        HttpURLConnection conn = openHttps(uri, Math.min(CONNECT_TIMEOUT_MS, timeoutMs), timeoutMs, true);
        try {
            int status = conn.getResponseCode();
            if (status != 200) throw new IOException(httpError(status));
            boolean gzip = "gzip".equalsIgnoreCase(conn.getContentEncoding());
            long len = conn.getContentLengthLong();
            if (!gzip && len > maxBytes) throw new IOException("更新清单体积超出限制");
            try (InputStream raw = conn.getInputStream();
                 InputStream in = gzip ? new GZIPInputStream(raw) : raw;
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096];
                int read;
                while ((read = in.read(buf)) != -1) {
                    if (read > maxBytes - out.size()) throw new IOException("更新清单体积超出限制");
                    out.write(buf, 0, read);
                }
                return out.toByteArray();
            }
        } finally {
            conn.disconnect();
        }
    }

    private static String httpError(int status) {
        if (status >= 300 && status < 400) return "服务器返回了跳转（HTTP " + status + "），请填写直达 HTTPS 地址";
        return "服务器返回 HTTP " + status;
    }

    private static String describeFailure(Exception e, String fallback) {
        String msg = e.getMessage();
        if (e instanceof IllegalArgumentException && msg != null && !msg.isEmpty()) {
            if ("Invalid update manifest or configuration".equals(msg)) {
                return "version.json 格式或域名校验未通过（需含 code/version/apk/sha256/notes 且与同域名 HTTPS .apk 匹配）";
            }
            return msg;
        }
        if (e instanceof IOException && msg != null && !msg.isEmpty()) return fallback + "：" + msg;
        return fallback + "：" + e.getClass().getSimpleName();
    }

    private static JSONObject json(String status) throws Exception {
        return new JSONObject().put("status", status);
    }

    private void emit(String status, String message) {
        try {
            emit(json(status).put("message", message));
        } catch (Exception ignored) { }
    }

    private void emit(JSONObject payload) {
        final String script = "window.__kegeUpdateEvent && window.__kegeUpdateEvent(" + payload + ")";
        web.post(() -> web.evaluateJavascript(script, null));
    }

    private static void closeQuietly(AutoCloseable closeable) {
        if (closeable == null) return;
        try { closeable.close(); } catch (Exception ignored) { }
    }
}
