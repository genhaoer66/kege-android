package com.kege.snut;

import android.content.Context;
import android.content.pm.PackageInfo;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.zip.GZIPInputStream;

/**
 * Manages verified online WebBundle asset overrides inside app-private storage.
 * Downloaded bundles only apply to the matching installed APK versionCode and fall back
 * transparently to APK-bundled assets on any missing or corrupted file.
 */
final class WebBundleManager {
    private static final String ROOT_DIR = "web_bundle";
    private static final String ACTIVE_META = "active.json";
    private static final int CONNECT_TIMEOUT_MS = 8_000;
    private static final int READ_TIMEOUT_MS = 15_000;
    private static final int DOWNLOAD_CONCURRENCY = 3;

    static final class SyncResult {
        final boolean updated;
        final int rev;
        final String notes;

        SyncResult(boolean updated, int rev, String notes) {
            this.updated = updated;
            this.rev = rev;
            this.notes = notes;
        }
    }

    private final Context context;
    private final Object lock = new Object();
    private final Object syncLock = new Object();
    private final File rootDir;
    private final int installedAppCode;

    private int activeRev;
    private int stagedRev;
    private String stagedNotes = "";
    private File activeDir;
    private Map<String, Long> activeSizes = new HashMap<>();

    WebBundleManager(Context context) {
        this.context = context.getApplicationContext();
        this.rootDir = new File(this.context.getFilesDir(), ROOT_DIR);
        this.installedAppCode = readAppCode(this.context);
        reloadActiveState(true);
    }

    int currentRevision() {
        synchronized (lock) {
            return Math.max(activeRev, WebBundlePolicy.BUNDLED_REVISION);
        }
    }

    int pendingRevision() {
        synchronized (lock) {
            return Math.max(stagedRev, currentRevision());
        }
    }

    String pendingNotes() {
        synchronized (lock) {
            return stagedNotes;
        }
    }

    void reloadActiveState(boolean pruneInactive) {
        synchronized (lock) {
            activeRev = WebBundlePolicy.BUNDLED_REVISION;
            activeDir = null;
            activeSizes = new HashMap<>();

            File metaFile = new File(rootDir, ACTIVE_META);
            if (!metaFile.isFile()) {
                if (pruneInactive) pruneExcept(null);
                return;
            }
            try {
                byte[] bytes = readLocalBytes(metaFile, WebBundlePolicy.MAX_MANIFEST_BYTES);
                JSONObject meta = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                int appCode = meta.optInt("appCode", -1);
                int rev = meta.optInt("rev", 0);
                String dirName = meta.optString("dir", "");
                JSONObject sizesObj = meta.optJSONObject("sizes");
                if (appCode != installedAppCode || rev <= WebBundlePolicy.BUNDLED_REVISION
                        || !dirName.matches("rev_[0-9]+_[A-Za-z0-9-]+") || sizesObj == null) {
                    metaFile.delete();
                    if (pruneInactive) pruneExcept(null);
                    return;
                }
                File candidateDir = new File(rootDir, dirName);
                String rootCanon = rootDir.getCanonicalPath() + File.separator;
                if (!candidateDir.isDirectory() || !candidateDir.getCanonicalPath().startsWith(rootCanon)) {
                    metaFile.delete();
                    if (pruneInactive) pruneExcept(null);
                    return;
                }
                Map<String, Long> verifiedSizes = new HashMap<>();
                for (Iterator<String> it = sizesObj.keys(); it.hasNext(); ) {
                    String path = it.next();
                    long expectedSize = sizesObj.optLong(path, -1);
                    if (!WebBundlePolicy.isAllowedAssetPath(path) || expectedSize <= 0) {
                        metaFile.delete();
                        if (pruneInactive) pruneExcept(null);
                        return;
                    }
                    File target = resolveChild(candidateDir, path);
                    if (target == null || !target.isFile() || target.length() != expectedSize) {
                        metaFile.delete();
                        if (pruneInactive) pruneExcept(null);
                        return;
                    }
                    verifiedSizes.put(path, expectedSize);
                }
                if (!verifiedSizes.keySet().containsAll(WebBundlePolicy.ALLOWED_PATHS)) {
                    metaFile.delete();
                    if (pruneInactive) pruneExcept(null);
                    return;
                }
                activeRev = rev;
                activeDir = candidateDir;
                activeSizes = verifiedSizes;
                if (stagedRev <= rev) {
                    stagedRev = rev;
                    stagedNotes = "";
                }
                if (pruneInactive) pruneExcept(candidateDir.getName());
            } catch (Exception ignored) {
                metaFile.delete();
                if (pruneInactive) pruneExcept(null);
            }
        }
    }

    InputStream openAsset(String relativePath) {
        if (!WebBundlePolicy.isAllowedAssetPath(relativePath)) return null;
        File dir;
        Long expectedSize;
        synchronized (lock) {
            dir = activeDir;
            expectedSize = activeSizes.get(relativePath);
        }
        if (dir != null && expectedSize != null) {
            try {
                File target = resolveChild(dir, relativePath);
                if (target != null && target.isFile() && target.length() == expectedSize) {
                    return new FileInputStream(target);
                }
            } catch (Exception ignored) { }
        }
        return null;
    }

