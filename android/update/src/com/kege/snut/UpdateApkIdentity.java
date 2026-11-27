package com.kege.snut;

import java.security.MessageDigest;

/** Policy for one explicitly selected update; APK metadata must come from Android. */
final class UpdateApkIdentity {
    private UpdateApkIdentity() {}

    static boolean matches(String expectedPackage, long installedCode, int offeredCode, byte[] installedSigner,
            String archivePackage, long archiveCode, byte[] archiveSigner) {
        return expectedPackage != null && !expectedPackage.isEmpty() && expectedPackage.equals(archivePackage)
                && installedCode > 0 && offeredCode > installedCode && archiveCode == offeredCode
                && installedSigner != null && installedSigner.length > 0
                && archiveSigner != null && archiveSigner.length > 0
                && MessageDigest.isEqual(installedSigner, archiveSigner);
    }
}
