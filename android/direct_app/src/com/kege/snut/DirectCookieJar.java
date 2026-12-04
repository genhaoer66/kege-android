package com.kege.snut;

import java.net.CookieStore;
import java.net.HttpCookie;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.function.LongSupplier;

/**
 * Single-host, TTL-bounded CookieStore with optional encrypted persistence.
 * Pure Java so it can be unit-tested on the host JDK without Android runtime.
 */
final class DirectCookieJar implements CookieStore {
    interface Vault {
        String read() throws Exception;
        void write(String payload) throws Exception;
        void clear() throws Exception;
    }

    private static final class Entry {
        final String name;
        final String value;
        final String domain;
        final String path;
        final long expiresAt;
        final boolean secure;
        final boolean httpOnly;
        final int version;

        Entry(String name, String value, String domain, String path, long expiresAt,
                boolean secure, boolean httpOnly, int version) {
            this.name = name;
            this.value = value;
            this.domain = domain;
            this.path = path;
            this.expiresAt = expiresAt;
            this.secure = secure;
            this.httpOnly = httpOnly;
            this.version = version;
        }

        boolean sameIdentity(Entry other) {
            return name.equalsIgnoreCase(other.name)
                && domain.equalsIgnoreCase(other.domain)
                && path.equals(other.path);
        }

        boolean sameIdentity(HttpCookie cookie, String normalizedDomain, String normalizedPath) {
            return name.equalsIgnoreCase(cookie.getName())
                && domain.equalsIgnoreCase(normalizedDomain)
                && path.equals(normalizedPath);
        }

        HttpCookie toHttpCookie(long now) {
            HttpCookie cookie = new HttpCookie(name, value);
            cookie.setDomain(domain);
            cookie.setPath(path);
            long remainingSeconds = Math.max(1L, (expiresAt - now + 999L) / 1000L);
            cookie.setMaxAge(remainingSeconds);
            cookie.setSecure(secure);
            cookie.setHttpOnly(httpOnly);
            cookie.setVersion(version);
            return cookie;
        }
    }

    private final String allowedHost;
    private final boolean requireHttps;
    private final long maxTtlMs;
    private final Vault vault;
    private final LongSupplier clock;
    private final List<Entry> entries = new ArrayList<>();
    private boolean persistEnabled;

    DirectCookieJar(String allowedHost, boolean requireHttps, long maxTtlMs, Vault vault) {
        this(allowedHost, requireHttps, maxTtlMs, vault, System::currentTimeMillis);
    }

    DirectCookieJar(String allowedHost, boolean requireHttps, long maxTtlMs, Vault vault, LongSupplier clock) {
        if (allowedHost == null || allowedHost.trim().isEmpty()) {
            throw new IllegalArgumentException("allowedHost must not be empty");
        }
        if (maxTtlMs <= 0L) {
            throw new IllegalArgumentException("maxTtlMs must be positive");
        }
        if (vault == null || clock == null) {
            throw new IllegalArgumentException("vault and clock are required");
        }
        this.allowedHost = allowedHost.toLowerCase(Locale.ROOT);
        this.requireHttps = requireHttps;
        this.maxTtlMs = maxTtlMs;
        this.vault = vault;
        this.clock = clock;
        loadFromVault();
    }

    synchronized boolean hasCookies() {
        purgeExpired(clock.getAsLong(), persistEnabled);
        return !entries.isEmpty();
    }

    synchronized void setPersistEnabled(boolean enabled) {
        this.persistEnabled = enabled;
        long now = clock.getAsLong();
        purgeExpired(now, false);
        if (enabled) {
            flushToVault();
        } else {
            clearVaultQuietly();
        }
    }