    SyncResult syncFromApkManifestUri(URI apkManifestUri) throws Exception {
        synchronized (syncLock) {
            return syncFromApkManifestUriLocked(apkManifestUri);
        }
    }

    private SyncResult syncFromApkManifestUriLocked(URI apkManifestUri) throws Exception {
        URI bundleUri = WebBundlePolicy.deriveBundleManifestUri(apkManifestUri);
        String trustedHost = bundleUri.getHost();
        byte[] manifestBytes = downloadBytes(bundleUri, WebBundlePolicy.MAX_MANIFEST_BYTES);
        JSONObject manifest = new JSONObject(new String(manifestBytes, StandardCharsets.UTF_8));
        int rev = manifest.optInt("rev", 0);
        int minAppCode = manifest.optInt("minAppCode", 0);
        String notes = manifest.optString("notes", "");
        if (notes.length() > 2048) throw new IllegalArgumentException("Invalid bundle notes");
        JSONObject files = manifest.optJSONObject("files");
        if (files == null || files.length() != WebBundlePolicy.ALLOWED_PATHS.size()) {
            throw new IllegalArgumentException("Invalid bundle manifest file table");
        }

        int knownLatestRev;
        synchronized (lock) {
            knownLatestRev = Math.max(activeRev, stagedRev);
        }
        if (!WebBundlePolicy.isOfferApplicable(installedAppCode, knownLatestRev, rev, minAppCode)) {
            if (stagedRev > activeRev) {
                return new SyncResult(true, stagedRev, stagedNotes);
            }
            return new SyncResult(false, currentRevision(), "");
        }

        Map<String, String> urls = new HashMap<>();
        Map<String, String> hashes = new HashMap<>();
        Map<String, Long> sizes = new HashMap<>();
        long totalBytes = 0;

        for (String relPath : WebBundlePolicy.ALLOWED_PATHS) {
            JSONObject spec = files.optJSONObject(relPath);
            if (spec == null) throw new IllegalArgumentException("Bundle missing asset: " + relPath);
            String url = spec.optString("url", "");
            String sha = spec.optString("sha256", "");
            long bytes = spec.optLong("bytes", -1);
            if (!WebBundlePolicy.isTrustedAssetUrl(url, trustedHost)
                    || !WebBundlePolicy.isSha256(sha)
                    || bytes <= 0 || bytes > WebBundlePolicy.MAX_FILE_BYTES) {
                throw new IllegalArgumentException("Invalid bundle asset entry: " + relPath);
            }
            totalBytes += bytes;
            if (totalBytes > WebBundlePolicy.MAX_TOTAL_BYTES) {
                throw new IllegalArgumentException("Bundle exceeds size cap");
            }
            urls.put(relPath, url);
            hashes.put(relPath, sha.toLowerCase());
            sizes.put(relPath, bytes);
        }

        if (!rootDir.exists() && !rootDir.mkdirs()) {
            throw new IOException("Cannot initialize bundle directory");
        }
        String targetDirName = "rev_" + rev + "_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        File stageDir = new File(rootDir, targetDirName);
        boolean committed = false;
        try {
            if (!stageDir.mkdirs()) throw new IOException("Cannot create staging directory");
            Map<String, byte[]> contentMap = new HashMap<>();
            List<String> toDownload = new ArrayList<>();
            for (String relPath : WebBundlePolicy.ALLOWED_PATHS) {
                byte[] local = tryLocalVerifiedContent(relPath, hashes.get(relPath), sizes.get(relPath));
                if (local != null) contentMap.put(relPath, local);
                else toDownload.add(relPath);
            }
            if (toDownload.size() == 1) {
                String relPath = toDownload.get(0);
                contentMap.put(relPath, downloadVerifiedAsset(relPath, urls.get(relPath), hashes.get(relPath), sizes.get(relPath)));
            } else if (toDownload.size() > 1) {
                ExecutorService pool = Executors.newFixedThreadPool(Math.min(DOWNLOAD_CONCURRENCY, toDownload.size()));
                try {
                    Map<String, Future<byte[]>> futures = new HashMap<>();
                    for (String relPath : toDownload) {
                        final String targetUrl = urls.get(relPath);
                        final String targetSha = hashes.get(relPath);
                        final long targetBytes = sizes.get(relPath);
                        futures.put(relPath, pool.submit(() -> downloadVerifiedAsset(relPath, targetUrl, targetSha, targetBytes)));
                    }
                    for (Map.Entry<String, Future<byte[]>> entry : futures.entrySet()) {
                        try {
                            contentMap.put(entry.getKey(), entry.getValue().get());
                        } catch (ExecutionException ee) {
                            Throwable cause = ee.getCause();
                            if (cause instanceof IOException) throw (IOException) cause;
                            throw new IOException("Asset download failed: " + entry.getKey(), cause);
                        }
                    }
                } finally {
                    pool.shutdownNow();
                }
            }
            for (String relPath : WebBundlePolicy.ALLOWED_PATHS) {
                byte[] content = contentMap.get(relPath);
                if (content == null) throw new IOException("Missing staged content: " + relPath);
                File outFile = resolveChild(stageDir, relPath);
                if (outFile == null) throw new IOException("Invalid staged path");
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new IOException("Cannot create staged asset directory");
                }
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(content);
                }
            }

