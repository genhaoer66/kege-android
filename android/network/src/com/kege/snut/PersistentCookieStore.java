package com.kege.snut;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.net.CookieStore;
import java.net.HttpCookie;
import java.net.URI;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

/**
 * Persistent CookieStore for the authenticated build.
 *
 * Cookie values are session credentials. They are serialized with their
 * domain/path/Secure attributes and encrypted before they enter
 * SharedPreferences. The Android Keystore owns the AES-GCM key; plaintext
 * cookie values are never written to disk or logs.
 */
public final class PersistentCookieStore implements CookieStore {
    private static final String PREFS = "kege_http_cookies";
    private static final String KEY = "encrypted_items";
    private static final String KEY_ALIAS = "kege_cookie_key_v1";
    private final SharedPreferences preferences;
    private final List<HttpCookie> cookies = new ArrayList<>();

    public PersistentCookieStore(Context context) {
        preferences = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (preferences.contains("items") && !preferences.edit().remove("items").commit()) {
            throw new IllegalStateException("legacy cookie clear failed");
        }
        load();
    }

    @Override
    public synchronized void add(URI uri, HttpCookie cookie) {
        if (cookie == null) return;
        if (isEmpty(cookie.getDomain()) && uri != null && uri.getHost() != null) cookie.setDomain(uri.getHost());
        if (isEmpty(cookie.getPath())) cookie.setPath(defaultPath(uri == null ? null : uri.getPath()));
        removeIdentity(cookie);
        if (!cookie.hasExpired()) cookies.add(cookie);
        save();
    }

    @Override
    public synchronized List<HttpCookie> get(URI uri) {
        purgeExpired();
        List<HttpCookie> result = new ArrayList<>();
        if (uri == null || uri.getHost() == null) return result;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        String path = defaultPath(uri.getPath());
        boolean secure = "https".equalsIgnoreCase(uri.getScheme());
        for (HttpCookie cookie : cookies) {
            if (cookie.getSecure() && !secure) continue;
            if (domainMatches(cookie.getDomain(), host) && pathMatches(cookie.getPath(), path)) result.add(cookie);
        }
        return result;
    }

    @Override
    public synchronized List<HttpCookie> getCookies() {
        purgeExpired();
        return new ArrayList<>(cookies);
    }

    @Override
    public synchronized List<URI> getURIs() {
        purgeExpired();
        List<URI> result = new ArrayList<>();
        for (HttpCookie cookie : cookies) {
            try {
                String domain = cookie.getDomain();
                if (!isEmpty(domain)) result.add(new URI(cookie.getSecure() ? "https" : "http", domain, cookie.getPath(), null));
            } catch (Exception ignored) {
                // A malformed persisted item is skipped without exposing its value.
            }
        }
        return result;
    }

    @Override
    public synchronized boolean remove(URI uri, HttpCookie cookie) {
        boolean removed = removeIdentity(cookie);
        if (removed) save();
        return removed;
    }

    @Override
    public synchronized boolean removeAll() {
        boolean hadItems = !cookies.isEmpty();
        cookies.clear();
        if (!preferences.edit().remove(KEY).remove("items").commit()) throw new IllegalStateException("cookie clear failed");
        try {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
        } catch (Exception error) {
            throw new IllegalStateException("cookie key clear failed", error);
        }
        return hadItems;
    }

    private boolean removeIdentity(HttpCookie target) {
        boolean removed = false;
        for (Iterator<HttpCookie> iterator = cookies.iterator(); iterator.hasNext();) {
            HttpCookie current = iterator.next();
            if (same(current, target)) {
                iterator.remove();
                removed = true;
            }
        }
        return removed;
    }

    private void purgeExpired() {
        boolean changed = false;
        for (Iterator<HttpCookie> iterator = cookies.iterator(); iterator.hasNext();) {
            if (iterator.next().hasExpired()) {
                iterator.remove();
                changed = true;
            }
        }
        if (changed) save();
    }