    synchronized boolean clearAllSafely() {
        entries.clear();
        try {
            vault.clear();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    public synchronized void add(URI uri, HttpCookie cookie) {
        if (cookie == null || uri == null || uri.getHost() == null) return;
        if (!allowedHost.equalsIgnoreCase(uri.getHost())) return;
        if (requireHttps && !"https".equalsIgnoreCase(uri.getScheme())) return;
        String name = cookie.getName();
        if (name == null || name.isEmpty()) return;

        long now = clock.getAsLong();
        purgeExpired(now, false);

        String path = normalizeCookiePath(cookie.getPath(), uri.getPath());
        long maxAge = cookie.getMaxAge();
        if (maxAge == 0L) {
            boolean removed = removeByIdentity(name, allowedHost, path);
            if (removed && persistEnabled) flushToVault();
            return;
        }

        long ttlMs;
        if (maxAge > 0L) {
            long requestedMs = maxAge > Long.MAX_VALUE / 1000L ? maxTtlMs : maxAge * 1000L;
            ttlMs = Math.min(requestedMs, maxTtlMs);
        } else {
            ttlMs = maxTtlMs;
        }
        long expiresAt = now + ttlMs;
        boolean secure = requireHttps || cookie.getSecure();
        String value = cookie.getValue() == null ? "" : cookie.getValue();

        Entry next = new Entry(name, value, allowedHost, path, expiresAt, secure, cookie.isHttpOnly(), cookie.getVersion());
        removeByIdentity(name, allowedHost, path);
        entries.add(next);
        if (persistEnabled) flushToVault();
    }

    @Override
    public synchronized List<HttpCookie> get(URI uri) {
        long now = clock.getAsLong();
        purgeExpired(now, persistEnabled);
        List<HttpCookie> result = new ArrayList<>();
        if (uri == null || uri.getHost() == null || !allowedHost.equalsIgnoreCase(uri.getHost())) {
            return result;
        }
        boolean isHttps = "https".equalsIgnoreCase(uri.getScheme());
        if (requireHttps && !isHttps) return result;
        String rawPath = uri.getPath();
        String requestPath = (rawPath == null || rawPath.isEmpty()) ? "/" : rawPath;
        for (Entry entry : entries) {
            if (entry.secure && !isHttps) continue;
            if (pathMatches(entry.path, requestPath)) {
                result.add(entry.toHttpCookie(now));
            }
        }
        return result;
    }

    @Override
    public synchronized List<HttpCookie> getCookies() {
        long now = clock.getAsLong();
        purgeExpired(now, persistEnabled);
        List<HttpCookie> result = new ArrayList<>(entries.size());
        for (Entry entry : entries) {
            result.add(entry.toHttpCookie(now));
        }
        return result;
    }

    @Override
    public synchronized List<URI> getURIs() {
        long now = clock.getAsLong();
        purgeExpired(now, persistEnabled);
        List<URI> result = new ArrayList<>();
        if (!entries.isEmpty()) {
            try {
                result.add(new URI(requireHttps ? "https" : "http", allowedHost, "/", null));
            } catch (Exception ignored) {
                // Static host URI should always construct cleanly.
            }
        }
        return result;
    }

    @Override
    public synchronized boolean remove(URI uri, HttpCookie cookie) {
        if (cookie == null || cookie.getName() == null) return false;
        String path = normalizeCookiePath(cookie.getPath(), uri == null ? null : uri.getPath());
        boolean removed = false;
        for (Iterator<Entry> it = entries.iterator(); it.hasNext(); ) {
            if (it.next().sameIdentity(cookie, allowedHost, path)) {
                it.remove();
                removed = true;
            }
        }
        if (removed && persistEnabled) flushToVault();
        return removed;
    }

    @Override
    public synchronized boolean removeAll() {
        boolean hadItems = !entries.isEmpty();
        entries.clear();
        clearVaultQuietly();
        return hadItems;
    }

    private boolean removeByIdentity(String name, String domain, String path) {
        boolean removed = false;
        for (Iterator<Entry> it = entries.iterator(); it.hasNext(); ) {
            Entry entry = it.next();
            if (entry.name.equalsIgnoreCase(name) && entry.domain.equalsIgnoreCase(domain) && entry.path.equals(path)) {
                it.remove();
                removed = true;
            }
        }
        return removed;
    }

    private void purgeExpired(long now, boolean flush) {
        boolean changed = false;
        for (Iterator<Entry> it = entries.iterator(); it.hasNext(); ) {
            if (now >= it.next().expiresAt) {
                it.remove();
                changed = true;
            }
        }
        if (changed && flush) flushToVault();
    }

    private void loadFromVault() {
        entries.clear();
        String payload;
        try {
            payload = vault.read();
        } catch (Exception ignored) {
            clearVaultQuietly();
            return;
        }
        if (payload == null || payload.isEmpty()) return;

        long now = clock.getAsLong();
        boolean sawExpired = false;
        try {
            String[] lines = payload.split("\n", -1);
            for (String line : lines) {
                if (line.isEmpty()) continue;
                String[] cols = line.split("\t", -1);
                if (cols.length != 8) throw new IllegalArgumentException("invalid cookie field count");
                String name = b64Decode(cols[0]);
                String value = b64Decode(cols[1]);
                String domain = b64Decode(cols[2]).toLowerCase(Locale.ROOT);
                String path = b64Decode(cols[3]);
                long expiresAt = Long.parseLong(cols[4]);
                boolean secure = parseStrictBoolean(cols[5]);
                boolean httpOnly = parseStrictBoolean(cols[6]);
                int version = Integer.parseInt(cols[7]);

                if (name.isEmpty() || !allowedHost.equals(domain) || !path.startsWith("/")) {
                    throw new SecurityException("invalid cookie scope");
                }
                if (requireHttps && !secure) {
                    throw new SecurityException("insecure cookie in https jar");
                }
                if (expiresAt > now + maxTtlMs) {
                    throw new SecurityException("cookie ttl exceeds cap");
                }
                if (expiresAt <= now) {
                    sawExpired = true;
                    continue;
                }
                Entry entry = new Entry(name, value, domain, path, expiresAt, secure, httpOnly, version);
                for (Iterator<Entry> it = entries.iterator(); it.hasNext(); ) {
                    if (it.next().sameIdentity(entry)) it.remove();
                }
                entries.add(entry);
            }
            if (sawExpired && entries.isEmpty()) {
                clearVaultQuietly();
            }
        } catch (Exception ignored) {
            entries.clear();
            clearVaultQuietly();
        }
    }

    private void flushToVault() {
        try {
            if (entries.isEmpty()) {
                vault.clear();
                return;
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < entries.size(); i++) {
                Entry entry = entries.get(i);
                if (i > 0) sb.append('\n');
                sb.append(b64Encode(entry.name)).append('\t')
                    .append(b64Encode(entry.value)).append('\t')
                    .append(b64Encode(entry.domain)).append('\t')
                    .append(b64Encode(entry.path)).append('\t')
                    .append(entry.expiresAt).append('\t')
                    .append(entry.secure).append('\t')
                    .append(entry.httpOnly).append('\t')
                    .append(entry.version);
            }
            vault.write(sb.toString());
        } catch (Exception ignored) {
            // Best-effort persistence; in-memory session stays bounded and valid.
        }
    }

    private void clearVaultQuietly() {
        try {
            vault.clear();
        } catch (Exception ignored) {
        }
    }

    private static boolean parseStrictBoolean(String text) {
        if ("true".equals(text)) return true;
        if ("false".equals(text)) return false;
        throw new IllegalArgumentException("invalid boolean");
    }

    private static String b64Encode(String raw) {
        return Base64.getEncoder().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    private static String b64Decode(String encoded) {
        return new String(Base64.getDecoder().decode(encoded), StandardCharsets.UTF_8);
    }

    private static String normalizeCookiePath(String cookiePath, String uriPath) {
        if (cookiePath != null && !cookiePath.isEmpty() && cookiePath.charAt(0) == '/') {
            return cookiePath;
        }
        return defaultPath(uriPath);
    }

    private static String defaultPath(String path) {
        if (path == null || path.isEmpty() || path.charAt(0) != '/') return "/";
        int slash = path.lastIndexOf('/');
        return slash <= 0 ? "/" : path.substring(0, slash);
    }

    private static boolean pathMatches(String cookiePath, String requestPath) {
        String cookie = (cookiePath == null || cookiePath.isEmpty()) ? "/" : cookiePath;
        String request = (requestPath == null || requestPath.isEmpty()) ? "/" : requestPath;
        if (request.equals(cookie)) return true;
        String prefix = cookie.endsWith("/") ? cookie : cookie + "/";
        return request.startsWith(prefix);
    }
}