            JSONObject meta = new JSONObject();
            meta.put("rev", rev);
            meta.put("appCode", installedAppCode);
            meta.put("dir", targetDirName);
            JSONObject sizesJson = new JSONObject();
            for (Map.Entry<String, Long> e : sizes.entrySet()) {
                sizesJson.put(e.getKey(), e.getValue());
            }
            meta.put("sizes", sizesJson);

            File tmpMeta = new File(rootDir, ACTIVE_META + ".tmp");
            File finalMeta = new File(rootDir, ACTIVE_META);
            try (FileOutputStream fos = new FileOutputStream(tmpMeta)) {
                fos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (finalMeta.exists() && !finalMeta.delete()) {
                throw new IOException("Unable to rotate bundle metadata");
            }
            if (!tmpMeta.renameTo(finalMeta)) {
                throw new IOException("Unable to activate bundle metadata");
            }
            committed = true;
            synchronized (lock) {
                stagedRev = rev;
                stagedNotes = notes;
            }
            return new SyncResult(true, rev, notes);
        } finally {
            if (!committed) deleteRecursively(stageDir);
        }
    }

    private byte[] tryLocalVerifiedContent(String relPath, String expectedSha, long expectedBytes) {
        // Check current active override directory first, then built-in APK asset.
        File curDir;
        synchronized (lock) {
            curDir = activeDir;
        }
        if (curDir != null) {
            try {
                File f = resolveChild(curDir, relPath);
                if (f != null && f.isFile() && f.length() == expectedBytes) {
                    byte[] data = readLocalBytes(f, (int) WebBundlePolicy.MAX_FILE_BYTES);
                    if (expectedSha.equals(WebBundlePolicy.sha256Hex(data))) return data;
                }
            } catch (Exception ignored) { }
        }
        try (InputStream in = context.getAssets().open(relPath)) {
            byte[] data = readAll(in, (int) WebBundlePolicy.MAX_FILE_BYTES);
            if (data.length == expectedBytes && expectedSha.equals(WebBundlePolicy.sha256Hex(data))) {
                return data;
            }
        } catch (Exception ignored) { }
        return null;
    }

    private void pruneExcept(String keepName) {
        File[] children = rootDir.listFiles();
        if (children == null) return;
        for (File child : children) {
            String name = child.getName();
            if (ACTIVE_META.equals(name)) continue;
            if (keepName != null && keepName.equals(name)) continue;
            deleteRecursively(child);
        }
    }

    private static File resolveChild(File baseDir, String relativePath) throws IOException {
        File child = new File(baseDir, relativePath);
        String baseCanon = baseDir.getCanonicalPath() + File.separator;
        String childCanon = child.getCanonicalPath();
        return childCanon.startsWith(baseCanon) ? child : null;
    }

    private static void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) {
            for (File c : children) deleteRecursively(c);
        }
        target.delete();
    }

    private static int readAppCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return (int) info.getLongVersionCode();
        } catch (Exception e) {
            return 0;
        }
    }

    private static byte[] readLocalBytes(File file, int maxBytes) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            return readAll(in, maxBytes);
        }
    }

    private static byte[] downloadVerifiedAsset(String relPath, String url, String expectedSha, long expectedBytes) throws IOException {
        byte[] content = downloadBytes(URI.create(url), (int) WebBundlePolicy.MAX_FILE_BYTES);
        if (content.length != expectedBytes || !expectedSha.equals(WebBundlePolicy.sha256Hex(content))) {
            throw new IOException("Asset SHA-256 verification failed: " + relPath);
        }
        return content;
    }

    private static byte[] downloadBytes(URI uri, int maxBytes) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) uri.toURL().openConnection(Proxy.NO_PROXY);
        conn.setInstanceFollowRedirects(false);
        conn.setUseCaches(false);
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setRequestMethod("GET");
        conn.setRequestProperty("Accept-Encoding", "gzip");
        try {
            int status = conn.getResponseCode();
            if (status != 200) throw new IOException("HTTP " + status);
            boolean gzip = "gzip".equalsIgnoreCase(conn.getContentEncoding());
            long len = conn.getContentLengthLong();
            if (!gzip && len > maxBytes) throw new IOException("Asset size exceeds limit");
            try (InputStream raw = conn.getInputStream();
                 InputStream in = gzip ? new GZIPInputStream(raw) : raw) {
                return readAll(in, maxBytes);
            }
        } finally {
            conn.disconnect();
        }
    }

    private static byte[] readAll(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int read;
        while ((read = in.read(buf)) != -1) {
            if (read > maxBytes - out.size()) throw new IOException("Stream exceeds limit");
            out.write(buf, 0, read);
        }
        return out.toByteArray();
    }
}
