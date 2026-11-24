package com.kege.snut.probe;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.widget.TextView;
import android.util.Log;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.kege.snut.NativeBridge;
import com.kege.snut.CredentialStore;
import com.kege.snut.PersistentCookieStore;
import com.kege.snut.SnapshotStore;

import java.net.HttpCookie;
import java.net.URI;
/** Local-only probe host for the isolated NativeBridge; never included in preview. */
public final class ProbeActivity extends Activity {
    private WebView web;
    private NativeBridge bridge;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient());
        java.util.Set<String> probeHosts = new java.util.HashSet<>();
        probeHosts.add("10.0.2.2");
        bridge = new NativeBridge(web, probeHosts);
        web.addJavascriptInterface(bridge, "NativeBridge");
        setContentView(web);
        String base = getIntent().getStringExtra("baseUrl");
        if (base == null) base = "http://10.0.2.2:8769";
        String mode = getIntent().getStringExtra("mode");
        if (mode == null) mode = "set";
        if (mode.startsWith("storage-")) {
            runStorageProbe(mode);
            return;
        }
        String tlsPort = getIntent().getStringExtra("tlsPort");
        if (tlsPort == null) tlsPort = "";
        web.loadUrl("file:///android_asset/probe.html?base=" + android.net.Uri.encode(base) + "&mode=" + mode + "&tlsPort=" + android.net.Uri.encode(tlsPort));
    }

    private void runStorageProbe(String mode) {
        TextView result = new TextView(this);
        try {
            CredentialStore credentials = new CredentialStore(this);
            PersistentCookieStore cookies = new PersistentCookieStore(this);
            SnapshotStore snapshot = new SnapshotStore(this);
            if ("storage-set".equals(mode)) {
                credentials.save("fixture-user", "fixture-password");
                HttpCookie cookie = new HttpCookie("fixture_cookie", "fixture_value");
                cookie.setDomain("fixture.invalid");
                cookie.setPath("/eams");
                cookies.add(new URI("https://fixture.invalid/eams"), cookie);
                snapshot.save("{\"demo\":false,\"unit_count\":1,\"courses\":[]}", "2026-11-24T00:00:00Z");
                result.setText("KEGE_STORAGE_SET_DONE");
            } else {
                CredentialStore.Credentials saved = credentials.load();
                boolean credentialOk = saved != null && "fixture-user".equals(saved.username) && "fixture-password".equals(saved.password);
                boolean cookieOk = cookies.get(new URI("https://fixture.invalid/eams/today")).size() == 1;
                String cookieRecord = getSharedPreferences("kege_http_cookies", MODE_PRIVATE).getString("encrypted_items", "");
                String credentialRecord = getSharedPreferences("kege_credentials", MODE_PRIVATE).getString("ciphertext", "");
                boolean valuesEncrypted = !cookieRecord.contains("fixture_value") && !cookieRecord.contains("demo") &&
                    !credentialRecord.contains("fixture-password") && !credentialRecord.contains("fixture-user");
                String cached = snapshot.load();
                boolean snapshotOk = cached != null && cached.contains("\"stale\":true") && cached.contains("\"unit_count\":1");
                credentials.clear();
                cookies.removeAll();
                snapshot.clear();
                if (!credentialOk || !cookieOk || !valuesEncrypted || !snapshotOk) throw new IllegalStateException("storage check failed");
                result.setText("KEGE_STORAGE_INSPECT_DONE:credentials=true,cookie=true,encrypted=true,snapshot=true,cleared=true");
            }
        } catch (Exception error) {
            Log.e("KegeProbe", "storage probe failed", error);
            result.setText("KEGE_STORAGE_ERROR:" + error.getClass().getSimpleName() + ":" + String.valueOf(error.getMessage()));
        }
        setContentView(result);
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) bridge.close();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
