package com.kege.snut;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;

/** Android metadata gate only. Does not verify the manifest digest, grant a URI or install anything. */
final class AndroidUpdateApkInspector {
    private AndroidUpdateApkInspector() {}

    /** Background-thread entry point; no external path or filename can be supplied. */
    static UpdateApkStaging.VerifiedApk stageCandidate(Context context, InputStream bytes,
            UpdateManifest.Candidate candidate, long limit) throws IOException {
        if (context == null) return null;
        File directory = UpdateApkStaging.dedicatedDirectory(context.getCacheDir()).toFile();
        return UpdateApkStaging.stage(directory, bytes, candidate, limit,
                apk -> matchesInstalledApp(context, apk, candidate));
    }

    private static boolean matchesInstalledApp(Context context, File stagedApk, UpdateManifest.Candidate candidate) {
        if (context == null || stagedApk == null || candidate == null) return false;
        try {
            if (!stagedApk.isFile()) return false;
            String packageName = context.getPackageName();
            PackageManager manager = context.getPackageManager();
            int flags = PackageManager.GET_SIGNING_CERTIFICATES;
            PackageInfo installed = manager.getPackageInfo(packageName, flags);
            PackageInfo archive = manager.getPackageArchiveInfo(stagedApk.getAbsolutePath(), flags);
            if (installed == null || !packageName.equals(installed.packageName) || archive == null) return false;
            return UpdateApkIdentity.matches(packageName, installed.getLongVersionCode(), candidate.code,
                    singleCurrentSigner(installed.signingInfo), archive.packageName, archive.getLongVersionCode(),
                    singleCurrentSigner(archive.signingInfo));
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            // Inaccessible or malformed metadata is never proof of identity.
            return false;
        }
    }

    private static byte[] singleCurrentSigner(SigningInfo info) {
        if (info == null || info.hasMultipleSigners()) return null;
        Signature[] signers = info.getApkContentsSigners();
        if (signers == null || signers.length != 1 || signers[0] == null) return null;
        // No automatic key rotation: compare current signers, not historical certificates.
        return signers[0].toByteArray();
    }
}