    private void load() {
        String encrypted = preferences.getString(KEY, "");
        if (encrypted.isEmpty()) return;
        try {
            JSONArray array = new JSONArray(decrypt(encrypted));
            for (int index = 0; index < array.length(); index++) {
                JSONObject item = array.getJSONObject(index);
                HttpCookie cookie = new HttpCookie(item.getString("name"), item.getString("value"));
                cookie.setDomain(item.optString("domain", ""));
                cookie.setPath(item.optString("path", "/"));
                long expiresAt = item.optLong("expiresAt", 0L);
                cookie.setMaxAge(expiresAt > 0 ? Math.max(0, (expiresAt - System.currentTimeMillis()) / 1000L) : -1L);
                cookie.setSecure(item.optBoolean("secure", false));
                cookie.setVersion(item.optInt("version", 0));
                if (item.optBoolean("httpOnly", false)) cookie.setHttpOnly(true);
                if (!cookie.hasExpired()) cookies.add(cookie);
            }
        } catch (Exception ignored) {
            cookies.clear();
            preferences.edit().remove(KEY).commit();
        }
    }

    private void save() {
        JSONArray array = new JSONArray();
        for (HttpCookie cookie : cookies) {
            try {
                JSONObject item = new JSONObject();
                item.put("name", cookie.getName());
                item.put("value", cookie.getValue());
                item.put("domain", cookie.getDomain());
                item.put("path", cookie.getPath());
                item.put("expiresAt", cookie.getMaxAge() > 0 ? System.currentTimeMillis() + cookie.getMaxAge() * 1000L : 0L);
                item.put("secure", cookie.getSecure());
                item.put("httpOnly", cookie.isHttpOnly());
                item.put("version", cookie.getVersion());
                array.put(item);
            } catch (Exception ignored) {
                // Do not persist a partially serialized cookie.
            }
        }
        try {
            String ciphertext = encrypt(array.toString());
            if (!preferences.edit().putString(KEY, ciphertext).commit()) {
                throw new IllegalStateException("cookie persistence failed");
            }
        } catch (Exception error) {
            throw new IllegalStateException("cookie persistence failed", error);
        }
    }

    private String encrypt(String plaintext) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        return encode(cipher.getIV()) + "." + encode(cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8)));
    }

    private String decrypt(String value) throws Exception {
        String[] parts = value.split("\\.", -1);
        if (parts.length != 2) throw new SecurityException("invalid cookie record");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, decode(parts[0])));
        return new String(cipher.doFinal(decode(parts[1])), StandardCharsets.UTF_8);
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(KEY_ALIAS)) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            generator.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) store.getEntry(KEY_ALIAS, null)).getSecretKey();
    }

    private static String encode(byte[] value) { return Base64.encodeToString(value, Base64.NO_WRAP); }
    private static byte[] decode(String value) { return Base64.decode(value, Base64.NO_WRAP); }

    private static boolean same(HttpCookie left, HttpCookie right) {
        if (left == null || right == null) return false;
        return left.getName().equalsIgnoreCase(right.getName()) &&
            safe(left.getDomain()).equalsIgnoreCase(safe(right.getDomain())) &&
            safe(left.getPath()).equals(safe(right.getPath()));
    }

    private static boolean domainMatches(String domain, String host) {
        String normalized = safe(domain).toLowerCase(Locale.ROOT);
        if (normalized.startsWith(".")) normalized = normalized.substring(1);
        return !normalized.isEmpty() && (host.equals(normalized) || host.endsWith("." + normalized));
    }

    private static boolean pathMatches(String cookiePath, String requestPath) {
        String cookie = isEmpty(cookiePath) ? "/" : cookiePath;
        String request = isEmpty(requestPath) ? "/" : requestPath;
        return request.equals(cookie) || (request.startsWith(cookie.endsWith("/") ? cookie : cookie + "/"));
    }

    private static String defaultPath(String path) {
        if (isEmpty(path) || path.charAt(0) != '/') return "/";
        int slash = path.lastIndexOf('/');
        return slash <= 0 ? "/" : path.substring(0, slash);
    }

    private static boolean isEmpty(String value) { return value == null || value.isEmpty(); }
    private static String safe(String value) { return value == null ? "" : value; }
}