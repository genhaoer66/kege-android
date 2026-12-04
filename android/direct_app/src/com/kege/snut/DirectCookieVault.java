package com.kege.snut;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Android Keystore AES-GCM backed vault for a single isolated cookie jar. */
final class DirectCookieVault implements DirectCookieJar.Vault {
    private static final String PREF_KEY = "encrypted_cookies";
    private final SharedPreferences preferences;
    private final String keyAlias;

    DirectCookieVault(Context context, String prefsName, String keyAlias) {
        this.preferences = context.getApplicationContext().getSharedPreferences(prefsName, Context.MODE_PRIVATE);
        this.keyAlias = keyAlias;
    }

    @Override
    public String read() throws Exception {
        String encoded = preferences.getString(PREF_KEY, "");
        if (encoded == null || encoded.isEmpty()) return "";
        String[] parts = encoded.split("\\.", -1);
        if (parts.length != 2) throw new SecurityException("invalid cookie vault record");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, decode(parts[0])));
        return new String(cipher.doFinal(decode(parts[1])), StandardCharsets.UTF_8);
    }

    @Override
    public void write(String payload) throws Exception {
        if (payload == null || payload.isEmpty()) {
            clear();
            return;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        String record = encode(cipher.getIV()) + "." + encode(cipher.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        if (!preferences.edit().putString(PREF_KEY, record).commit()) {
            throw new IllegalStateException("cookie vault write failed");
        }
    }

    @Override
    public void clear() throws Exception {
        if (!preferences.edit().clear().commit()) {
            throw new IllegalStateException("cookie vault clear failed");
        }
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(keyAlias)) {
            store.deleteEntry(keyAlias);
        }
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(keyAlias)) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(keyAlias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
            generator.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) store.getEntry(keyAlias, null)).getSecretKey();
    }

    private static String encode(byte[] value) { return Base64.encodeToString(value, Base64.NO_WRAP); }
    private static byte[] decode(String value) { return Base64.decode(value, Base64.NO_WRAP); }
}
