"""Build an isolated, offline pair to exercise Android's update installer by hand."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

from build_apk import ANDROID, ROOT, run

PACKAGE = "com.kege.snut.updatedemo"


def build():
    sdk = Path(os.environ["ANDROID_HOME"])
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    tools = sdk / "build-tools/34.0.0"
    platform = sdk / "platforms/android-34/android.jar"
    suffix = ".exe" if os.name == "nt" else ""
    java, javac, keytool = (jdk / (name + suffix) for name in ("java", "javac", "keytool"))
    aapt, zipalign = (tools / (name + suffix) for name in ("aapt2", "zipalign"))
    signer, d8 = (tools / "lib" / (name + ".jar") for name in ("apksigner", "d8"))
    for dependency in (java, javac, keytool, aapt, zipalign, platform, signer, d8):
        if not dependency.is_file():
            raise SystemExit("Required tool or platform missing: {}".format(dependency))
    out = ROOT / "dist"
    if out.is_symlink():
        raise SystemExit("Refusing a redirected output directory")
    out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        work = Path(tmp)
        classes, dex = work / "classes", work / "dex"
        classes.mkdir()
        dex.mkdir()
        sources = sorted((ANDROID / "update/src").rglob("*.java")) + sorted((ANDROID / "update_demo/src").rglob("*.java"))
        run(javac, "--release", "8", "-encoding", "UTF-8", "-classpath", platform, "-d", classes, *sources)
        run(java, "-cp", d8, "com.android.tools.r8.D8", "--lib", platform, "--min-api", "29",
            "--output", dex, *sorted(classes.rglob("*.class")))
        key = work / "fixture.jks"
        run(keytool, "-genkeypair", "-keystore", key, "-storepass", "android", "-keypass", "android",
            "-alias", "updatefixture", "-dname", "CN=Kege Offline Update Fixture", "-keyalg", "RSA",
            "-keysize", "2048", "-validity", "365", "-storetype", "JKS")
        manifest = ANDROID / "update_demo/AndroidManifest.xml"
        apk2 = build_version(work, 2, manifest, None, aapt, zipalign, platform, dex, java, signer, key)
        assets = work / "assets"
        assets.mkdir()
        shutil.copyfile(apk2, assets / "candidate.apk")
        (assets / "version.json").write_text(json.dumps({
            "version": "0.2-update-demo", "code": 2,
            "sha256": hashlib.sha256(apk2.read_bytes()).hexdigest(),
            "apk": "https://updates.example.invalid/candidate.apk", "notes": "Offline fixture only",
        }), encoding="utf-8")
        apk1 = build_version(work, 1, manifest, assets, aapt, zipalign, platform, dex, java, signer, key)
        if certificate(java, signer, apk1) != certificate(java, signer, apk2):
            raise RuntimeError("Fixture APK signers do not match")
        with zipfile.ZipFile(apk1) as bundle:
            payload = bundle.read("assets/candidate.apk")
            if (payload != apk2.read_bytes() or
                    json.loads(bundle.read("assets/version.json"))["sha256"] != hashlib.sha256(payload).hexdigest()):
                raise RuntimeError("Embedded APK or manifest digest is not the verified fixture")
        for version, apk in ((1, apk1), (2, apk2)):
            final = out / "kege-update-demo-v{}.apk".format(version)
            os.replace(apk, final)
            print(final)


def certificate(java, signer, apk):
    report = subprocess.check_output([str(java), "-jar", str(signer), "verify", "--print-certs", str(apk)],
                                     encoding="utf-8")
    prefix = "Signer #1 certificate SHA-256 digest: "
    certs = [line[len(prefix):] for line in report.splitlines() if line.startswith(prefix)]
    if len(certs) != 1 or len(certs[0]) != 64:
        raise RuntimeError("Could not verify fixture signing certificate")
    return certs[0]


def build_version(work, version, source_manifest, assets, aapt, zipalign, platform, dex, java, signer, key):
    manifest = work / "AndroidManifest.xml"
    manifest.write_text(source_manifest.read_text(encoding="utf-8").replace(
        'android:versionCode="1" android:versionName="0.1-update-demo"',
        'android:versionCode="{0}" android:versionName="0.{0}-update-demo"'.format(version)), encoding="utf-8")
    raw, aligned, signed = (work / "{}-{}.apk".format(version, part) for part in ("raw", "aligned", "signed"))
    extra = ("-A", assets) if assets is not None else ()
    run(aapt, "link", "--manifest", manifest, "-I", platform, "-o", raw, *extra)
    with zipfile.ZipFile(raw, "a", compression=zipfile.ZIP_DEFLATED) as bundle:
        bundle.write(dex / "classes.dex", "classes.dex")
    run(zipalign, "-f", "4", raw, aligned)
    run(java, "-jar", signer, "sign", "--ks", key, "--ks-key-alias", "updatefixture",
        "--ks-pass", "pass:android", "--key-pass", "pass:android", "--out", signed, aligned)
    run(zipalign, "-c", "4", signed)
    run(java, "-jar", signer, "verify", "--verbose", signed)
    permissions = subprocess.check_output([str(aapt), "dump", "permissions", str(signed)], encoding="utf-8")
    expected = {"package: " + PACKAGE, "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'"}
    if set(permissions.splitlines()) != expected:
        raise RuntimeError("Unexpected update fixture permissions")
    badging = subprocess.check_output([str(aapt), "dump", "badging", str(signed)], encoding="utf-8")
    if "package: name='{}' versionCode='{}'".format(PACKAGE, version) not in badging:
        raise RuntimeError("Unexpected update fixture package or version code")
    return signed


if __name__ == "__main__":
    build()
