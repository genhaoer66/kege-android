package com.kege.snut;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import java.io.IOException;
import java.io.InputStream;

/** Offline fixture, deliberately separate from every real app variant. */
public final class UpdateDemoActivity extends Activity {
    private static final int INSTALL = 1;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable expire = () -> finishCheck("读取授权已过期");
    private ApkProvider.ReadHandoff active;
    private int buildCode;
    private boolean pending;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        try {
            buildCode = (int) getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
        } catch (android.content.pm.PackageManager.NameNotFoundException e) {
            finishCheck("无法核对当前测试包");
            return;
        }
        if (buildCode != 1) {
            new AlertDialog.Builder(this).setMessage("当前是课格离线更新测试 v2。")
                    .setPositiveButton("关闭", (dialog, which) -> finish()).setOnCancelListener(dialog -> finish()).show();
            return;
        }
        new AlertDialog.Builder(this).setTitle("课格离线更新测试 v1")
                .setMessage("只验证并尝试升级此独立测试包，不更新正式课格。")
                .setPositiveButton("验证并打开安装器", (dialog, which) -> checkCandidate())
                .setNegativeButton("取消", (dialog, which) -> finish()).setOnCancelListener(dialog -> finish()).show();
    }

    private void checkCandidate() {
        if (pending) return;
        if (!((UpdateDemoApplication) getApplication()).isUpdateCacheReady()) {
            finishCheck("无法清理更新暂存目录");
            return;
        }
        if (!getPackageManager().canRequestPackageInstalls()) {
            finishCheck("系统尚未允许此测试应用安装未知应用");
            return;
        }
        pending = true;
        new Thread(() -> {
            UpdateApkStaging.VerifiedApk candidate = null;
            try (InputStream manifest = getAssets().open("version.json")) {
                byte[] bytes = new byte[UpdateManifestJson.MAX_BYTES + 1];
                int total = 0;
                while (total < bytes.length) {
                    int size = manifest.read(bytes, total, bytes.length - total);
                    if (size == -1) break;
                    if (size == 0) throw new IOException("Invalid fixture read");
                    total += size;
                }
                UpdateManifest.Candidate offered = UpdateManifest.selectJson(java.util.Arrays.copyOf(bytes, total),
                        buildCode, "updates.example.invalid");
                try (InputStream payload = getAssets().open("candidate.apk")) {
                    candidate = AndroidUpdateApkInspector.stageCandidate(this, payload, offered, 4 * 1024 * 1024);
                }
            } catch (IOException | RuntimeException e) {
                closeQuietly(candidate);
                candidate = null;
            }
            UpdateApkStaging.VerifiedApk verified = candidate;
            runOnUiThread(() -> presentInstaller(verified));
        }, "offline-update-fixture").start();
    }

    private void presentInstaller(UpdateApkStaging.VerifiedApk verified) {
        if (isFinishing() || isDestroyed()) { closeQuietly(verified); return; }
        if (verified == null) { finishCheck("测试包校验未通过"); return; }
        try {
            active = ApkProvider.prepare(this, verified);
            Intent intent = new Intent(Intent.ACTION_INSTALL_PACKAGE, active.uri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.putExtra(Intent.EXTRA_RETURN_RESULT, true);
            handler.postDelayed(expire, UpdateApkReadGate.TTL_MILLIS);
            startActivityForResult(intent, INSTALL);
        } catch (RuntimeException e) {
            if (active == null) closeQuietly(verified);
            finishCheck("无法打开系统安装器");
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == INSTALL) finishCheck(result == RESULT_OK ? "安装器报告完成" : "安装已取消或未完成");
    }

    private void finishCheck(String message) {
        clearHandoff();
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        finish();
    }

    private void clearHandoff() {
        handler.removeCallbacks(expire);
        closeQuietly(active);
        active = null;
    }

    private static void closeQuietly(AutoCloseable file) {
        if (file == null) return;
        try { file.close(); } catch (Exception ignored) { /* Fixture teardown only. */ }
    }

    @Override protected void onDestroy() {
        clearHandoff();
        super.onDestroy();
    }
}
