package com.kege.snut;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Encrypted local credentials; plaintext is never placed in SharedPreferences. */
public final class CredentialStore {
    private static final String KEY_ALIAS = "kege.credentials.v1";
    private static final String PREFS = "kege_credentials";
    private static final String IV = "iv";
    private static final String CIPHERTEXT = "ciphertext";
    private final SharedPreferences preferences;

    public CredentialStore(Context context) {
        preferences = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public void save(String username, String password) throws Exception {
        if (username == null || username.isEmpty() || password == null || password.isEmpty()) {
            throw new IllegalArgumentException("credentials must not be empty");
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        // Android Keystore's randomized-encryption policy generates and owns the IV;
        // reusing a caller-supplied IV is rejected on API 34.
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        byte[] plaintext = (username + "\u0000" + password).getBytes(StandardCharsets.UTF_8);
        byte[] encrypted = cipher.doFinal(plaintext);
        if (!preferences.edit().putString(IV, encode(iv)).putString(CIPHERTEXT, encode(encrypted)).commit()) {
            throw new IllegalStateException("credential save failed");
        }
    }

    public Credentials load() throws Exception {
        String ivText = preferences.getString(IV, "");
        String ciphertextText = preferences.getString(CIPHERTEXT, "");
        if (ivText.isEmpty() || ciphertextText.isEmpty()) return null;
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, decode(ivText)));
        String value = new String(cipher.doFinal(decode(ciphertextText)), StandardCharsets.UTF_8);
        int separator = value.indexOf('\u0000');
        if (separator <= 0) throw new SecurityException("invalid credential record");
        return new Credentials(value.substring(0, separator), value.substring(separator + 1));
    }

    public void clear() throws Exception {
        if (!preferences.edit().clear().commit()) throw new IllegalStateException("credential clear failed");
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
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

    public static final class Credentials {
        public final String username;
        public final String password;
        public Credentials(String username, String password) {
            this.username = username;
            this.password = password;
        }
    }
}
